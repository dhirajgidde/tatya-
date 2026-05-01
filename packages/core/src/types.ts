export type ChannelId = string;
export type SessionKey = string;

// --- Media / Attachment types ---

export interface Attachment {
  type: "image" | "audio" | "document" | "video";
  filePath?: string;
  mimeType: string;
  fileName?: string;
  base64?: string;  // populated after download/encoding
}

export interface InboundMessage {
  id: string;
  channelId: ChannelId;
  from: string;
  fromName?: string;
  text: string;
  timestamp: number;
  replyTo?: string;
  metadata?: Record<string, unknown>;
  attachments?: Attachment[];
}

export interface OutboundMessage {
  channelId: ChannelId;
  to: string;
  text: string;
  replyTo?: string;
  metadata?: Record<string, unknown>;
}

export type ChannelStatus = "disconnected" | "connecting" | "connected" | "error";

export interface Channel {
  id: ChannelId;
  start(config: Record<string, unknown>, onMessage: (msg: InboundMessage) => void): Promise<void>;
  send(msg: OutboundMessage): Promise<void>;
  sendTyping?(to: string): Promise<void>;
  status(): ChannelStatus;
  stop(): Promise<void>;
}

export interface ModelRef {
  id: string;
  name?: string;
}

// --- Tool Calling types ---

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: "object";
    properties?: Record<string, unknown>;
    required?: string[];
  };
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface ToolResult {
  toolCallId: string;
  content: string;
  isError?: boolean;
}

// --- LLM types ---

export interface LLMMessage {
  role: "user" | "assistant" | "system" | "tool_use" | "tool_result";
  content: string;
  toolCalls?: ToolCall[];
  toolResult?: ToolResult;
  /** Images for vision-capable LLMs (base64 encoded). */
  images?: Array<{ base64: string; mediaType: string }>;
}

export interface LLMResponse {
  content: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  stopReason?: string;
  toolCalls?: ToolCall[];
  /** Internal reasoning/thinking from the model, separated from user-facing content.
   *  Never shown to users — logged separately for debugging. */
  reasoning?: string;
}

export interface LLMProvider {
  id: string;
  models: ModelRef[];
  chat(params: {
    model: string;
    messages: LLMMessage[];
    systemPrompt?: string;
    maxTokens?: number;
    onPartial?: (text: string) => void;
    tools?: ToolDefinition[];
  }): Promise<LLMResponse>;
}

export interface SessionEntry {
  key: SessionKey;
  channelId: ChannelId;
  from: string;
  fromName?: string;
  createdAt: number;
  lastActiveAt: number;
  tokenCount: number;
  metadata?: Record<string, unknown>;
}

export interface TranscriptMessage {
  role: "user" | "assistant";
  content: string;
  timestamp: number;
  tokens?: number;
}

// --- Plugin SDK types ---

export type PluginHook =
  | "message_received"
  | "before_llm"
  | "after_llm"
  | "before_send"
  | "session_created"
  | "session_deleted";

export interface ToolSchema {
  type: "object";
  properties?: Record<string, { type: string; description?: string; enum?: string[] }>;
  required?: string[];
}

export interface PluginContext {
  config: TatyaConfig;
  logger: import("pino").Logger;
  registerTool(
    name: string,
    description: string,
    schemaOrHandler: ToolSchema | ((args: Record<string, unknown>) => Promise<string>),
    handler?: (args: Record<string, unknown>) => Promise<string>,
  ): void;
  registerHook(hook: PluginHook, handler: (data: unknown) => Promise<unknown>): void;
  registerCommand(name: string, description: string, handler: (args: string[]) => Promise<string>): void;
  registerGatewayMethod(method: string, handler: (params: Record<string, unknown>, clientId: string) => Promise<unknown>): void;
  registerService(name: string, start: () => Promise<void>, stop: () => Promise<void>): void;
  registerHttpRoute(method: string, path: string, handler: (req: unknown, res: unknown) => Promise<void>): void;
}

export interface PluginDefinition {
  id: string;
  name: string;
  activate(ctx: PluginContext): Promise<void>;
  deactivate?(): Promise<void>;
}

// --- Agent / Routing types ---

export interface AgentConfig {
  identity: { name: string; systemPrompt: string };
  model?: string;
  provider?: string;
  skills?: string[];
}

export interface RoutingRule {
  default: string;
  peers?: Record<string, string>;
}

// --- Security types ---

export interface PairingConfig {
  enabled: boolean;
  codeLength?: number;
  codeExpiry?: number;
}

export interface SecurityConfig {
  pairing?: PairingConfig;
  allowlist?: Record<string, string[]>;
  autoTrust?: boolean;
}

// --- Voice types ---

export interface VoiceConfig {
  enabled: boolean;
  ttsProvider: string;
  sttProvider?: string;
  mode?: "wake_word" | "push_to_talk" | "always_on";
  wakeWord?: string;
  tts?: {
    voice?: string;
    speed?: number;
    apiKey?: string;
    instructions?: string;
    language?: string;
    temperature?: number;
    pace?: number;
  };
  stt?: {
    model?: string;
    apiKey?: string;
    language?: string;
  };
  geminiLive?: {
    enabled: boolean;
    apiKey?: string;
    model?: string;
    voice?: string;
  };
  telegramChatId?: string;
}

// --- EventBus types ---

