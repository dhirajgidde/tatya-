import type { PluginDefinition, PluginContext, InboundMessage } from "@tatya/core";
import type { TaskGraphStore, TaskGraph } from "@tatya/memory";

export interface TaskGraphPluginOptions {
  taskGraphStore: TaskGraphStore;
  dispatchFn: (msg: InboundMessage) => Promise<string | void>;
  maxConcurrentNodes?: number;
  maxTokenBudget?: number;
}

interface NodeSpec {
  task: string;
  agentId?: string;
  model?: string;
  provider?: string;
  dependsOn?: number[];
}

function safeJsonParse<T>(json: string, fallback: T): T {
  try {
    return JSON.parse(json);
  } catch {
    return fallback;
  }
}

export function createTaskGraphPlugin(options: TaskGraphPluginOptions): PluginDefinition {
  const { taskGraphStore, dispatchFn } = options;
  const maxConcurrentNodes = options.maxConcurrentNodes ?? 3;
  const maxTokenBudget = options.maxTokenBudget ?? 100_000;

  return {
    id: "tatya-task-graph",
    name: "Task Graph",

    async activate(ctx: PluginContext) {
      // create_task_graph
      ctx.registerTool(
        "create_task_graph",
        "Create a task execution graph (DAG) for complex multi-step goals. Nodes represent tasks, edges represent dependencies. Tasks are executed respecting dependency order.",
        {
          type: "object",
          properties: {
            goal: { type: "string", description: "The high-level goal this graph achieves" },
            nodes: {
              type: "string",
              description: "JSON array of node specs: [{task, agentId?, model?, provider?, dependsOn?: number[]}]. dependsOn uses 0-based indices referring to other nodes.",
            },
          },
          required: ["goal", "nodes"],
        },
        async (args) => {
          const goal = String(args.goal);
          const nodeSpecs = safeJsonParse<NodeSpec[]>(String(args.nodes), []);

          if (nodeSpecs.length === 0) {
            return JSON.stringify({ error: "Nodes array is empty or invalid JSON" });
          }

          // Validate dependsOn indices
          for (let i = 0; i < nodeSpecs.length; i++) {
            const deps = nodeSpecs[i].dependsOn ?? [];
            for (const dep of deps) {
              if (dep < 0 || dep >= nodeSpecs.length) {
                return JSON.stringify({
                  error: `Node ${i} has invalid dependency index: ${dep} (must be 0-${nodeSpecs.length - 1})`,
                });
              }
              if (dep === i) {
                return JSON.stringify({ error: `Node ${i} depends on itself` });
              }
            }
          }

          // Create the graph
          const graph = taskGraphStore.create(goal);

          // Create nodes
          const nodeIds: string[] = [];
          for (let idx = 0; idx < nodeSpecs.length; idx++) {
            const spec = nodeSpecs[idx];
            const node = taskGraphStore.addNode(graph.id, spec.task, idx, {
              agentId: spec.agentId,
              model: spec.model,
              provider: spec.provider,
            });
            nodeIds.push(node.id);
          }

          // Create edges from dependsOn
          for (let i = 0; i < nodeSpecs.length; i++) {
            const deps = nodeSpecs[i].dependsOn ?? [];
            for (const depIdx of deps) {
              taskGraphStore.addEdge(graph.id, nodeIds[depIdx], nodeIds[i]);
            }
          }

          ctx.logger.info({ graphId: graph.id, nodeCount: nodeSpecs.length, goal: goal.slice(0, 80) }, "Task graph created");
          return JSON.stringify({
            created: true,
            graphId: graph.id,
            goal,
            nodeCount: nodeSpecs.length,
            nodeIds,
          });
        },
      );

      // execute_task_graph
      ctx.registerTool(
        "execute_task_graph",
        "Execute a task graph (DAG). Nodes are processed in dependency order with parallel execution where possible. Each node's task is dispatched through the LLM pipeline. Results are aggregated.",
        {
          type: "object",
          properties: {
            id: { type: "string", description: "Task graph ID to execute" },
          },
          required: ["id"],
        },
        async (args) => {
          const graphId = String(args.id);
          const graph = taskGraphStore.get(graphId);
          if (!graph) {
            return JSON.stringify({ error: `Task graph not found: ${graphId}` });
          }

          if (graph.status === "running") {
            return JSON.stringify({ error: `Task graph is already running: ${graphId}` });
          }

          // Mark graph as running
          taskGraphStore.updateGraphStatus(graphId, "running");

          let totalTokens = 0;
          const nodeResults = new Map<string, string>();

          try {
            // Process the DAG iteratively
            while (true) {
              const readyNodes = taskGraphStore.getReadyNodes(graphId);
              if (readyNodes.length === 0) {
                // Check if all nodes are done or if we're stuck
                const allNodes = taskGraphStore.getNodes(graphId);
                const pending = allNodes.filter((n) => n.status === "pending" || n.status === "running");
                if (pending.length === 0) break; // All done
                // If there are pending nodes but none are ready, we're deadlocked
                ctx.logger.error({ graphId, pendingCount: pending.length }, "Task graph deadlocked — no ready nodes");
                taskGraphStore.updateGraphStatus(graphId, "failed");
                return JSON.stringify({
                  error: "Task graph execution deadlocked",
                  graphId,
                  completedNodes: nodeResults.size,
                });
              }

              // Execute ready nodes in parallel (up to maxConcurrentNodes)
              const batch = readyNodes.slice(0, maxConcurrentNodes);

              const batchPromises = batch.map(async (node) => {
                taskGraphStore.updateNodeStatus(node.id, "running");

                // Gather results from dependencies to inject as context
                const edges = taskGraphStore.getEdges(graphId);
                const depEdges = edges.filter((e) => e.toNodeId === node.id);
                const depResults: string[] = [];
                for (const edge of depEdges) {
                  const depResult = nodeResults.get(edge.fromNodeId);
                  if (depResult) {
                    depResults.push(depResult);
                  }
                }

                const contextPrefix = depResults.length > 0
                  ? `Context from completed prerequisite tasks:\n${depResults.map((r, i) => `[Prerequisite ${i + 1}]: ${r}`).join("\n")}\n\n`
                  : "";

                const syntheticMsg: InboundMessage = {
                  id: `tg-${graphId}-${node.id}`,
                  channelId: "system",
                  from: "task-graph",
                  text: `${contextPrefix}Task: ${node.task}`,
                  timestamp: Date.now(),
                  metadata: {
                    source: "task_graph",
                    graphId,
                    nodeId: node.id,
                    ...(node.agentId ? { requestedAgent: node.agentId } : {}),
                  },
                };

                try {
                  const reply = await dispatchFn(syntheticMsg);
                  const result = reply ?? "Task completed (no output)";
                  nodeResults.set(node.id, result);
                  taskGraphStore.updateNodeStatus(node.id, "completed", result);

                  // Estimate tokens (rough: 4 chars per token)
                  const estimatedTokens = Math.ceil((node.task.length + result.length) / 4);
                  taskGraphStore.addGraphTokens(graphId, estimatedTokens, 0);
                  totalTokens += estimatedTokens;

                  ctx.logger.info({ graphId, nodeId: node.id, tokens: estimatedTokens }, "Task graph node completed");
                } catch (err) {
                  const errMsg = err instanceof Error ? err.message : String(err);
                  taskGraphStore.updateNodeStatus(node.id, "failed", undefined, errMsg);
                  nodeResults.set(node.id, `ERROR: ${errMsg}`);
                  ctx.logger.error({ err, graphId, nodeId: node.id }, "Task graph node failed");
                }
              });

              await Promise.all(batchPromises);

              // Check token budget
              if (totalTokens >= maxTokenBudget) {
                ctx.logger.warn({ graphId, totalTokens, maxTokenBudget }, "Task graph token budget exceeded");
                taskGraphStore.updateGraphStatus(graphId, "failed");
                return JSON.stringify({
                  error: "Token budget exceeded",
                  graphId,
                  totalTokens,
                  maxTokenBudget,
                  completedNodes: nodeResults.size,
                  results: Object.fromEntries(nodeResults),
                });
              }
            }

            // All nodes done — mark graph as completed
            taskGraphStore.updateGraphStatus(graphId, "completed");

            // Aggregate results
            const allNodes = taskGraphStore.getNodes(graphId);
            const aggregated = allNodes.map((n) => ({
              nodeId: n.id,
              task: n.task,
              status: n.status,
              result: nodeResults.get(n.id) ?? null,
            }));

            ctx.logger.info({ graphId, totalTokens, nodeCount: allNodes.length }, "Task graph execution completed");
            return JSON.stringify({
              completed: true,
              graphId,
              goal: graph.goal,
              totalTokens,
              nodeCount: allNodes.length,
              results: aggregated,
            });
          } catch (err) {
            const errMsg = err instanceof Error ? err.message : String(err);
            taskGraphStore.updateGraphStatus(graphId, "failed");
            ctx.logger.error({ err, graphId }, "Task graph execution failed");
            return JSON.stringify({
              error: `Task graph execution failed: ${errMsg}`,
              graphId,
              totalTokens,
              completedNodes: nodeResults.size,
            });
          }
        },
      );

      // get_task_graph
      ctx.registerTool(
        "get_task_graph",
        "Get details of a task graph including its nodes, edges, and execution status.",
        {
          type: "object",
          properties: {
            id: { type: "string", description: "Task graph ID" },
          },
          required: ["id"],
        },
        async (args) => {
          const graphId = String(args.id);
          const graph = taskGraphStore.get(graphId);
          if (!graph) {
            return JSON.stringify({ error: `Task graph not found: ${graphId}` });
          }

          const nodes = taskGraphStore.getNodes(graphId);
          const edges = taskGraphStore.getEdges(graphId);

          return JSON.stringify({
            graph: {
              id: graph.id,
              goal: graph.goal,
              status: graph.status,
              totalInputTokens: graph.totalInputTokens,
              totalOutputTokens: graph.totalOutputTokens,
              createdAt: graph.createdAt,
              completedAt: graph.completedAt,
            },
            nodes: nodes.map((n) => ({
              id: n.id,
              task: n.task,
              status: n.status,
              agentId: n.agentId,
              model: n.model,
              provider: n.provider,
              result: n.result,
            })),
            edges: edges.map((e) => ({
              id: e.id,
              from: e.fromNodeId,
              to: e.toNodeId,
            })),
          });
        },
      );

      // list_task_graphs
      ctx.registerTool(
        "list_task_graphs",
        "List all task graphs with their status and summary info.",
        {
          type: "object",
          properties: {},
        },
        async () => {
          const graphs = taskGraphStore.list();
          if (graphs.length === 0) {
            return JSON.stringify({ count: 0, graphs: [] });
          }
          return JSON.stringify({
            count: graphs.length,
            graphs: graphs.map((g: TaskGraph) => ({
              id: g.id,
              goal: g.goal,
              status: g.status,
              totalInputTokens: g.totalInputTokens,
              totalOutputTokens: g.totalOutputTokens,
              createdAt: g.createdAt,
              completedAt: g.completedAt,
            })),
          });
        },
      );

      ctx.logger.info("Task graph plugin activated (4 tools)");
    },
  };
}
