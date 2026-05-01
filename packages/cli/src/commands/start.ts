import { loadConfig, loadAuthStore, resolveAuthProfile, fetchCodexUsage, chunkText, ensureValidToken, type ProviderUsageSnapshot, type InboundMessage, type OutboundMessage } from "@tatya/core";
import { existsSync, readFileSync, writeFileSync, chmodSync, mkdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { SessionStore, TranscriptStore } from "@tatya/sessions";
import { GroqProvider, GeminiProvider, OllamaProvider, SarvamProvider, OpenAIProvider, registerProvider, getProvider, type OllamaOptions } from "@tatya/llm";
import { MemoryStore, createEmbeddingProvider, distillMemories, EpisodeManager, GoalStore, LearningStore, KnowledgeStore, ProcedureStore, MetricsStore, WorldModelStore, WorkflowStore, RAGStore, TaskGraphStore, AgentThreadStore, HealingStore } from "@tatya/memory";
import { cognitiveDispatch, type PipelineServices, AuditLogger, cleanupFileWatchers, parseCronHandler, evaluateAutonomy, AutonomyService } from "@tatya/pipeline";
import { SecurityGate } from "@tatya/pipeline";
import { Gateway, registerVoiceHandlers, registerPipelineVoiceHandlers } from "@tatya/gateway";
import {
  TelegramChannel,
  registerChannel,
  getChannel,
  listChannels,
} from "@tatya/channels";
import {
  PluginRegistry,
  analyticsPlugin,
  moderationPlugin,
  exportPlugin,
  createSystemToolsPlugin,
  createBrowserToolsPlugin,
  createSkillCreatorPlugin,
  createAndroidBridgePlugin,
  createBatoceraPlugin,
  createExpenseTrackerPlugin,
  createAutoReplyPlugin,
  createMessageBridgePlugin,
  createDailyBriefingPlugin,
  createHealthMonitorPlugin,
  createDailyNotesPlugin,
  createUserProfilePlugin,
  createHeartbeatPlugin,
  createSpawnAgentPlugin,
  createBackgroundProcessPlugin,
  createMemoryToolsPlugin,
  createPackageManagerPlugin,
  createWebSearchPlugin,
  createWeatherPlugin,
  createContactsPlugin,
  createShoppingListPlugin,
  createFinancePlugin,
  createNewsRssPlugin,
  createTranslationPlugin,
  createMapsPlugin,
  createYouTubePlugin,
  createImageGenPlugin,
  createSmartHomePlugin,
  createSocialPosterPlugin,
  createQRCodePlugin,
  createEmailPlugin,
  createCalendarPlugin,
  loadSkillsFromDir,
  formatSkillsContext,
  createWorkflowPlugin,
  createRAGIngestPlugin,
  createTaskGraphPlugin,
  createPersistentThreadsPlugin,
  createSelfHealingPlugin,
  getTaskSummary,
  createKolhapuriPlugin,
  createDownloadManagerPlugin,
  createOsBridgePlugin,
  createNewsRadarPlugin,
  createFileOrganizerPlugin,
  createClawCodePlugin,
} from "@tatya/plugins";
import { SarvamSTTProvider, SarvamTTSProvider } from "@tatya/voice";
import { CronService, type CronJob } from "@tatya/cron";
import { TelegramCodingBridge } from "@tatya/code";
import { showBanner } from "../banner.js";
import { heading, muted, success, warn, error as errorColor, accent, symbols } from "../theme.js";
import { withSpinner } from "../spinner.js";

export async function startCommand(opts: { config?: string }): Promise<void> {
  let config;
  try {
    config = loadConfig(opts.config);
  } catch (err) {
    console.log(errorColor(`  ${symbols.cross} ${(err as Error).message}`));
    process.exit(1);
  }

  // Show banner
  showBanner("0.1.0", config.llm.defaultProvider, config.llm.defaultModel);

  console.log(muted(`  Starting ${config.identity.name}...\n`));

  const authStorePath = config.auth?.storePath;

  // Initialize stores
  const sessionStore = new SessionStore(config.session.storePath);
  const transcriptStore = new TranscriptStore(config.session.transcriptDir);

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

  // --- OpenAI: API key → auth store OAuth (Codex CLI) ---
  if (providers.openai?.apiKey) {
    const baseUrl = (providers.openai as Record<string, unknown>).baseUrl as string | undefined;
    registerProvider(new OpenAIProvider(providers.openai.apiKey, providers.openai.models, baseUrl));
  } else {
    const store = loadAuthStore(authStorePath);
    const codexProfile = resolveAuthProfile("openai-codex", store);
    if (codexProfile?.type === "oauth" && codexProfile.access) {
      // Auto-refresh if expired
      const profileId = Object.entries(store.profiles).find(([, p]) => p === codexProfile)?.[0];
      if (profileId) {
        const token = await ensureValidToken(profileId, store, authStorePath);
        if (token) {
          registerProvider(new OpenAIProvider(token));
          console.log(muted(`    Using OpenAI OAuth (Codex subscription)`));
        }
      } else if (!codexProfile.expires || codexProfile.expires > Date.now()) {
        registerProvider(new OpenAIProvider(codexProfile.access));
      }
    }
  }

  const llmProvider = getProvider(config.llm.defaultProvider);
  if (!llmProvider) {
    console.log(errorColor(`  ${symbols.cross} LLM provider "${config.llm.defaultProvider}" not found`));
    console.log(muted(`    Check that the API key is set in .env and defaultProvider matches a configured provider`));
    process.exit(1);
  }

  // Initialize memory with auto-fallback embedding provider
  let memoryStore: MemoryStore | undefined;
  let embeddingProviderId: string | undefined;
  if (config.memory.enabled) {
    const embeddingProvider = await withSpinner("Initializing memory...", async () => {
      const ep = await createEmbeddingProvider(
        config.memory.embeddingProvider ?? "auto",
        {
          openaiApiKey: config.llm.providers.openai?.apiKey ?? process.env.OPENAI_API_KEY,
          geminiApiKey: config.llm.providers.gemini?.apiKey ?? process.env.GEMINI_API_KEY,
          localModelPath: config.memory.localModelPath,
        },
      );
      memoryStore = new MemoryStore(config.memory.dbPath, ep);
      return ep;
    });
    embeddingProviderId = embeddingProvider?.id;
  }

  // Initialize episode manager (Phase 2 — shares MemoryStore's SQLite connection)
  let episodeManager: EpisodeManager | undefined;
  if (memoryStore && config.cognitive?.enabled && config.cognitive.episodicMemory !== false) {
    episodeManager = new EpisodeManager(memoryStore.getDb());
  }

  // Initialize goal store (Phase 3 — shares MemoryStore's SQLite connection)
  let goalStore: GoalStore | undefined;
  if (memoryStore && config.cognitive?.enabled && config.cognitive.goals !== false) {
    goalStore = new GoalStore(memoryStore.getDb());
  }

  // Initialize Phase 4 stores (shares MemoryStore's SQLite connection)
  let knowledgeStore: KnowledgeStore | undefined;
  if (memoryStore && config.cognitive?.enabled && config.cognitive.knowledgeGraph !== false) {
    knowledgeStore = new KnowledgeStore(memoryStore.getDb());
  }

  let learningStore: LearningStore | undefined;
  if (memoryStore && config.cognitive?.enabled && config.cognitive.learning !== false) {
    learningStore = new LearningStore(memoryStore.getDb());
  }

  let procedureStore: ProcedureStore | undefined;
  if (memoryStore && config.cognitive?.enabled && config.cognitive.learning !== false) {
    procedureStore = new ProcedureStore(memoryStore.getDb());
  }

  // Initialize metrics store (Phase 5 — shares MemoryStore's SQLite connection)
  let metricsStore: MetricsStore | undefined;
  if (memoryStore && config.cognitive?.enabled && config.cognitive.metacognition !== false) {
    metricsStore = new MetricsStore(memoryStore.getDb());
  }

  // Initialize world model store (Phase 6 — shares MemoryStore's SQLite connection)
  let worldModelStore: WorldModelStore | undefined;
  if (memoryStore && config.cognitive?.enabled && config.cognitive.worldModel !== false) {
    worldModelStore = new WorldModelStore(memoryStore.getDb());
  }

  // Initialize new feature stores (shares MemoryStore's SQLite connection)
  let workflowStore: WorkflowStore | undefined;
  if (memoryStore && config.workflows?.enabled) {
    workflowStore = new WorkflowStore(memoryStore.getDb());
  }

  let ragStore: RAGStore | undefined;
  if (memoryStore && config.rag?.enabled) {
    ragStore = new RAGStore(memoryStore.getDb());
  }

  let taskGraphStore: TaskGraphStore | undefined;
  if (memoryStore && config.taskGraphs?.enabled) {
    taskGraphStore = new TaskGraphStore(memoryStore.getDb());
  }

  let agentThreadStore: AgentThreadStore | undefined;
  if (memoryStore && config.threads?.enabled) {
    agentThreadStore = new AgentThreadStore(memoryStore.getDb());
  }

  let healingStore: HealingStore | undefined;
  if (memoryStore && config.selfHealing?.enabled) {
    healingStore = new HealingStore(memoryStore.getDb());
  }

  // Provider usage tracking (OAuth-based providers)
  let usageCache: ProviderUsageSnapshot[] | null = null;
  let usageCacheAt = 0;
  const usageTtlMs = 60_000;
  const getUsageSnapshots = async (): Promise<ProviderUsageSnapshot[]> => {
    const now = Date.now();
    if (usageCache && now - usageCacheAt < usageTtlMs) return usageCache;

    usageCacheAt = now;
    const store = loadAuthStore(authStorePath);
    const snapshots: ProviderUsageSnapshot[] = [];

    // OpenAI Codex subscription usage
    const codexProfile = resolveAuthProfile("openai-codex", store);
    if (codexProfile?.type === "oauth") {
      const codexProfileId = Object.entries(store.profiles).find(([, p]) => p === codexProfile)?.[0];
      if (codexProfile.expires && codexProfile.expires < Date.now()) {
        if (codexProfileId) {
          const refreshed = await ensureValidToken(codexProfileId, store, authStorePath);
          if (refreshed) {
            snapshots.push(await fetchCodexUsage(refreshed, codexProfile.accountId));
          } else {
            snapshots.push({
              provider: "openai-codex",
              displayName: "Codex",
              windows: [],
              error: "token expired — refresh failed",
            });
          }
        }
      } else {
        snapshots.push(await fetchCodexUsage(codexProfile.access, codexProfile.accountId));
      }
    }

    usageCache = snapshots;
    return snapshots;
  };

  // Initialize plugins
  const pluginRegistry = new PluginRegistry(config);

  // Load built-in plugins
  await pluginRegistry.load(analyticsPlugin);
  await pluginRegistry.load(moderationPlugin);
  await pluginRegistry.load(exportPlugin);
  await pluginRegistry.load(createKolhapuriPlugin());

  // Initialize cron (before system tools so we can pass it)
  let cronService: CronService | undefined;
  if (config.cron.enabled) {
    cronService = new CronService(config.cron.storePath);
    // Note: startAll() is called later, after channels are connected and onFire is registered
  }

  // Thread executor — captured when persistent-threads plugin activates (after startAll)
  let threadExecutor: ((threadId: string) => Promise<void>) | undefined;

  // Load system tools plugin with channel sender and cron service
  const channelSender = async (channelId: string, to: string, message: string): Promise<void> => {
    const channel = listChannels().find((c) => c.id === channelId);
    if (!channel) throw new Error(`Channel not found: ${channelId}`);
    await channel.send({ channelId, to, text: message });
  };
  const channelLister = () => listChannels().map((c) => ({ id: c.id, status: c.status() }));
  await pluginRegistry.load(createSystemToolsPlugin({ channelSender, channelLister, cronService }));

  // Load package manager plugin
  const pkgMgrConfig = (config as unknown as Record<string, unknown>).packageManager as Record<string, unknown> | undefined;
  await pluginRegistry.load(createPackageManagerPlugin({
    sudoMethod: pkgMgrConfig?.sudoMethod as string | undefined,
    blockedPackages: pkgMgrConfig?.blockedPackages as string[] | undefined,
    allowedManagers: pkgMgrConfig?.allowedManagers as string[] | undefined,
  }));

  // Load browser tools plugin
  await pluginRegistry.load(createBrowserToolsPlugin());

  // Load Android bridge plugin
  const androidConfig = (config as unknown as Record<string, unknown>).android as Record<string, unknown> | undefined;
  await pluginRegistry.load(createAndroidBridgePlugin({
    adbPath: androidConfig?.adbPath as string | undefined,
    autoConnectHost: androidConfig?.autoConnectHost as string | undefined,
    autoConnectPort: androidConfig?.autoConnectPort as number | undefined,
    timeout: androidConfig?.timeout as number | undefined,
  }));

  // Load Batocera plugin
  const batoceraConfig = (config as unknown as Record<string, unknown>).batocera as Record<string, unknown> | undefined;
  await pluginRegistry.load(createBatoceraPlugin({
    host: batoceraConfig?.host as string | undefined,
    port: batoceraConfig?.port as number | undefined,
    username: batoceraConfig?.username as string | undefined,
    password: batoceraConfig?.password as string | undefined,
    privateKeyPath: batoceraConfig?.privateKeyPath as string | undefined,
    connectTimeout: batoceraConfig?.connectTimeout as number | undefined,
    commandTimeout: batoceraConfig?.commandTimeout as number | undefined,
    autoConnect: batoceraConfig?.autoConnect as boolean | undefined,
  }));

  // Load skill creator plugin (self-extending skills system)
  await pluginRegistry.load(createSkillCreatorPlugin());

  // Load new utility plugins
  await pluginRegistry.load(createExpenseTrackerPlugin());
  await pluginRegistry.load(createAutoReplyPlugin({ channelSender }));
  await pluginRegistry.load(createMessageBridgePlugin({ channelSender }));
  await pluginRegistry.load(createDailyBriefingPlugin({ channelSender }));
  await pluginRegistry.load(createHealthMonitorPlugin({ channelSender }));

  // Load new plugins (Phase 1: zero-dependency)
  const webSearchConfig = (config as unknown as Record<string, unknown>).webSearch as Record<string, unknown> | undefined;
  await pluginRegistry.load(createWebSearchPlugin({
    engine: webSearchConfig?.engine as "duckduckgo" | "searxng" | undefined,
    searxngUrl: webSearchConfig?.searxngUrl as string | undefined,
    maxResults: webSearchConfig?.maxResults as number | undefined,
  }));

  const weatherConfig = (config as unknown as Record<string, unknown>).weather as Record<string, unknown> | undefined;
  await pluginRegistry.load(createWeatherPlugin({
    defaultCity: weatherConfig?.defaultCity as string | undefined,
    units: weatherConfig?.units as "metric" | "imperial" | undefined,
  }));

  await pluginRegistry.load(createContactsPlugin());
  await pluginRegistry.load(createShoppingListPlugin());
  await pluginRegistry.load(createFinancePlugin());
  await pluginRegistry.load(createNewsRssPlugin());
  await pluginRegistry.load(createNewsRadarPlugin({ channelSender, memoryStore }));
  await pluginRegistry.load(createFileOrganizerPlugin({ ragStore, memoryStore }));

  const translationConfig = (config as unknown as Record<string, unknown>).translation as Record<string, unknown> | undefined;
  await pluginRegistry.load(createTranslationPlugin({
    provider: translationConfig?.provider as "lingva" | "mymemory" | "libretranslate" | undefined,
    libreTranslateUrl: translationConfig?.libreTranslateUrl as string | undefined,
  }));

  const mapsConfig = (config as unknown as Record<string, unknown>).maps as Record<string, unknown> | undefined;
  await pluginRegistry.load(createMapsPlugin({
    userAgent: mapsConfig?.userAgent as string | undefined,
  }));

  // Phase 2: optional-key plugins
  const youtubeConfig = (config as unknown as Record<string, unknown>).youtube as Record<string, unknown> | undefined;
  await pluginRegistry.load(createYouTubePlugin({
    apiKey: youtubeConfig?.apiKey as string | undefined,
  }));

  const imageGenConfig = (config as unknown as Record<string, unknown>).imageGen as Record<string, unknown> | undefined;
  const imageGenProvider = imageGenConfig?.provider as "pollinations" | "openai" | "stability" | "gemini" | undefined;
  let imageGenApiKey = imageGenConfig?.apiKey as string | undefined;
  if (!imageGenApiKey && imageGenProvider === "gemini" && providers.gemini?.apiKey) {
    imageGenApiKey = providers.gemini.apiKey;
  }
  await pluginRegistry.load(createImageGenPlugin({
    provider: imageGenProvider,
    apiKey: imageGenApiKey,
    outputDir: imageGenConfig?.outputDir as string | undefined,
  }));

  // Smart home — only load if HA credentials are configured
  const smartHomeConfig = (config as unknown as Record<string, unknown>).smartHome as Record<string, unknown> | undefined;
  if (smartHomeConfig?.haUrl && smartHomeConfig?.haToken) {
    await pluginRegistry.load(createSmartHomePlugin({
      haUrl: smartHomeConfig.haUrl as string,
      haToken: smartHomeConfig.haToken as string,
      timeout: smartHomeConfig.timeout as number | undefined,
    }));
  }

  // Social poster — only load if at least one platform is configured
  const socialConfig = (config as unknown as Record<string, unknown>).social as Record<string, unknown> | undefined;
  if (socialConfig?.twitter || socialConfig?.bluesky) {
    const twitterConfig = socialConfig.twitter as Record<string, unknown> | undefined;
    const blueskyConfig = socialConfig.bluesky as Record<string, unknown> | undefined;
    await pluginRegistry.load(createSocialPosterPlugin({
      twitter: twitterConfig ? {
        apiKey: twitterConfig.apiKey as string,
        apiSecret: twitterConfig.apiSecret as string,
        accessToken: twitterConfig.accessToken as string,
        accessTokenSecret: twitterConfig.accessTokenSecret as string,
      } : undefined,
      bluesky: blueskyConfig ? {
        identifier: blueskyConfig.identifier as string,
        password: blueskyConfig.password as string,
      } : undefined,
    }));
  }

  // Phase 3: npm-dependency plugins
  await pluginRegistry.load(createQRCodePlugin());

  // Email — only load if IMAP/SMTP credentials are configured
  const emailConfig = (config as unknown as Record<string, unknown>).email as Record<string, unknown> | undefined;
  if (emailConfig?.imap && emailConfig?.smtp) {
    const imapConfig = emailConfig.imap as Record<string, unknown>;
    const smtpConfig = emailConfig.smtp as Record<string, unknown>;
    await pluginRegistry.load(createEmailPlugin({
      imap: {
        host: imapConfig.host as string,
        port: imapConfig.port as number,
        user: imapConfig.user as string,
        password: imapConfig.password as string,
        tls: imapConfig.tls as boolean | undefined,
      },
      smtp: {
        host: smtpConfig.host as string,
        port: smtpConfig.port as number,
        user: smtpConfig.user as string,
        password: smtpConfig.password as string,
        tls: smtpConfig.tls as boolean | undefined,
      },
      fromAddress: emailConfig.fromAddress as string | undefined,
    }));
  }

  // Calendar — only load if provider credentials are configured
  const calendarConfig = (config as unknown as Record<string, unknown>).calendar as Record<string, unknown> | undefined;
  if (calendarConfig?.caldav || calendarConfig?.google) {
    const caldavConfig = calendarConfig.caldav as Record<string, unknown> | undefined;
    const googleCalConfig = calendarConfig.google as Record<string, unknown> | undefined;
    await pluginRegistry.load(createCalendarPlugin({
      provider: calendarConfig.provider as "caldav" | "google" | undefined,
      caldav: caldavConfig ? {
        serverUrl: caldavConfig.serverUrl as string,
        username: caldavConfig.username as string,
        password: caldavConfig.password as string,
      } : undefined,
      google: googleCalConfig ? {
        apiKey: googleCalConfig.apiKey as string,
        calendarId: googleCalConfig.calendarId as string | undefined,
      } : undefined,
    }));
  }

  // Load daily notes plugin (Feature 5)
  await pluginRegistry.load(createDailyNotesPlugin({ notesDir: config.dailyNotes?.dir }));

  // Load user profile plugin (Feature 2)
  await pluginRegistry.load(createUserProfilePlugin({ usersDir: config.users?.dir }));

  // Load memory tools plugin (remember, forget, recall, tag, list_tags)
  if (memoryStore) {
    await pluginRegistry.load(createMemoryToolsPlugin({ memoryStore }));
  }

  const plugins = pluginRegistry.listPlugins();
  const tools = pluginRegistry.listTools();
  // Initialize security gate
  let securityGate: SecurityGate | undefined;
  if (config.security) {
    securityGate = new SecurityGate(config.security, undefined, (event) => {
      const expiresMin = Math.max(1, Math.round((event.expiresAt - Date.now()) / 60000));
      console.log("");
      console.log(warn(`  ${symbols.bullet} Pairing code ${accent(event.code)} for ${event.from} on ${event.channelId} ${muted(`(expires ${expiresMin}m)`)}`));
      console.log(muted(`    Allow: tatya security allow ${event.channelId} ${event.from}`));
      console.log("");
    });
  }

  // Initialize audit logger
  let auditLogger: AuditLogger | undefined;
  if (config.audit?.enabled) {
    auditLogger = new AuditLogger({
      logPath: config.audit.logPath ?? "./data/audit.jsonl",
      maxFileSize: config.audit.maxFileSize ?? 10 * 1024 * 1024,
    });
  }

  // Load local skills (Feature 7)
  const skills = loadSkillsFromDir(config.tools?.skillsDir ?? "./skills");
  const skillsContext = formatSkillsContext(skills);
  // Pipeline services — include tool registry from plugins
  const services: PipelineServices = {
    config,
    sessionStore,
    transcriptStore,
    llmProvider,
    memoryStore,
    pluginHooks: pluginRegistry,
    securityGate,
    toolRegistry: pluginRegistry,
    auditLogger,
    skillsContext: skillsContext || undefined,
    episodeManager,
    goalStore,
    knowledgeStore,
    learningStore,
    procedureStore,
    metricsStore,
    worldModelStore,
    ragStore,
    healingStore,
  };

  // Telegram coding mode bridge
  let telegramRef: TelegramChannel | null = null;
  const codingBridge = new TelegramCodingBridge();

  // Message handler
  const handleMessage = async (msg: InboundMessage): Promise<string | void> => {
    // --- Telegram coding mode routing (before dispatch) ---
    if (msg.channelId === "telegram" && telegramRef && !msg.metadata?.source) {
      const text = msg.text.trim();
      const chatId = (msg.metadata?.chatId as number) ?? msg.from;

      // Helper to send a message back on Telegram
      const telegramSend = async (cid: number | string, t: string) => {
        const channel = listChannels().find((c) => c.id === "telegram");
        await channel?.send({ channelId: "telegram", to: String(cid), text: t, metadata: { chatId: cid } });
      };
      const telegramTyping = async (cid: number | string) => {
        const channel = listChannels().find((c) => c.id === "telegram");
        await channel?.sendTyping?.(String(cid));
      };

      // /code <path> — start coding mode
      if (text.startsWith("/code ")) {
        const projectDir = text.slice(6).trim();
        if (!projectDir) {
          await telegramSend(chatId, "Usage: /code /path/to/project");
          return;
        }
        try {
          const sendConfirm = (cid: number | string, t: string) => telegramRef!.sendConfirmation(cid, t);
          const reply = await codingBridge.startSession(
            msg.from, chatId, projectDir, llmProvider, config.llm.defaultModel,
            telegramSend, sendConfirm,
          );
          await telegramSend(chatId, reply);
        } catch (err) {
          await telegramSend(chatId, `Failed to start coding mode: ${(err as Error).message}`);
        }
        return;
      }

      // /exitcode — leave coding mode
      if (text === "/exitcode") {
        codingBridge.endSession(msg.from);
        await telegramSend(chatId, "Coding mode ended. Back to normal Tatya.");
        return;
      }

      // If user is in coding mode, route to CodingAgent (skip dispatch)
      if (codingBridge.isActive(msg.from)) {
        console.log(muted(`  ${symbols.bullet} Coding mode message from ${msg.from}`));
        await codingBridge.processMessage(msg.from, msg.text, telegramSend, telegramTyping);
        return;
      }
    }
    // --- End coding mode routing ---

    // Background dispatches (spawn, thread, heartbeat, workflow) handle their own delivery.
    // We must NOT send chunks directly — msg.from may be a synthetic ID like "agent:dagadu:..."
    // which is not a valid recipient on the channel (e.g. Telegram expects numeric chat IDs).
    const isBackgroundDispatch = !!(
      msg.metadata?.source === "spawn_agent" ||
      msg.metadata?.source === "persistent_thread" ||
      msg.metadata?.source === "heartbeat" ||
      msg.metadata?.source === "workflow_spawn"
    );

    console.log(muted(`  ${symbols.bullet} Message from ${msg.from} on ${msg.channelId}${isBackgroundDispatch ? " (background)" : ""}`));
    try {
      const channel = listChannels().find((c) => c.id === msg.channelId);

      // Streaming buffer: accumulates partial LLM text and sends periodically
      let streamedLength = 0;
      let streamBuffer = "";
      let streamTimer: ReturnType<typeof setTimeout> | null = null;
      const STREAM_INTERVAL_MS = 1500; // send every 1.5s
      const STREAM_MIN_CHARS = 80;     // minimum chars before sending

      const flushStream = async () => {
        if (streamTimer) { clearTimeout(streamTimer); streamTimer = null; }
        if (!channel || isBackgroundDispatch) return;
        const pending = streamBuffer.slice(streamedLength);
        if (pending.length < STREAM_MIN_CHARS) return;
        // Find a clean break point (newline or space)
        let breakAt = pending.lastIndexOf("\n", pending.length);
        if (breakAt < STREAM_MIN_CHARS) breakAt = pending.lastIndexOf(" ", pending.length);
        if (breakAt < STREAM_MIN_CHARS) return; // wait for more text
        const toSend = pending.slice(0, breakAt).trim();
        if (!toSend) return;
        streamedLength += breakAt;
        try {
          await channel.send({
            channelId: msg.channelId,
            to: msg.from,
            text: toSend,
            metadata: msg.metadata,
          });
        } catch (err) {
          console.log(muted(`  ${symbols.bullet} Stream chunk send failed: ${(err as Error).message}`));
        }
      };

      let pendingFlush: Promise<void> | null = null;
      const onPartial = !isBackgroundDispatch ? (text: string) => {
        streamBuffer = text; // onPartial receives cumulative text
        if (!streamTimer) {
          streamTimer = setTimeout(() => {
            streamTimer = null;
            pendingFlush = flushStream();
          }, STREAM_INTERVAL_MS);
        }
      } : undefined;

      const result = await cognitiveDispatch(msg, services, () => {
        if (!isBackgroundDispatch) channel?.sendTyping?.(msg.from);
      }, onPartial);

      // Clear any pending stream timer and wait for in-flight flush to complete
      if (streamTimer) { clearTimeout(streamTimer); streamTimer = null; }
      if (pendingFlush) { await pendingFlush; }

      // For background dispatches, skip direct channel delivery — the caller handles it
      if (isBackgroundDispatch) {
        const bgCostStr = result.costUsd ? `, $${result.costUsd.toFixed(4)}` : "";
        console.log(muted(`  ${symbols.bullet} Background dispatch done (${result.inputTokens + result.outputTokens} tokens${bgCostStr})`));
        return result.reply;
      }

      // Extract imagePath from pipeline result (generate_image tool output)
      let imagePath: string | undefined;
      try {
        const match = result.reply.match(/"filePath"\s*:\s*"([^"]*\/data\/images\/[^"]*)"/);
        if (match?.[1]) imagePath = match[1];
      } catch { /* ignore parse errors */ }

      // Extract documentPath from pipeline metadata (send_document tool output)
      const documentPath = result.metadata?.documentPath as string | undefined;

      // Send only the remaining un-streamed portion
      const remaining = result.reply.slice(streamedLength).trim();
      const attachOnce = { imagePath, documentPath };
      const consumeAttachments = () => {
        const m = { ...(attachOnce.imagePath ? { imagePath: attachOnce.imagePath } : {}), ...(attachOnce.documentPath ? { documentPath: attachOnce.documentPath } : {}) };
        attachOnce.imagePath = undefined;
        attachOnce.documentPath = undefined;
        return m;
      };

      if (remaining) {
        const maxLen = ({ telegram: 4000 } as Record<string, number>)[msg.channelId] ?? 4000;
        const chunks = chunkText(remaining, maxLen);
        for (let i = 0; i < chunks.length; i++) {
          const chunk = chunks[i];
          if (!chunk) continue;
          // Attach document/image to the LAST text chunk so the caption appears with the file
          const isLast = i === chunks.length - 1;
          const outbound: OutboundMessage = {
            channelId: msg.channelId,
            to: msg.from,
            text: chunk,
            metadata: {
              ...msg.metadata,
              ...(isLast ? consumeAttachments() : {}),
            },
          };
          await channel?.send(outbound);
        }
      } else if (streamedLength === 0) {
        // Nothing was streamed — send full response as before
        const chunkList = result.chunks.filter((c) => c);
        for (let i = 0; i < chunkList.length; i++) {
          const chunk = chunkList[i];
          const isLast = i === chunkList.length - 1;
          const outbound: OutboundMessage = {
            channelId: msg.channelId,
            to: msg.from,
            text: chunk,
            metadata: {
              ...msg.metadata,
              ...(isLast ? consumeAttachments() : {}),
            },
          };
          await channel?.send(outbound);
        }
      }

      // Streaming case: text was fully streamed but file attachments still need delivery.
      // Send the file with a minimal caption since the body text already arrived in stream chunks.
      if (attachOnce.documentPath || attachOnce.imagePath) {
        const caption = attachOnce.documentPath
          ? `📎 ${attachOnce.documentPath.split("/").pop() ?? "file"}`
          : "🖼️";
        const outbound: OutboundMessage = {
          channelId: msg.channelId,
          to: msg.from,
          text: caption,
          metadata: {
            ...msg.metadata,
            ...consumeAttachments(),
          },
        };
        try {
          await channel?.send(outbound);
        } catch (err) {
          console.log(muted(`  ${symbols.bullet} Attachment send failed: ${(err as Error).message}`));
        }
      }

      const costStr = result.costUsd ? `, $${result.costUsd.toFixed(4)}` : "";
      console.log(muted(`  ${symbols.bullet} Reply sent (${result.inputTokens + result.outputTokens} tokens${costStr}${streamedLength > 0 ? ", streamed" : ""})`));
      return result.reply;
    } catch (err) {
      console.log(errorColor(`  ${symbols.cross} Pipeline error: ${(err as Error).message}`));
    }
  };

  // Start channels
  const channelResults: Array<{ id: string; ok: boolean; error?: string }> = [];
  const channelConfigs = config.channels;

  if (channelConfigs.telegram?.enabled) {
    const botToken = channelConfigs.telegram.botToken as string | undefined;
    if (!botToken) {
      channelResults.push({ id: "telegram", ok: false, error: "no bot token" });
    } else {
      const telegram = new TelegramChannel();
      telegramRef = telegram;
      registerChannel(telegram);
      await telegram.start(channelConfigs.telegram as Record<string, unknown>, handleMessage);
      channelResults.push({ id: "telegram", ok: true });
    }
  }

  // Register cron execution callback and start scheduled jobs
  // This must happen after channels are connected so notifications can be delivered.
  if (cronService) {
    cronService.onFire(async (job: CronJob) => {
      // Persistent thread execution — dispatched to the full LLM pipeline
      if (job.handler.startsWith("persistent-thread:") && threadExecutor) {
        const threadId = job.handler.slice("persistent-thread:".length);
        console.log(muted(`  ${symbols.bullet} Cron [${job.name}] executing thread ${threadId}`));
        await threadExecutor(threadId);
        return;
      }

      const meta = job.meta;

      // If the job has structured notification metadata, send directly via channel
      if (meta?.channelId && meta?.to && meta?.message) {
        let delivered = false;

        // Try primary channel delivery
        try {
          await channelSender(meta.channelId, meta.to, meta.message);
          console.log(muted(`  ${symbols.bullet} Cron [${job.name}] sent notification to ${meta.to} via ${meta.channelId}`));
          delivered = true;
        } catch (err) {
          console.log(muted(`  ${symbols.bullet} Cron [${job.name}] primary delivery failed (${meta.channelId}): ${(err as Error).message}`));
        }

        if (delivered) return;
      }

      // For jobs without structured meta, try to parse common patterns from the handler string
      // and dispatch as a notification. The handler field contains the task description from the LLM.
      const parsed = parseCronHandler(job.handler);
      if (parsed) {
        await channelSender(parsed.channelId, parsed.to, parsed.message);
        console.log(muted(`  ${symbols.bullet} Cron [${job.name}] sent notification to ${parsed.to} via ${parsed.channelId}`));
        return;
      }

      // Fallback: broadcast as notification to all connected channels
      const channels = listChannels();
      if (channels.length > 0) {
        const channel = channels[0];
        const text = `[Scheduled] ${job.name}: ${job.handler}`;
        await channel.send({ channelId: channel.id, to: "broadcast", text });
        console.log(muted(`  ${symbols.bullet} Cron [${job.name}] broadcast via ${channel.id}`));
      } else {
        console.log(muted(`  ${symbols.bullet} Cron [${job.name}] fired but no channels available`));
      }
    });

    cronService.startAll();
  }

  // Memory distillation cron
  if (memoryStore && config.memory.distillation?.enabled) {
    const distillConfig = config.memory.distillation;
    const schedule = distillConfig.schedule ?? "0 3 * * *";
    const { Cron } = await import("croner");
    new Cron(schedule, async () => {
      try {
        const result = await distillMemories(memoryStore!, llmProvider, {
          olderThanDays: distillConfig.olderThanDays ?? 30,
          minClusterSize: distillConfig.minClusterSize ?? 3,
          maxBatchSize: distillConfig.maxBatchSize ?? 50,
        });
        console.log(muted(`  ${symbols.bullet} Distillation: ${result.consolidated} consolidated, ${result.deduplicated} deduped, ${result.archived} archived`));
      } catch (err) {
        console.log(errorColor(`  ${symbols.cross} Distillation failed: ${(err as Error).message}`));
      }
    });
  }

  // Autonomy service (Phase 1 — Proactive Intelligence)
  // Replaces inline setInterval with a proper service that includes:
  // - System sensor monitoring (CPU, memory, disk, network)
  // - World model evaluation (mood, goals, activity patterns)
  // - Proactive notifications with cooldown safety
  // - Quiet hours support
  let autonomyService: AutonomyService | undefined;

  if (worldModelStore && config.cognitive?.enabled && config.cognitive.autonomy !== false) {
    const autonomyCfg = (config as unknown as Record<string, unknown>).autonomyService as Record<string, unknown> | undefined;
    autonomyService = new AutonomyService(
      {
        worldModelStore,
        goalStore,
        sessionLister: () => sessionStore.list().map(s => ({ key: s.key, channelId: s.channelId, from: s.from })),
        channelSender,
      },
      {
        evaluationIntervalMs: (autonomyCfg?.evaluationIntervalMs as number) ?? 5 * 60 * 1000,
        sensorIntervalMs: (autonomyCfg?.sensorIntervalMs as number) ?? 60 * 1000,
        networkCheckIntervalMs: (autonomyCfg?.networkCheckIntervalMs as number) ?? 5 * 60 * 1000,
        watchDirs: (autonomyCfg?.watchDirs as string[]) ?? ["./data", "./downloads"],
        maxActionsPerCycle: (autonomyCfg?.maxActionsPerCycle as number) ?? 3,
        quietHours: (autonomyCfg?.quietHours as number[]) ?? [0, 1, 2, 3, 4, 5],
      },
    );
    autonomyService.start();
    console.log(muted(`  ${symbols.bullet} Autonomy service started (sensors + proactive intelligence)`));
  }

  // Load heartbeat plugin (Feature 3) — needs handleMessage + channelSender + status providers
  if (config.heartbeat?.enabled) {
    const statusProviders: Array<() => string> = [
      // Spawn agent task summary
      () => {
        const s = getTaskSummary();
        return s.total > 0 ? `Tasks: ${s.running} running, ${s.completed} completed, ${s.failed} failed (${s.total} total)` : "";
      },
      // Cron job count
      () => {
        if (!cronService) return "";
        const jobs = cronService.list();
        return jobs.length > 0 ? `Cron jobs: ${jobs.length} active` : "";
      },
    ];
    await pluginRegistry.load(createHeartbeatPlugin({
      dispatchFn: handleMessage,
      channelSender,
      statusProviders,
    }));
  }

  // Load spawn agent plugin (Feature 6) — needs handleMessage + channelSender
  await pluginRegistry.load(createSpawnAgentPlugin({
    dispatchFn: handleMessage,
    channelSender,
    maxConcurrent: config.spawn?.maxConcurrent,
    maxDepth: config.spawn?.maxDepth,
    defaultTimeoutSeconds: config.spawn?.defaultTimeoutSeconds,
    storePath: config.spawn?.storePath,
    fallbackChannelId: config.spawn?.fallbackChannelId,
    fallbackTo: config.spawn?.fallbackTo,
  }));

  // Load Claw Code bridge plugin
  if (config.clawCode?.binaryPath) {
    await pluginRegistry.load(createClawCodePlugin({
      binaryPath: config.clawCode.binaryPath,
      defaultModel: config.clawCode.defaultModel,
      workingDir: config.clawCode.workingDir,
      timeoutMs: config.clawCode.timeoutMs,
      permissionMode: config.clawCode.permissionMode,
      userProjectsDir: config.clawCode.userProjectsDir,
    }));
  }

  // Load background process manager plugin
  await pluginRegistry.load(createBackgroundProcessPlugin({ config }));

  // Load download manager plugin
  await pluginRegistry.load(createDownloadManagerPlugin({ config, downloadDir: "./downloads" }));

  // Load Workflow plugin
  if (workflowStore) {
    await pluginRegistry.load(createWorkflowPlugin({
      workflowStore,
      cronService,
      channelSender,
      dispatchFn: handleMessage,
    }));
  }

  // Load RAG Ingest plugin
  if (ragStore) {
    await pluginRegistry.load(createRAGIngestPlugin({ ragStore }));
  }

  // Load Task Graph plugin
  if (taskGraphStore) {
    await pluginRegistry.load(createTaskGraphPlugin({
      taskGraphStore,
      dispatchFn: handleMessage,
      maxConcurrentNodes: config.taskGraphs?.maxConcurrentNodes,
      maxTokenBudget: config.taskGraphs?.maxTokenBudget,
    }));
  }

  // Load Persistent Threads plugin
  if (agentThreadStore) {
    await pluginRegistry.load(createPersistentThreadsPlugin({
      threadStore: agentThreadStore,
      cronService,
      dispatchFn: handleMessage,
      channelSender,
      maxConcurrent: config.threads?.maxConcurrent,
      maxTokensPerExecution: config.threads?.maxTokensPerExecution,
      maxActivePerUser: config.threads?.maxActivePerUser,
      maxRunsCap: config.threads?.maxRunsCap,
      onThreadExecutor: (executor) => { threadExecutor = executor; },
    }));
  }

  // Load Self-Healing plugin
  if (healingStore) {
    await pluginRegistry.load(createSelfHealingPlugin({ healingStore }));
  }

  if (process.platform === "linux") {
    await pluginRegistry.load(createOsBridgePlugin({
      socketPath: process.env.TATYAD_SOCKET ?? "/run/tatyad.sock",
    }));
  }

  // Resolve web-ui static directory
  let staticDir: string | undefined;
  try {
    const webUiDist = new URL("../../../web-ui/static", import.meta.url).pathname;
    if (existsSync(webUiDist)) {
      staticDir = webUiDist;
    }
  } catch {
    // web-ui not built, skip static serving
  }

  // Start gateway
  const gateway = new Gateway({
    port: config.gateway.port,
    host: config.gateway.host,
    staticDir,
    rateLimiting: config.rateLimiting ? {
      requestsPerMinute: config.rateLimiting.requestsPerMinute ?? 30,
      burst: config.rateLimiting.burst ?? 5,
    } : undefined,
  });

  // Register plugin HTTP routes
  for (const route of pluginRegistry.listHttpRoutes()) {
    gateway.registerHttpRoute(route.method, route.path, route.handler);
  }

  // Register plugin gateway methods
  for (const gm of pluginRegistry.listGatewayMethods()) {
    gateway.registerRpc(gm.method, gm.handler);
  }

  gateway.registerRpc("status", async () => ({
    channels: listChannels().map((c) => ({ id: c.id, status: c.status() })),
    sessions: sessionStore.list().length,
    uptime: process.uptime(),
  }));

  // --- API Expansion: RPC methods ---
  gateway.registerRpc("session/list", async () => {
    return sessionStore.list().map((s) => ({
      key: s.key,
      channelId: s.channelId,
      from: s.from,
      fromName: s.fromName,
      tokenCount: s.tokenCount,
      lastActiveAt: s.lastActiveAt,
      createdAt: s.createdAt,
    }));
  });

  gateway.registerRpc("session/get", async (params) => {
    const key = params.key as string;
    if (!key) throw new Error("key is required");
    const session = sessionStore.get(key);
    if (!session) throw new Error("Session not found");
    return session;
  });

  gateway.registerRpc("session/delete", async (params) => {
    const key = params.key as string;
    if (!key) throw new Error("key is required");
    const deleted = sessionStore.delete(key);
    sessionStore.save();
    return { deleted };
  });

  gateway.registerRpc("transcript/get", async (params) => {
    const key = params.key as string;
    const limit = (params.limit as number) ?? 100;
    if (!key) throw new Error("key is required");
    return transcriptStore.read(key, limit);
  });

  if (memoryStore) {
    gateway.registerRpc("memory/search", async (params) => {
      const query = params.query as string;
      const limit = (params.limit as number) ?? 5;
      if (!query) throw new Error("query is required");
      return memoryStore!.search(query, limit);
    });

    gateway.registerRpc("memory/stats", async () => ({
      enabled: true,
    }));
  }

  if (metricsStore) {
    gateway.registerRpc("metrics/recent", async (params) => {
      const sessionKey = params.sessionKey as string | undefined;
      const limit = (params.limit as number) ?? 20;
      return metricsStore!.getRecent(sessionKey, limit);
    });

    gateway.registerRpc("metrics/averages", async (params) => {
      const sessionKey = params.sessionKey as string | undefined;
      const windowSeconds = (params.windowSeconds as number) ?? 3600;
      return metricsStore!.getAverages(sessionKey, windowSeconds);
    });
  }

  if (worldModelStore) {
    gateway.registerRpc("world-model/get", async (params) => {
      const sessionKey = params.sessionKey as string;
      if (!sessionKey) throw new Error("sessionKey is required");
      return worldModelStore!.get(sessionKey) ?? null;
    });

    gateway.registerRpc("world-model/active", async (params) => {
      const sinceSeconds = (params.sinceSeconds as number) ?? 3600;
      return worldModelStore!.getActive(sinceSeconds);
    });

    gateway.registerRpc("world-model/all", async () => {
      return worldModelStore!.getAll();
    });
  }

  gateway.registerRpc("autonomy/status", async () => {
    if (autonomyService) {
      const status = autonomyService.status();
      return {
        enabled: true,
        worldModelEnabled: !!(worldModelStore && config.cognitive?.enabled && config.cognitive.worldModel !== false),
        running: status.running,
        cycleCount: status.cycleCount,
        totalActionsSent: status.totalActionsSent,
        latestAlerts: status.latestAlerts,
        latestSystemSnapshot: status.latestSystemSnapshot,
        snapshotHistorySize: status.snapshotHistorySize,
      };
    }
    return {
      enabled: false,
      worldModelEnabled: !!(worldModelStore && config.cognitive?.enabled && config.cognitive.worldModel !== false),
    };
  });

  gateway.registerRpc("channel/list", async () => {
    return listChannels().map((c) => ({ id: c.id, status: c.status() }));
  });

  gateway.registerRpc("channel/status", async (params) => {
    const id = params.id as string;
    if (!id) throw new Error("id is required");
    const channel = listChannels().find((c) => c.id === id);
    if (!channel) throw new Error("Channel not found");
    return { id: channel.id, status: channel.status() };
  });

  gateway.registerRpc("plugin/list", async () => {
    return pluginRegistry.listPlugins().map((p) => ({ id: p.id, name: p.name }));
  });

  gateway.registerRpc("stats", async () => ({
    sessions: sessionStore.list().length,
    channels: listChannels().map((c) => ({ id: c.id, status: c.status() })),
    uptime: process.uptime(),
    plugins: pluginRegistry.listPlugins().length,
    tools: pluginRegistry.listTools().length,
    usage: await getUsageSnapshots(),
  }));

  // --- API Expansion: HTTP endpoints ---
  gateway.registerHttpRoute("GET", "/api/sessions", async (_req, _res) => {
    const res = _res as import("node:http").ServerResponse;
    const sessions = sessionStore.list();
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(sessions));
  });

  gateway.registerHttpRoute("GET", "/api/sessions/", async (req, _res) => {
    const httpReq = req as import("node:http").IncomingMessage;
    const res = _res as import("node:http").ServerResponse;
    const url = httpReq.url ?? "";
    const parts = url.split("/");
    // /api/sessions/:id/transcript
    if (parts.length >= 5 && parts[4] === "transcript") {
      const sessionKey = decodeURIComponent(parts[3]);
      const transcript = transcriptStore.read(sessionKey);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(transcript));
      return;
    }
    // /api/sessions/:id
    if (parts.length >= 4) {
      const sessionKey = decodeURIComponent(parts[3]);
      const session = sessionStore.get(sessionKey);
      if (!session) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Session not found" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(session));
      return;
    }
    res.writeHead(400);
    res.end("Bad request");
  });

  gateway.registerHttpRoute("GET", "/api/stats", async (_req, _res) => {
    const res = _res as import("node:http").ServerResponse;
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({
      sessions: sessionStore.list().length,
      channels: listChannels().map((c) => ({ id: c.id, status: c.status() })),
      uptime: process.uptime(),
      plugins: pluginRegistry.listPlugins().length,
      usage: await getUsageSnapshots(),
    }));
  });

  // Admin routes for managing security/pairing from CLI
  if (securityGate) {
    const tokenPath = resolve(process.cwd(), "data", "admin.token");
    let adminToken: string;
    if (existsSync(tokenPath)) {
      adminToken = readFileSync(tokenPath, "utf-8").trim();
    } else {
      adminToken = randomBytes(32).toString("hex");
      mkdirSync(dirname(tokenPath), { recursive: true });
      writeFileSync(tokenPath, adminToken, { mode: 0o600 });
      try { chmodSync(tokenPath, 0o600); } catch { /* best effort */ }
    }
    const tokenBuf = Buffer.from(adminToken);

    const checkAuth = (req: IncomingMessage, res: ServerResponse): boolean => {
      const header = req.headers["authorization"];
      const provided = typeof header === "string" && header.startsWith("Bearer ")
        ? header.slice(7)
        : "";
      const providedBuf = Buffer.from(provided);
      const ok = providedBuf.length === tokenBuf.length && timingSafeEqual(providedBuf, tokenBuf);
      if (!ok) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "unauthorized" }));
        return false;
      }
      return true;
    };

    const readJsonBody = async (req: IncomingMessage, maxBytes = 1024): Promise<unknown> => {
      const chunks: Buffer[] = [];
      let total = 0;
      for await (const chunk of req) {
        const buf = chunk as Buffer;
        total += buf.length;
        if (total > maxBytes) throw new Error("body too large");
        chunks.push(buf);
      }
      const text = Buffer.concat(chunks).toString("utf-8");
      return text ? JSON.parse(text) : {};
    };

    gateway.registerHttpRoute("GET", "/admin/security/paired", async (req, res) => {
      const httpReq = req as IncomingMessage;
      const httpRes = res as ServerResponse;
      if (!checkAuth(httpReq, httpRes)) return;
      httpRes.writeHead(200, { "Content-Type": "application/json" });
      httpRes.end(JSON.stringify({ paired: securityGate!.listPaired() }));
    });

    gateway.registerHttpRoute("POST", "/admin/security/pair", async (req, res) => {
      const httpReq = req as IncomingMessage;
      const httpRes = res as ServerResponse;
      if (!checkAuth(httpReq, httpRes)) return;
      try {
        const body = await readJsonBody(httpReq) as { channelId?: string; from?: string };
        if (!body.channelId || !body.from) {
          httpRes.writeHead(400, { "Content-Type": "application/json" });
          httpRes.end(JSON.stringify({ error: "channelId and from required" }));
          return;
        }
        securityGate!.pair(body.channelId, body.from);
        httpRes.writeHead(200, { "Content-Type": "application/json" });
        httpRes.end(JSON.stringify({ ok: true }));
      } catch (err) {
        httpRes.writeHead(400, { "Content-Type": "application/json" });
        httpRes.end(JSON.stringify({ error: (err as Error).message }));
      }
    });

    gateway.registerHttpRoute("POST", "/admin/security/unpair", async (req, res) => {
      const httpReq = req as IncomingMessage;
      const httpRes = res as ServerResponse;
      if (!checkAuth(httpReq, httpRes)) return;
      try {
        const body = await readJsonBody(httpReq) as { channelId?: string; from?: string };
        if (!body.channelId || !body.from) {
          httpRes.writeHead(400, { "Content-Type": "application/json" });
          httpRes.end(JSON.stringify({ error: "channelId and from required" }));
          return;
        }
        const removed = securityGate!.unpair(body.channelId, body.from);
        httpRes.writeHead(200, { "Content-Type": "application/json" });
        httpRes.end(JSON.stringify({ ok: true, removed }));
      } catch (err) {
        httpRes.writeHead(400, { "Content-Type": "application/json" });
        httpRes.end(JSON.stringify({ error: (err as Error).message }));
      }
    });
  }

  const gatewayUrl = `http://${config.gateway.host}:${config.gateway.port}`;
  try {
    await gateway.start();
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "EADDRINUSE") {
      console.log(errorColor(`  ${symbols.cross} Port ${config.gateway.port} is already in use`));
      console.log(muted(`    Stop the other process or change gateway.port in your config`));
    } else {
      console.log(errorColor(`  ${symbols.cross} Gateway failed to start: ${(err as Error).message}`));
    }
    process.exit(1);
  }
  // Start plugin services
  await pluginRegistry.startServices();

  // --- Startup summary ---
  const pad = (s: string, n: number) => s.padEnd(n);

  console.log(success(`  ${symbols.check} ${pad("LLM", 10)} ${config.llm.defaultProvider} (${config.llm.defaultModel})`));

  if (memoryStore) {
    console.log(success(`  ${symbols.check} ${pad("Memory", 10)} sqlite + ${embeddingProviderId ?? "none"} embeddings`));
  } else {
    console.log(muted(`  ${symbols.bullet} ${pad("Memory", 10)} disabled`));
  }

  console.log(success(`  ${symbols.check} ${pad("Plugins", 10)} ${plugins.length} plugins, ${tools.length} tools`));

  const okChannels = channelResults.filter(c => c.ok);
  const failedChannels = channelResults.filter(c => !c.ok);
  if (okChannels.length > 0) {
    const names = okChannels.map(c => c.id).join(", ");
    console.log(success(`  ${symbols.check} ${pad("Channels", 10)} ${okChannels.length}/${channelResults.length} connected (${names})`));
  }
  for (const ch of failedChannels) {
    console.log(errorColor(`  ${symbols.cross} ${pad("Channel", 10)} ${ch.id} — ${ch.error}`));
  }

  console.log(success(`  ${symbols.check} ${pad("Gateway", 10)} ${gatewayUrl}`));

  if (cronService) {
    const jobCount = cronService.list().length;
    console.log(success(`  ${symbols.check} ${pad("Cron", 10)} ${jobCount} jobs`));
  }

  if (worldModelStore || autonomyService) {
    const parts: string[] = [];
    if (worldModelStore) parts.push("world model");
    if (autonomyService) parts.push("proactive intelligence (sensors + autonomy)");
    console.log(success(`  ${symbols.check} ${pad("Phase 1", 10)} ${parts.join(" + ")}`));
  }

  // --- Voice (Gemini Live) ---
  if (config.voice?.geminiLive?.enabled) {
    const geminiApiKey = config.voice.geminiLive.apiKey
      ?? config.llm?.providers?.gemini?.apiKey;
    if (geminiApiKey) {
      // Load IDENTITY.md for voice model (same path as pipeline uses)
      const identityPath = config.identity.identityPath ?? "./IDENTITY.md";
      const resolvedIdentityPath = resolve(identityPath);
      let identityContent = "";
      if (existsSync(resolvedIdentityPath)) {
        try { identityContent = readFileSync(resolvedIdentityPath, "utf-8").trim(); } catch { /* skip */ }
      }

      const voiceTelegramChatId = config.voice.telegramChatId;
      registerVoiceHandlers({
        gateway,
        geminiApiKey,
        geminiModel: config.voice.geminiLive.model,
        geminiVoice: config.voice.geminiLive.voice,
        systemPrompt: config.identity?.systemPrompt,
        identityContent,
        userProfileDir: config.users?.dir ?? "./data/users",
        dailyNotesDir: config.dailyNotes?.dir ?? "./data/memory/notes",
        telegramChatId: voiceTelegramChatId,
        processMessage: async (msg) => {
          const result = await cognitiveDispatch(msg, services);
          // Forward voice reply to Telegram as text if configured
          if (voiceTelegramChatId) {
            const telegramChannel = getChannel("telegram");
            if (telegramChannel) {
              telegramChannel.send({
                channelId: "telegram",
                to: voiceTelegramChatId,
                text: result.reply,
              }).catch((err) => {
                console.error("[voice] Failed to forward reply to Telegram:", (err as Error).message);
              });
            }
          }
          return result.reply;
        },
      });
      console.log(success(`  ${symbols.check} ${pad("Voice", 10)} Gemini Live hybrid (${config.voice.geminiLive.model})`));
    } else {
      console.log(muted(`  ${symbols.bullet} ${pad("Voice", 10)} Gemini Live enabled but no API key found`));
    }
  } else if (config.voice?.enabled) {
    // Pipeline voice mode: Sarvam STT → Pipeline LLM → Sarvam TTS
    const sttApiKey = config.voice.stt?.apiKey;
    const ttsApiKey = config.voice.tts?.apiKey;
    if (sttApiKey && ttsApiKey) {
      const sttProvider = new SarvamSTTProvider({
        apiKey: sttApiKey,
        language: (config.voice.stt?.language as "hi-IN" | "en-IN" | "bn-IN" | "kn-IN" | "ml-IN" | "mr-IN" | "od-IN" | "pa-IN" | "ta-IN" | "te-IN" | "gu-IN" | "unknown") ?? "hi-IN",
      });
      const ttsProvider = new SarvamTTSProvider({
        apiKey: ttsApiKey,
        voice: config.voice.tts?.voice as "shubh" | undefined,
        language: (config.voice.tts?.language as "hi-IN" | "en-IN" | "bn-IN" | "kn-IN" | "ml-IN" | "mr-IN" | "od-IN" | "pa-IN" | "ta-IN" | "te-IN" | "gu-IN") ?? undefined,
        temperature: config.voice.tts?.temperature,
        pace: config.voice.tts?.pace,
      });
      const pipelineTelegramChatId = config.voice?.telegramChatId;
      registerPipelineVoiceHandlers({
        gateway,
        ttsProvider,
        sttProvider,
        ttsFormat: "pcm",
        ttsSampleRate: 24000, // Sarvam default output sample rate
        telegramChatId: pipelineTelegramChatId,
        processMessage: async (msg) => {
          const result = await cognitiveDispatch(msg, services);
          // Forward voice reply to Telegram as text if configured
          if (pipelineTelegramChatId) {
            const telegramChannel = getChannel("telegram");
            if (telegramChannel) {
              telegramChannel.send({
                channelId: "telegram",
                to: pipelineTelegramChatId,
                text: result.reply,
              }).catch((err) => {
                console.error("[voice] Failed to forward reply to Telegram:", (err as Error).message);
              });
            }
          }
          return result.reply;
        },
      });
      console.log(success(`  ${symbols.check} ${pad("Voice", 10)} Pipeline (Sarvam STT + LLM + Sarvam TTS)`));
    } else {
      console.log(muted(`  ${symbols.bullet} ${pad("Voice", 10)} enabled but missing STT/TTS API keys`));
    }
  }

  console.log("");
  console.log(heading("  Tatya is ready."));
  console.log("");

  // Graceful shutdown
  const shutdown = async (signal: string) => {
    console.log(muted(`\n  Shutting down... (${signal})`));
    if (autonomyService) autonomyService.stop();
    cleanupFileWatchers();
    await pluginRegistry.stopServices();
    cronService?.stopAll();
    await pluginRegistry.unloadAll();
    for (const ch of listChannels()) await ch.stop();
    await gateway.stop();
    memoryStore?.close();
    sessionStore.save();
    console.log(muted("  Goodbye."));
    process.exit(0);
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}
