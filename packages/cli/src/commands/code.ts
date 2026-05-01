import { createInterface } from "node:readline";
import { resolve } from "node:path";
import { loadConfig } from "@tatya/core";
import {
  GroqProvider,
  GeminiProvider,
  OllamaProvider,
  SarvamProvider,
  OpenAIProvider,
  registerProvider,
  getProvider,
  type OllamaOptions,
} from "@tatya/llm";
import { CodingAgent } from "@tatya/code";
import { accent, muted, error as errorColor, heading, warn, symbols } from "../theme.js";
import { createSpinner } from "../spinner.js";

export async function codeCommand(opts: { config?: string; dir?: string }): Promise<void> {
  const config = loadConfig(opts.config);

  // Initialize LLM providers (same as chat.ts)
  const providers = config.llm.providers;

  if (providers.groq?.apiKey) {
    registerProvider(new GroqProvider(providers.groq.apiKey, providers.groq.models));
  }
  if (providers.gemini?.apiKey) {
    registerProvider(new GeminiProvider(providers.gemini.apiKey, providers.gemini.models));
  }
  if (providers.ollama) {
    const oc = providers.ollama as Record<string, unknown>;
    const ollamaOpts: OllamaOptions = {
      keepAlive: oc.keepAlive as string | undefined,
      numCtx: oc.numCtx as number | undefined,
      numGpu: oc.numGpu as number | undefined,
      numThread: oc.numThread as number | undefined,
      timeoutMs: oc.timeoutMs as number | undefined,
    };
    registerProvider(new OllamaProvider(oc.baseUrl as string ?? "http://localhost:11434", providers.ollama.models, ollamaOpts));
  }
  if (providers.sarvam?.apiKey) {
    registerProvider(new SarvamProvider(providers.sarvam.apiKey, providers.sarvam.models));
  }
  if (providers.openai?.apiKey) {
    const baseUrl = (providers.openai as Record<string, unknown>).baseUrl as string | undefined;
    registerProvider(new OpenAIProvider(providers.openai.apiKey, providers.openai.models, baseUrl));
  }

  const llmProvider = getProvider(config.llm.defaultProvider);
  if (!llmProvider) {
    console.log(errorColor(`\n  LLM provider "${config.llm.defaultProvider}" not found.`));
    console.log(muted("  Run: node packages/cli/dist/index.js setup\n"));
    process.exit(1);
  }

  // Resolve project directory
  const projectDir = resolve(opts.dir || process.cwd());

  // Create coding agent
  const agent = new CodingAgent({
    provider: llmProvider,
    model: config.llm.defaultModel,
    projectDir,
  });

  // Initialize: scan project
  const spinner = createSpinner("Scanning project...");
  spinner.start();
  const projectInfo = await agent.init();
  spinner.stop();

  // Show coding mode banner
  console.log("");
  console.log(accent("  ┌─────────────────────────────────────┐"));
  console.log(accent("  │") + heading("  TATYA CODE") + accent("                          │"));
  console.log(accent("  │") + muted(`  ${config.llm.defaultProvider}/${config.llm.defaultModel}`) + " ".repeat(Math.max(0, 27 - config.llm.defaultProvider.length - config.llm.defaultModel.length)) + accent("│"));
  console.log(accent("  └─────────────────────────────────────┘"));
  console.log("");
  console.log(muted(`  Project:  ${projectInfo.path}`));
  console.log(muted(`  Language: ${projectInfo.language}${projectInfo.framework ? ` (${projectInfo.framework})` : ""}`));
  if (projectInfo.hasGit) {
    console.log(muted(`  Branch:   ${projectInfo.gitBranch ?? "unknown"}${projectInfo.gitDirty ? " (dirty)" : ""}`));
  }
  console.log(muted(`  Tools:    ${agent.getToolCount()}`));
  console.log("");
  console.log(muted(`  Commands: /status /clear /model /git /project /quit`));
  console.log("");

  if (projectInfo.gitDirty) {
    console.log(warn(`  Warning: Working tree has uncommitted changes.\n`));
  }

  // REPL loop
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  const prompt = () => {
    rl.question(accent(`  You ${symbols.prompt} `), async (input) => {
      const text = input.trim();
      if (!text) return prompt();

      // Handle commands
      if (text.startsWith("/")) {
        handleCommand(text, config, agent, projectInfo);
        return prompt();
      }

      // Process with LLM
      const thinkSpinner = createSpinner("Thinking...");
      thinkSpinner.start();
      let firstChunk = true;

      try {
        const result = await agent.process(text);

        if (firstChunk) {
          thinkSpinner.stop();
          process.stdout.write(heading(`\n  Tatya ${symbols.prompt} `));
          firstChunk = false;
        }
        process.stdout.write(result.content);
        process.stdout.write("\n");
        console.log(muted(`  ${result.inputTokens + result.outputTokens} tokens`));
        console.log("");
      } catch (err) {
        thinkSpinner.stop();
        const errMsg = (err as Error).message;
        if (errMsg.includes("401") || errMsg.includes("authentication") || errMsg.includes("api_key")) {
          console.log(errorColor(`\n  Authentication error. Check your API key.\n`));
        } else {
          console.log(errorColor(`\n  Error: ${errMsg}\n`));
        }
      }

      prompt();
    });
  };

  rl.on("close", () => {
    console.log(muted("\n  Goodbye.\n"));
    process.exit(0);
  });

  prompt();
}

