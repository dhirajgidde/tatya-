import { createInterface } from "node:readline";
import {
  loadConfig,
  type InboundMessage,
  type LLMMessage,
  generateId,
  deriveSessionKey,
} from "@tatya/core";
import { SessionStore, TranscriptStore } from "@tatya/sessions";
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
import { MemoryStore, createEmbeddingProvider } from "@tatya/memory";
import { dispatch, type PipelineServices, cleanupFileWatchers, DANGEROUS_TOOLS } from "@tatya/pipeline";
import type { ToolCall } from "@tatya/core";
import { PluginRegistry, createSystemToolsPlugin, createSkillCreatorPlugin, createAndroidBridgePlugin } from "@tatya/plugins";
import { accent, muted, error as errorColor, heading, warn, symbols } from "../theme.js";
import { showBanner } from "../banner.js";
import { createSpinner } from "../spinner.js";

export async function chatCommand(opts: { config?: string }): Promise<void> {
  const config = loadConfig(opts.config);

  // Initialize LLM providers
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

  // Initialize stores
  const sessionStore = new SessionStore(config.session.storePath);
  const transcriptStore = new TranscriptStore(config.session.transcriptDir);

  // Initialize memory (optional) with auto-fallback
  let memoryStore: MemoryStore | undefined;
  if (config.memory.enabled) {
    try {
      const embeddingProvider = await createEmbeddingProvider(
        config.memory.embeddingProvider ?? "auto",
        {
          openaiApiKey: config.llm.providers.openai?.apiKey ?? process.env.OPENAI_API_KEY,
          geminiApiKey: config.llm.providers.gemini?.apiKey ?? process.env.GEMINI_API_KEY,
          localModelPath: config.memory.localModelPath,
        },
      );
      memoryStore = new MemoryStore(config.memory.dbPath, embeddingProvider);
    } catch {
      // Memory is optional, continue without it
    }
  }

  // Initialize plugins with system tools
  const pluginRegistry = new PluginRegistry(config);
  await pluginRegistry.load(createSystemToolsPlugin());
  await pluginRegistry.load(createSkillCreatorPlugin());

  // Load Android bridge plugin
  const androidConfig = (config as unknown as Record<string, unknown>).android as Record<string, unknown> | undefined;
  await pluginRegistry.load(createAndroidBridgePlugin({
    adbPath: androidConfig?.adbPath as string | undefined,
    autoConnectHost: androidConfig?.autoConnectHost as string | undefined,
    autoConnectPort: androidConfig?.autoConnectPort as number | undefined,
    timeout: androidConfig?.timeout as number | undefined,
  }));

  // Tool confirmation for dangerous tools (readline-based)
  const confirmToolCall = async (toolCall: ToolCall): Promise<boolean> => {
    const argsStr = Object.entries(toolCall.arguments)
      .map(([k, v]) => `${k}: ${typeof v === "string" && v.length > 80 ? v.slice(0, 80) + "..." : v}`)
      .join(", ");

    console.log("");
    console.log(warn(`  ${symbols.tool} ${toolCall.name}(${argsStr})`));

    return new Promise((resolve) => {
      const confirmRl = createInterface({ input: process.stdin, output: process.stdout });
      confirmRl.question(warn(`  Allow? [y/N] `), (answer) => {
        confirmRl.close();
        const normalized = answer.trim().toLowerCase();
        const approved = normalized === "y" || normalized === "yes";
        if (approved) {
          console.log(muted(`  ${symbols.check} Approved`));
        } else {
          console.log(muted(`  ${symbols.cross} Denied`));
        }
        resolve(approved);
      });
    });
  };

  // Pipeline services
  const services: PipelineServices = {
    config,
    sessionStore,
    transcriptStore,
    llmProvider,
    memoryStore,
    pluginHooks: pluginRegistry,
    toolRegistry: pluginRegistry,
    confirmToolCall,
  };

  const sessionKey = deriveSessionKey("cli", "local");
  sessionStore.getOrCreate(sessionKey, "cli", "local", "You");

  // Show banner
  showBanner("0.1.0", config.llm.defaultProvider, config.llm.defaultModel);

  console.log(muted(`  Type your message. Commands: /status /clear /model /quit\n`));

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
        await handleCommand(text, config, sessionStore, transcriptStore, sessionKey, pluginRegistry);
        return prompt();
      }

      // Build inbound message for dispatch
      const msg: InboundMessage = {
        id: generateId(),
        channelId: "cli",
        from: "local",
        fromName: "You",
        text,
        timestamp: Date.now(),
      };

      // Show spinner while LLM thinks
      const spinner = createSpinner("Thinking...");
      spinner.start();
      let firstChunk = true;

      try {
        const result = await dispatch(
          msg,
          services,
          undefined,
          (chunk) => {
            if (firstChunk) {
              spinner.stop();
              process.stdout.write(heading(`\n  ${config.identity.name} ${symbols.prompt} `));
              firstChunk = false;
            }
            process.stdout.write(chunk);
          },
        );

        if (firstChunk) {
          // No streaming chunks came through
          spinner.stop();
          process.stdout.write(heading(`\n  ${config.identity.name} ${symbols.prompt} `));
          process.stdout.write(result.reply);
        }

        process.stdout.write("\n");
        console.log(muted(`  ${result.inputTokens + result.outputTokens} tokens`));
        console.log("");
      } catch (err) {
        spinner.stop();
        const errMsg = (err as Error).message;
        if (errMsg.includes("401") || errMsg.includes("authentication") || errMsg.includes("api_key")) {
          console.log(errorColor(`\n  Authentication error. Check your API key.`));
          console.log(muted(`  Run: node packages/cli/dist/index.js setup\n`));
        } else {
          console.log(errorColor(`\n  Error: ${errMsg}\n`));
        }
      }

      prompt();
    });
  };

  rl.on("close", () => {
    console.log(muted("\n  Goodbye.\n"));
    cleanupFileWatchers();
    memoryStore?.close();
    sessionStore.save();
    process.exit(0);
  });

  prompt();
}

