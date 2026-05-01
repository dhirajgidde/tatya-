import type { LLMMessage, LLMProvider, ToolDefinition, ToolCall } from "@tatya/core";
import { generateId } from "@tatya/core";
import type { CodingAgentOptions, CodingToolEntry, ProjectInfo, ConfirmFn } from "./types.js";
import { createCodingTools } from "./tools/index.js";
import { scanProject } from "./project-scanner.js";
import { buildCodingPrompt } from "./prompt.js";
import { showToolOutput, confirmAction, confirmDiff } from "./ui.js";

const MAX_ITERATIONS = 15;

export class CodingAgent {
  private provider: LLMProvider;
  private model: string;
  private projectDir: string;
  private maxIterations: number;
  private tools: CodingToolEntry[];
  private toolDefs: ToolDefinition[];
  private toolMap: Map<string, CodingToolEntry>;
  private messages: LLMMessage[] = [];
  private systemPrompt = "";
  private projectInfo: ProjectInfo | null = null;
  private onPartial?: (text: string) => void;
  private onToolCall?: (name: string, args: Record<string, unknown>) => void;
  private onToolResult?: (name: string, result: string, isError: boolean) => void;

  constructor(options: CodingAgentOptions) {
    this.provider = options.provider;
    this.model = options.model;
    this.projectDir = options.projectDir;
    this.maxIterations = options.maxIterations ?? MAX_ITERATIONS;
    this.onPartial = options.onPartial;
    this.onToolCall = options.onToolCall;
    this.onToolResult = options.onToolResult;

    // Default to terminal readline confirmation if none provided
    const confirmFn: ConfirmFn = options.confirmFn ?? (async (toolName, description) => {
      // For diff-based tools, show the diff then ask; otherwise use simple confirm
      if (toolName === "write_file_with_diff" || toolName === "create_file") {
        console.log("");
        console.log(description);
        return confirmAction(toolName, "Apply these changes?");
      }
      return confirmAction(toolName, description);
    });

    this.tools = createCodingTools(this.projectDir, confirmFn);
    this.toolDefs = this.tools.map(t => t.definition);
    this.toolMap = new Map(this.tools.map(t => [t.definition.name, t]));
  }

  /**
   * Initialize the agent: scan project, build system prompt.
   */
  async init(): Promise<ProjectInfo> {
    this.projectInfo = await scanProject(this.projectDir);
    this.systemPrompt = buildCodingPrompt(this.projectInfo);
    return this.projectInfo;
  }

  /**
   * Process a user message through the LLM tool loop.
   * Returns the final assistant text response.
   */
  async process(userMessage: string): Promise<{ content: string; inputTokens: number; outputTokens: number }> {
    this.messages.push({ role: "user", content: userMessage });

    let totalInput = 0;
    let totalOutput = 0;

    for (let iteration = 0; iteration < this.maxIterations; iteration++) {
      const response = await this.provider.chat({
        model: this.model,
        messages: this.messages,
        systemPrompt: this.systemPrompt,
        tools: this.toolDefs,
        onPartial: iteration === 0 ? this.onPartial : undefined,
      });

      totalInput += response.inputTokens;
      totalOutput += response.outputTokens;

      // No tool calls → return final response
      if (!response.toolCalls || response.toolCalls.length === 0) {
        const content = response.content || "(no response)";
        this.messages.push({ role: "assistant", content });
        return { content, inputTokens: totalInput, outputTokens: totalOutput };
      }

      // Assistant message with tool calls
      this.messages.push({
        role: "assistant",
        content: response.content || "",
        toolCalls: response.toolCalls,
      });

      // Execute each tool call
      for (const toolCall of response.toolCalls) {
        const entry = this.toolMap.get(toolCall.name);
        if (!entry) {
          this.messages.push({
            role: "tool_result",
            content: `Unknown tool: ${toolCall.name}`,
            toolResult: { toolCallId: toolCall.id, content: `Unknown tool: ${toolCall.name}`, isError: true },
          });
          continue;
        }

        this.onToolCall?.(toolCall.name, toolCall.arguments);

        let result: string;
        let isError = false;
        try {
          result = await entry.handler(toolCall.arguments);
        } catch (err) {
          result = `Tool error: ${(err as Error).message}`;
          isError = true;
        }

        this.onToolResult?.(toolCall.name, result, isError);
        showToolOutput(toolCall.name, result, isError);

        this.messages.push({
          role: "tool_result",
          content: result,
          toolResult: { toolCallId: toolCall.id, content: result, isError },
        });
      }
    }

    // Hit max iterations
    const fallback = "I've reached the maximum number of tool iterations. Please provide more specific instructions.";
    this.messages.push({ role: "assistant", content: fallback });
    return { content: fallback, inputTokens: totalInput, outputTokens: totalOutput };
  }

  /**
   * Clear conversation history (keeps system prompt).
   */
  clearHistory(): void {
    this.messages = [];
  }

  /**
   * Get current project info.
   */
  getProjectInfo(): ProjectInfo | null {
    return this.projectInfo;
  }

  /**
   * Switch LLM model.
   */
  setModel(model: string): void {
    this.model = model;
  }

  /**
   * Get tool count.
   */
  getToolCount(): number {
    return this.tools.length;
  }
}
