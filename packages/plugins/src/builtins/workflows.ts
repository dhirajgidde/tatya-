import { readFileSync, existsSync, readdirSync } from "node:fs";
import { resolve, extname } from "node:path";
import { parse as parseYaml } from "yaml";
import type { PluginDefinition, PluginContext, InboundMessage } from "@tatya/core";
import type { WorkflowStore, TriggerType, WorkflowStep, WorkflowStepType } from "@tatya/memory";

export interface WorkflowPluginOptions {
  workflowStore: WorkflowStore;
  cronService?: {
    add(name: string, pattern: string, handler: string, meta?: Record<string, string>): unknown;
    remove(id: string): boolean;
  };
  channelSender?: (channelId: string, to: string, message: string) => Promise<void>;
  dispatchFn?: (msg: InboundMessage) => Promise<string | void>;
}

interface WorkflowAction {
  type: "notify" | "llm_process" | "http" | "set_variable" | "spawn_agent";
  channelId?: string;
  to?: string;
  message?: string;
  prompt?: string;
  url?: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  variable?: string;
  value?: string;
  task?: string;
  agentId?: string;
}

function safeJsonParse<T>(json: string, fallback: T): T {
  try {
    return JSON.parse(json);
  } catch {
    return fallback;
  }
}

const VALID_ACTION_TYPES = new Set(["notify", "llm_process", "http", "set_variable", "spawn_agent"]);

/** Convert store action format to WorkflowAction, filtering out invalid types */
function toWorkflowActions(storeActions: Array<{ type: string; config: Record<string, unknown> }>): WorkflowAction[] {
  return storeActions
    .filter((a) => VALID_ACTION_TYPES.has(a.type))
    .map((a) => ({
      type: a.type as WorkflowAction["type"],
      ...(a.config as Omit<WorkflowAction, "type">),
    }));
}

/** Simple template substitution: replaces {{varName}} with context values */
function substituteVars(text: string, vars: Record<string, string>): string {
  return text.replace(/\{\{(\w+)\}\}/g, (_, key) => vars[key] ?? `{{${key}}}`);
}

/** Evaluate a simple condition expression against a context.
 *  Supports: `varName == "value"`, `varName != "value"`, `varName` (truthy check) */
function evaluateCondition(expr: string, vars: Record<string, string>): boolean {
  const trimmed = expr.trim();

  // Equality: varName == "value"
  const eqMatch = trimmed.match(/^(\w+)\s*==\s*"([^"]*)"$/);
  if (eqMatch) return vars[eqMatch[1]] === eqMatch[2];

  // Inequality: varName != "value"
  const neqMatch = trimmed.match(/^(\w+)\s*!=\s*"([^"]*)"$/);
  if (neqMatch) return vars[neqMatch[1]] !== neqMatch[2];

  // Numeric comparisons
  const ltMatch = trimmed.match(/^(\w+)\s*<\s*(\d+)$/);
  if (ltMatch) return (parseFloat(vars[ltMatch[1]] ?? "0")) < parseFloat(ltMatch[2]);

  const gtMatch = trimmed.match(/^(\w+)\s*>\s*(\d+)$/);
  if (gtMatch) return (parseFloat(vars[gtMatch[1]] ?? "0")) > parseFloat(gtMatch[2]);

  // Truthy check: varName
  if (/^\w+$/.test(trimmed)) {
    const val = vars[trimmed];
    return !!val && val !== "false" && val !== "0" && val !== "";
  }

  // Default to false for unrecognized expressions
  return false;
}