export interface EventMap {
  "message:received": { channelId: string; from: string; text: string };
  "message:sent": { channelId: string; to: string; text: string };
  "llm:start": { model: string; messageCount: number };
  "llm:complete": { model: string; inputTokens: number; outputTokens: number };
  "llm:error": { model: string; error: string };
  "tool:call": { name: string; arguments: Record<string, unknown> };
  "tool:result": { name: string; content: string; isError: boolean };
  "session:created": { sessionKey: string; channelId: string; from: string };
  "session:expired": { sessionKey: string };
  "channel:connected": { channelId: string };
  "channel:error": { channelId: string; error: string };
}

export interface EventBus {
  emit<K extends keyof EventMap>(event: K, data: EventMap[K]): void;
  on<K extends keyof EventMap>(event: K, handler: (data: EventMap[K]) => void): void;
  off<K extends keyof EventMap>(event: K, handler: (data: EventMap[K]) => void): void;
}

// --- Rate Limiting config ---

export interface RateLimitConfig {
  requestsPerMinute?: number;
  burst?: number;
  maxConcurrentLLM?: number;
  dailyTokenBudgetPerUser?: number;
  interactiveLLMSlots?: number;
  backgroundLLMSlots?: number;
}

export interface AuthConfig {
  storePath?: string;
  order?: Record<string, string[]>;
}

// --- Audit config ---

export interface AuditConfig {
  enabled?: boolean;
  logPath?: string;
  maxFileSize?: number;
}

// --- Cognitive Architecture config ---

export interface CognitiveConfig {
  enabled: boolean;
  perception: boolean;
  episodicMemory: boolean;
  goals: boolean;
  planning: boolean;
  learning: boolean;
  knowledgeGraph: boolean;
  metacognition: boolean;
  socialIntelligence: boolean;
  autonomy: boolean;
  worldModel: boolean;
}

// --- Main Config ---

export interface TatyaConfig {
  identity: { name: string; systemPrompt: string; identityPath?: string; dialectPath?: string };
  llm: {
    defaultProvider: string;
    defaultModel: string;
    providers: Record<string, { apiKey?: string; apiKeys?: string[]; models: string[]; [key: string]: unknown }>;
    failoverChain?: string[];
  };
  channels: Record<string, { enabled: boolean; [key: string]: unknown }>;
  gateway: { port: number; host: string };
  session: { storePath: string; transcriptDir: string };
  memory: {
    enabled: boolean;
    dbPath: string;
    embeddingProvider: string;
    embeddingModel?: string;
    localModelPath?: string;
    autoSave?: boolean;
    importanceThreshold?: number;
    distillation?: {
      enabled: boolean;
      schedule?: string;
      olderThanDays?: number;
      minClusterSize?: number;
      maxBatchSize?: number;
    };
  };
  cron: { enabled: boolean; storePath: string };
  auth?: AuthConfig;
  voice?: VoiceConfig;
  agents?: Record<string, AgentConfig>;
  routing?: Record<string, RoutingRule>;
  security?: SecurityConfig;
  rateLimiting?: RateLimitConfig;
  audit?: AuditConfig;
  tools?: {
    allowedPaths?: string[];
    blockedPaths?: string[];
    blockedCommands?: string[];
    enableSystemTools?: boolean;
    skillsDir?: string;
  };
  documents?: { dir?: string };
  users?: { dir?: string };
  dailyNotes?: { dir?: string };
  heartbeat?: {
    enabled: boolean;
    intervalMinutes?: number;
    filePath?: string;
    channelId?: string;
    to?: string;
    mode?: "always" | "check_then_dispatch";
  };
  spawn?: {
    maxConcurrent?: number;
    maxDepth?: number;
    defaultTimeoutSeconds?: number;
    storePath?: string;
    fallbackChannelId?: string;
    fallbackTo?: string;
  };
  cognitive?: CognitiveConfig;
  media?: {
    enabled: boolean;
    downloadDir: string;
    maxFileSizeMB: number;
  };
  workflows?: {
    enabled: boolean;
    maxWorkflows: number;
    yamlDir?: string;
  };
  rag?: {
    enabled: boolean;
    chunkSize: number;
    chunkOverlap: number;
  };
  taskGraphs?: {
    enabled: boolean;
    maxConcurrentNodes: number;
    maxTokenBudget: number;
  };
  threads?: {
    enabled: boolean;
    maxConcurrent: number;
    maxTokensPerExecution?: number;
    maxActivePerUser?: number;
    maxRunsCap?: number;
  };
  selfHealing?: {
    enabled: boolean;
    maxFixAttempts: number;
  };
  kolhapuri?: {
    enabled: boolean;
    normalizer?: {
      enabled?: boolean;
      preserveOriginal?: boolean;
    };
    sentiment?: {
      enabled?: boolean;
    };
    toxicity?: {
      enabled?: boolean;
      peerAdjustmentFactor?: number;
      deescalationThreshold?: number;
    };
    responseControl?: {
      enabled?: boolean;
      allowDialectMirroring?: boolean;
      allowHumor?: boolean;
    };
    debugLogging?: boolean;
  };
  promiseGuard?: {
    enabled?: boolean;
    mode?: "strip" | "retry" | "log";
  };
  clawCode?: {
    binaryPath: string;
    defaultModel?: string;
    workingDir?: string;
    timeoutMs?: number;
    permissionMode?: "read-only" | "workspace-write" | "danger-full-access";
    userProjectsDir?: string;
  };
}