async function handleCommand(
  cmd: string,
  config: import("@tatya/core").TatyaConfig,
  sessionStore: SessionStore,
  transcriptStore: TranscriptStore,
  sessionKey: string,
  pluginRegistry: PluginRegistry,
): Promise<void> {
  const [command, ...args] = cmd.slice(1).split(" ");

  switch (command) {
    case "quit":
    case "exit":
    case "q":
      console.log(muted("\n  Goodbye.\n"));
      sessionStore.save();
      process.exit(0);
      break;

    case "status": {
      const session = sessionStore.get(sessionKey);
      const history = transcriptStore.getRecentHistory(sessionKey);
      const tools = pluginRegistry.listTools();
      console.log("");
      console.log(muted(`  Provider:  ${config.llm.defaultProvider}`));
      console.log(muted(`  Model:     ${config.llm.defaultModel}`));
      console.log(muted(`  Messages:  ${history.length}`));
      console.log(muted(`  Tokens:    ${session?.tokenCount ?? 0}`));
      console.log(muted(`  Memory:    ${config.memory.enabled ? "on" : "off"}`));
      console.log(muted(`  Tools:     ${tools.length}`));
      console.log("");
      break;
    }

    case "clear":
      console.log(muted("\n  Conversation cleared.\n"));
      break;

    case "model":
      if (args[0]) {
        config.llm.defaultModel = args[0];
        console.log(muted(`\n  Switched to model: ${args[0]}\n`));
      } else {
        console.log(muted(`\n  Current model: ${config.llm.defaultModel}`));
        console.log(muted(`  Usage: /model <model-name>\n`));
      }
      break;

    case "help":
      console.log("");
      console.log(muted(`  /status  ${symbols.bullet} Show current session info`));
      console.log(muted(`  /model   ${symbols.bullet} Switch model (e.g. /model llama3.2)`));
      console.log(muted(`  /clear   ${symbols.bullet} Clear conversation history`));
      console.log(muted(`  /quit    ${symbols.bullet} Exit`));
      console.log("");
      break;

    default:
      console.log(muted(`\n  Unknown command: /${command}. Type /help\n`));
  }
}