function handleCommand(
  cmd: string,
  config: import("@tatya/core").TatyaConfig,
  agent: import("@tatya/code").CodingAgent,
  projectInfo: import("@tatya/code").ProjectInfo,
): void {
  const [command, ...args] = cmd.slice(1).split(" ");

  switch (command) {
    case "quit":
    case "exit":
    case "q":
      console.log(muted("\n  Goodbye.\n"));
      process.exit(0);
      break;

    case "status":
      console.log("");
      console.log(muted(`  Provider:  ${config.llm.defaultProvider}`));
      console.log(muted(`  Model:     ${config.llm.defaultModel}`));
      console.log(muted(`  Project:   ${projectInfo.path}`));
      console.log(muted(`  Language:  ${projectInfo.language}`));
      console.log(muted(`  Tools:     ${agent.getToolCount()}`));
      console.log("");
      break;

    case "clear":
      agent.clearHistory();
      console.log(muted("\n  Conversation cleared.\n"));
      break;

    case "model":
      if (args[0]) {
        config.llm.defaultModel = args[0];
        agent.setModel(args[0]);
        console.log(muted(`\n  Switched to model: ${args[0]}\n`));
      } else {
        console.log(muted(`\n  Current model: ${config.llm.defaultModel}`));
        console.log(muted(`  Usage: /model <model-name>\n`));
      }
      break;

    case "git":
      if (projectInfo.hasGit) {
        console.log(muted(`\n  Branch: ${projectInfo.gitBranch ?? "unknown"}`));
        console.log(muted(`  Dirty:  ${projectInfo.gitDirty ? "yes" : "no"}\n`));
      } else {
        console.log(muted("\n  Not a git repository.\n"));
      }
      break;

    case "project":
      console.log(muted(`\n  Path:      ${projectInfo.path}`));
      console.log(muted(`  Language:  ${projectInfo.language}`));
      if (projectInfo.framework) console.log(muted(`  Framework: ${projectInfo.framework}`));
      if (projectInfo.packageManager) console.log(muted(`  Pkg Mgr:   ${projectInfo.packageManager}`));
      console.log("");
      break;

    case "help":
      console.log("");
      console.log(muted(`  /status   ${symbols.bullet} Show current session info`));
      console.log(muted(`  /model    ${symbols.bullet} Switch model (e.g. /model llama3.2)`));
      console.log(muted(`  /clear    ${symbols.bullet} Clear conversation history`));
      console.log(muted(`  /git      ${symbols.bullet} Show git info`));
      console.log(muted(`  /project  ${symbols.bullet} Show project info`));
      console.log(muted(`  /quit     ${symbols.bullet} Exit`));
      console.log("");
      break;

    default:
      console.log(muted(`\n  Unknown command: /${command}. Type /help\n`));
  }
}