async function executeAction(
  action: WorkflowAction,
  options: WorkflowPluginOptions,
  context: { channelId?: string; from?: string; matchedText?: string; vars: Record<string, string> },
  logger: PluginContext["logger"],
): Promise<string> {
  try {
    switch (action.type) {
      case "notify": {
        const channelId = action.channelId ?? context.channelId;
        const to = action.to ?? context.from;
        const message = substituteVars(action.message ?? "Workflow notification triggered.", context.vars);
        if (channelId && to && options.channelSender) {
          await options.channelSender(channelId, to, message);
          return `notify: sent to ${channelId}:${to}`;
        }
        return "notify: skipped — missing channelSender, channelId, or to";
      }
      case "llm_process": {
        if (!options.dispatchFn) return "llm_process: skipped — no dispatchFn available";
        const channelId = action.channelId ?? context.channelId ?? "system";
        const from = action.to ?? context.from ?? "workflow";
        const prompt = substituteVars(action.prompt ?? context.matchedText ?? "Process this workflow trigger.", context.vars);
        const syntheticMsg: InboundMessage = {
          id: `wf-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          channelId,
          from,
          text: prompt,
          timestamp: Date.now(),
          metadata: { source: "workflow" },
        };
        const reply = await options.dispatchFn(syntheticMsg);
        return `llm_process: ${reply ?? "completed (no reply)"}`;
      }
      case "http": {
        if (!action.url) return "http: skipped — no url provided";
        const method = action.method ?? "GET";
        const headers = action.headers ?? {};
        const fetchOpts: RequestInit = { method, headers };
        if (action.body && method !== "GET") {
          fetchOpts.body = substituteVars(action.body, context.vars);
        }
        const response = await fetch(substituteVars(action.url, context.vars), fetchOpts);
        const body = await response.text();
        return `http: ${response.status} ${response.statusText} — ${body.slice(0, 200)}`;
      }
      case "set_variable": {
        const varName = action.variable;
        const varValue = action.value ?? "";
        if (varName) {
          context.vars[varName] = substituteVars(varValue, context.vars);
          return `set_variable: ${varName} = "${context.vars[varName]}"`;
        }
        return "set_variable: skipped — no variable name";
      }
      case "spawn_agent": {
        if (!options.dispatchFn) return "spawn_agent: skipped — no dispatchFn available";
        const task = substituteVars(action.task ?? "Background task", context.vars);
        const channelId = action.channelId ?? context.channelId ?? "system";
        const from = action.to ?? context.from ?? "workflow";
        const syntheticMsg: InboundMessage = {
          id: `wf-spawn-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          channelId,
          from,
          text: task,
          timestamp: Date.now(),
          metadata: {
            source: "workflow_spawn",
            ...(action.agentId ? { requestedAgent: action.agentId } : {}),
          },
        };
        const reply = await options.dispatchFn(syntheticMsg);
        return `spawn_agent: ${reply ?? "spawned"}`;
      }
      default:
        return `unknown action type: ${(action as WorkflowAction).type}`;
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.error({ err, actionType: action.type }, "Workflow action failed");
    return `${action.type}: error — ${msg}`;
  }
}

async function executeActions(
  actions: WorkflowAction[],
  options: WorkflowPluginOptions,
  context: { channelId?: string; from?: string; matchedText?: string },
  logger: PluginContext["logger"],
): Promise<string[]> {
  const vars: Record<string, string> = {};
  const results: string[] = [];
  for (const action of actions) {
    const result = await executeAction(action, options, { ...context, vars }, logger);
    results.push(result);
  }
  return results;
}

/** Execute the step graph for a workflow. Falls back to legacy actions if no steps defined. */
async function executeStepGraph(
  steps: WorkflowStep[],
  options: WorkflowPluginOptions,
  context: { channelId?: string; from?: string; matchedText?: string },
  logger: PluginContext["logger"],
): Promise<string[]> {
  if (steps.length === 0) return [];

  const vars: Record<string, string> = {};
  const results: string[] = [];
  const stepMap = new Map<string, WorkflowStep>();
  for (const s of steps) stepMap.set(s.id, s);

  // Start with the first step (lowest order)
  let currentStepId: string | undefined = steps[0].id;
  let safetyCounter = 0;
  const MAX_STEPS = 100;

  while (currentStepId && safetyCounter++ < MAX_STEPS) {
    const step = stepMap.get(currentStepId);
    if (!step) {
      results.push(`step error: step ${currentStepId} not found`);
      break;
    }

    switch (step.type) {
      case "action": {
        if (step.action) {
          const action = { type: step.action.type, ...step.action.config } as WorkflowAction;
          const result = await executeAction(action, options, { ...context, vars }, logger);
          results.push(result);
        }
        currentStepId = step.nextStepId;
        break;
      }
      case "condition": {
        if (step.condition) {
          const result = evaluateCondition(step.condition, vars);
          results.push(`condition: "${step.condition}" → ${result}`);
          currentStepId = result ? step.onTrue : step.onFalse;
        } else {
          currentStepId = step.nextStepId;
        }
        break;
      }
      case "loop": {
        const maxIter = step.maxIterations ?? 10;
        const bodyStepId = step.loopBodyStepId;
        if (!bodyStepId) {
          results.push("loop: skipped — no loop body step ID");
          currentStepId = step.nextStepId;
          break;
        }

        let iteration = 0;
        vars["_loop_iteration"] = "0";

        while (iteration < maxIter) {
          // Check loop condition
          if (step.loopCondition && !evaluateCondition(step.loopCondition, vars)) {
            results.push(`loop: condition "${step.loopCondition}" → false, exiting after ${iteration} iterations`);
            break;
          }

          // Execute body step(s) — walk from bodyStepId until we hit a step outside the loop
          let bodyCurrentId: string | undefined = bodyStepId;
          let bodySafety = 0;
          while (bodyCurrentId && bodySafety++ < MAX_STEPS) {
            const bodyStep = stepMap.get(bodyCurrentId);
            if (!bodyStep) break;

            if (bodyStep.type === "action" && bodyStep.action) {
              const action = { type: bodyStep.action.type, ...bodyStep.action.config } as WorkflowAction;
              const r = await executeAction(action, options, { ...context, vars }, logger);
              results.push(`loop[${iteration}]: ${r}`);
            }

            bodyCurrentId = bodyStep.nextStepId;
            // If next step is the loop step itself, stop body (loop will re-evaluate)
            if (bodyCurrentId === step.id) break;
          }

          iteration++;
          vars["_loop_iteration"] = String(iteration);
        }

        if (iteration >= maxIter) {
          results.push(`loop: max iterations (${maxIter}) reached`);
        }

        currentStepId = step.nextStepId;
        break;
      }
      default:
        results.push(`unknown step type: ${step.type}`);
        currentStepId = step.nextStepId;
    }
  }

  if (safetyCounter >= MAX_STEPS) {
    results.push("workflow: safety limit reached (100 steps)");
  }

  return results;
}

export function createWorkflowPlugin(options: WorkflowPluginOptions): PluginDefinition {
  const { workflowStore } = options;
  const cronIds = new Map<string, string>(); // workflowId → cronJobId

  return {
    id: "tatya-workflows",
    name: "Workflows",

    async activate(ctx: PluginContext) {
      // create_workflow
      ctx.registerTool(
        "create_workflow",
        "Create an automated workflow with a trigger (cron, message_pattern, webhook, or event) and a sequence of actions (notify, llm_process, http, set_variable, spawn_agent).",
        {
          type: "object",
          properties: {
            name: { type: "string", description: "Workflow name" },
            trigger_type: {
              type: "string",
              description: "Trigger type",
              enum: ["cron", "message_pattern", "webhook", "event"],
            },
            trigger_config: {
              type: "string",
              description: "JSON string of trigger config (e.g. {\"pattern\":\"0 9 * * *\"} for cron, {\"pattern\":\"^hello\"} for message_pattern)",
            },
            actions: {
              type: "string",
              description: "JSON string of action array, each: {type: 'notify'|'llm_process'|'http'|'set_variable'|'spawn_agent', channelId?, to?, message?, prompt?, url?, method?, headers?, body?, variable?, value?, task?, agentId?}",
            },
            condition: {
              type: "string",
              description: "Optional condition expression for the workflow",
            },
          },
          required: ["name", "trigger_type", "trigger_config", "actions"],
        },
        async (args) => {
          const name = String(args.name);
          const triggerType = String(args.trigger_type) as TriggerType;
          const triggerConfig = safeJsonParse<Record<string, unknown>>(String(args.trigger_config), {});
          const actions = safeJsonParse<WorkflowAction[]>(String(args.actions), []);
          const condition = args.condition ? String(args.condition) : undefined;

          if (actions.length === 0) {
            return JSON.stringify({ error: "Actions array is empty or invalid JSON" });
          }

          // Convert WorkflowAction[] to the store's action format
          const storeActions = actions.map((a) => ({
            type: a.type,
            config: {
              ...(a.channelId ? { channelId: a.channelId } : {}),
              ...(a.to ? { to: a.to } : {}),
              ...(a.message ? { message: a.message } : {}),
              ...(a.prompt ? { prompt: a.prompt } : {}),
              ...(a.url ? { url: a.url } : {}),
              ...(a.method ? { method: a.method } : {}),
              ...(a.headers ? { headers: a.headers } : {}),
              ...(a.body ? { body: a.body } : {}),
              ...(a.variable ? { variable: a.variable } : {}),
              ...(a.value ? { value: a.value } : {}),
              ...(a.task ? { task: a.task } : {}),
              ...(a.agentId ? { agentId: a.agentId } : {}),
            } as Record<string, unknown>,
          }));

          const workflow = workflowStore.create({
            name,
            triggerType,
            triggerConfig,
            actions: storeActions,
            condition,
          });

          // If cron trigger and cronService available, register it
          if (triggerType === "cron" && options.cronService && triggerConfig.pattern) {
            const cronPattern = String(triggerConfig.pattern);
            const job = options.cronService.add(
              `workflow-${workflow.id}`,
              cronPattern,
              `workflow:${workflow.id}`,
              { workflowId: workflow.id },
            );
            if (job && typeof job === "object" && "id" in (job as Record<string, unknown>)) {
              cronIds.set(workflow.id, String((job as Record<string, unknown>).id));
            }
          }

          ctx.logger.info({ workflowId: workflow.id, name, triggerType }, "Workflow created");
          return JSON.stringify({ created: workflow });
        },
      );

      // list_workflows
      ctx.registerTool(
        "list_workflows",
        "List all configured workflows with their triggers and actions.",
        {
          type: "object",
          properties: {},
        },
        async () => {
          const workflows = workflowStore.list();
          if (workflows.length === 0) {
            return JSON.stringify({ count: 0, workflows: [] });
          }
          return JSON.stringify({
            count: workflows.length,
            workflows: workflows.map((w) => ({
              id: w.id,
              name: w.name,
              triggerType: w.triggerType,
              triggerConfig: w.triggerConfig,
              actionCount: w.actions.length,
              stepCount: workflowStore.getSteps(w.id).length,
              enabled: w.enabled,
              createdAt: w.createdAt,
            })),
          });
        },
      );

      // remove_workflow
      ctx.registerTool(
        "remove_workflow",
        "Remove a workflow by its ID.",
        {
          type: "object",
          properties: {
            id: { type: "string", description: "Workflow ID to remove" },
          },
          required: ["id"],
        },
        async (args) => {
          const id = String(args.id);

          // Remove associated cron job if any
          const cronJobId = cronIds.get(id);
          if (cronJobId && options.cronService) {
            options.cronService.remove(cronJobId);
            cronIds.delete(id);
          }

          const removed = workflowStore.remove(id);
          if (!removed) {
            return JSON.stringify({ error: `Workflow not found: ${id}` });
          }

          ctx.logger.info({ workflowId: id }, "Workflow removed");
          return JSON.stringify({ removed: true, id });
        },
      );

      // trigger_workflow
      ctx.registerTool(
        "trigger_workflow",
        "Manually trigger a workflow by its ID, executing all its actions/steps immediately.",
        {
          type: "object",
          properties: {
            id: { type: "string", description: "Workflow ID to trigger" },
          },
          required: ["id"],
        },
        async (args) => {
          const id = String(args.id);
          const workflow = workflowStore.get(id);
          if (!workflow) {
            return JSON.stringify({ error: `Workflow not found: ${id}` });
          }

          // Try step graph first, fall back to legacy actions
          const steps = workflowStore.getSteps(id);
          let results: string[];
          if (steps.length > 0) {
            results = await executeStepGraph(steps, options, {}, ctx.logger);
          } else {
            const actions = toWorkflowActions(workflow.actions);
            results = await executeActions(actions, options, {}, ctx.logger);
          }

          workflowStore.recordTrigger(id);

          ctx.logger.info({ workflowId: id, resultCount: results.length, usedSteps: steps.length > 0 }, "Workflow manually triggered");
          return JSON.stringify({
            triggered: true,
            workflowId: id,
            workflowName: workflow.name,
            usedStepGraph: steps.length > 0,
            results,
          });
        },
      );

      // create_workflow_step
      ctx.registerTool(
        "create_workflow_step",
        "Add a step to a workflow's step graph. Steps execute in order and support conditions and loops.",
        {
          type: "object",
          properties: {
            workflow_id: { type: "string", description: "Workflow ID to add the step to" },
            type: { type: "string", description: "Step type: action, condition, or loop", enum: ["action", "condition", "loop"] },
            action: { type: "string", description: "For action steps: JSON of {type, config} — type is 'notify'|'llm_process'|'http'|'set_variable'|'spawn_agent'" },
            condition: { type: "string", description: "For condition steps: expression like 'varName == \"value\"'" },
            on_true: { type: "string", description: "For condition steps: step ID to jump to if true" },
            on_false: { type: "string", description: "For condition steps: step ID to jump to if false" },
            max_iterations: { type: "string", description: "For loop steps: max iterations (default 10)" },
            loop_condition: { type: "string", description: "For loop steps: condition to continue looping" },
            loop_body_step_id: { type: "string", description: "For loop steps: step ID of the loop body's first step" },
            next_step_id: { type: "string", description: "ID of the next step in linear flow" },
          },
          required: ["workflow_id", "type"],
        },
        async (args) => {
          const workflowId = String(args.workflow_id);
          const workflow = workflowStore.get(workflowId);
          if (!workflow) return JSON.stringify({ error: `Workflow not found: ${workflowId}` });

          const step = workflowStore.addStep({
            workflowId,
            type: String(args.type) as WorkflowStepType,
            action: args.action ? safeJsonParse(String(args.action), undefined) : undefined,
            condition: args.condition ? String(args.condition) : undefined,
            onTrue: args.on_true ? String(args.on_true) : undefined,
            onFalse: args.on_false ? String(args.on_false) : undefined,
            maxIterations: args.max_iterations ? parseInt(String(args.max_iterations), 10) : undefined,
            loopCondition: args.loop_condition ? String(args.loop_condition) : undefined,
            loopBodyStepId: args.loop_body_step_id ? String(args.loop_body_step_id) : undefined,
            nextStepId: args.next_step_id ? String(args.next_step_id) : undefined,
          });

          ctx.logger.info({ workflowId, stepId: step.id, type: step.type }, "Workflow step created");
          return JSON.stringify({ created: step });
        },
      );

      // get_workflow_details
      ctx.registerTool(
        "get_workflow_details",
        "Get full details of a workflow including all its steps.",
        {
          type: "object",
          properties: {
            id: { type: "string", description: "Workflow ID" },
          },
          required: ["id"],
        },
        async (args) => {
          const id = String(args.id);
          const workflow = workflowStore.get(id);
          if (!workflow) return JSON.stringify({ error: `Workflow not found: ${id}` });

          const steps = workflowStore.getSteps(id);
          return JSON.stringify({
            ...workflow,
            steps,
          });
        },
      );

      // import_workflow — load workflow from YAML
      ctx.registerTool(
        "import_workflow",
        "Import a workflow definition from a YAML file. The YAML should define name, trigger (type + config), and either actions or steps.",
        {
          type: "object",
          properties: {
            file_path: {
              type: "string",
              description: "Path to the YAML file (relative to workflows dir, or absolute)",
            },
          },
          required: ["file_path"],
        },
        async (args) => {
          const yamlDir = ctx.config.workflows?.yamlDir ?? "./workflows";
          let filePath = String(args.file_path);

          // Resolve relative paths against yamlDir
          if (!filePath.startsWith("/")) {
            filePath = resolve(yamlDir, filePath);
          }

          if (!existsSync(filePath)) {
            return JSON.stringify({ error: `File not found: ${filePath}` });
          }

          try {
            const raw = readFileSync(filePath, "utf-8");
            const def = parseYaml(raw) as Record<string, unknown>;

            if (!def.name || !def.trigger) {
              return JSON.stringify({ error: "YAML must define 'name' and 'trigger' fields" });
            }

            const trigger = def.trigger as Record<string, unknown>;
            const triggerType = String(trigger.type ?? "event") as TriggerType;
            const triggerConfig = (trigger.config ?? {}) as Record<string, unknown>;
            const condition = def.condition ? String(def.condition) : undefined;

            // Parse actions
            const rawActions = (def.actions ?? []) as Array<Record<string, unknown>>;
            const storeActions = rawActions.map((a) => ({
              type: String(a.type),
              config: (a.config ?? {}) as Record<string, unknown>,
            }));

            const workflow = workflowStore.create({
              name: String(def.name),
              triggerType,
              triggerConfig,
              actions: storeActions,
              condition,
            });

            // Parse and create steps if defined
            const rawSteps = (def.steps ?? []) as Array<Record<string, unknown>>;
            const createdSteps: WorkflowStep[] = [];
            for (const stepDef of rawSteps) {
              const step = workflowStore.addStep({
                workflowId: workflow.id,
                type: String(stepDef.type ?? "action") as WorkflowStepType,
                action: stepDef.action ? stepDef.action as { type: string; config: Record<string, unknown> } : undefined,
                condition: stepDef.condition ? String(stepDef.condition) : undefined,
                onTrue: stepDef.on_true ? String(stepDef.on_true) : undefined,
                onFalse: stepDef.on_false ? String(stepDef.on_false) : undefined,
                maxIterations: stepDef.max_iterations ? Number(stepDef.max_iterations) : undefined,
                loopCondition: stepDef.loop_condition ? String(stepDef.loop_condition) : undefined,
                loopBodyStepId: stepDef.loop_body_step_id ? String(stepDef.loop_body_step_id) : undefined,
                nextStepId: stepDef.next_step_id ? String(stepDef.next_step_id) : undefined,
              });
              createdSteps.push(step);
            }

            // Register cron if applicable
            if (triggerType === "cron" && options.cronService && triggerConfig.pattern) {
              const job = options.cronService.add(
                `workflow-${workflow.id}`,
                String(triggerConfig.pattern),
                `workflow:${workflow.id}`,
                { workflowId: workflow.id },
              );
              if (job && typeof job === "object" && "id" in (job as Record<string, unknown>)) {
                cronIds.set(workflow.id, String((job as Record<string, unknown>).id));
              }
            }

            ctx.logger.info({ workflowId: workflow.id, name: workflow.name, steps: createdSteps.length, file: filePath }, "Workflow imported from YAML");
            return JSON.stringify({
              imported: true,
              workflow,
              stepsCreated: createdSteps.length,
            });
          } catch (err) {
            return JSON.stringify({ error: `Failed to parse YAML: ${(err as Error).message}` });
          }
        },
      );

      // Hook: message_received — check message_pattern workflows
      ctx.registerHook("message_received", async (data) => {
        const msg = data as { channelId: string; from: string; text: string };

        const workflows = workflowStore.list();
        for (const workflow of workflows) {
          if (!workflow.enabled) continue;
          if (workflow.triggerType !== "message_pattern") continue;

          const config = workflow.triggerConfig as Record<string, unknown>;
          const pattern = config.pattern ? String(config.pattern) : null;
          if (!pattern) continue;

          try {
            const regex = new RegExp(pattern, "i");
            if (!regex.test(msg.text)) continue;

            ctx.logger.info(
              { workflowId: workflow.id, name: workflow.name, pattern },
              "Message pattern workflow triggered",
            );

            // Try step graph first, fall back to legacy actions
            const steps = workflowStore.getSteps(workflow.id);
            if (steps.length > 0) {
              await executeStepGraph(steps, options, {
                channelId: msg.channelId,
                from: msg.from,
                matchedText: msg.text,
              }, ctx.logger);
            } else {
              const actions = toWorkflowActions(workflow.actions);
              await executeActions(
                actions,
                options,
                { channelId: msg.channelId, from: msg.from, matchedText: msg.text },
                ctx.logger,
              );
            }

            workflowStore.recordTrigger(workflow.id);
          } catch (err) {
            ctx.logger.error({ err, workflowId: workflow.id, pattern }, "Failed to evaluate workflow pattern");
          }
        }

        return data;
      });

      ctx.logger.info("Workflow plugin activated (7 tools, 1 hook — enhanced with step graph engine)");
    },
  };
}
