import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { config as loadDotenv } from "dotenv";
import type { TatyaConfig } from "./types.js";

const AgentConfigSchema = z.object({
  identity: z.object({
    name: z.string(),
    systemPrompt: z.string(),
  }),
  model: z.string().optional(),
  provider: z.string().optional(),
  skills: z.array(z.string()).optional(),
});

const RoutingRuleSchema = z.object({
  default: z.string(),
  peers: z.record(z.string()).optional(),
});

const PairingConfigSchema = z.object({
  enabled: z.boolean().default(true),
  codeLength: z.number().default(6),
  codeExpiry: z.number().default(300),
});

const SecurityConfigSchema = z.object({
  pairing: PairingConfigSchema.optional(),
  allowlist: z.record(z.array(z.string())).optional(),
  autoTrust: z.boolean().default(false),
});

const VoiceConfigSchema = z.object({
  enabled: z.boolean().default(false),
  ttsProvider: z.string().default("edge-tts"),
  sttProvider: z.string().optional(),
  mode: z.enum(["wake_word", "push_to_talk", "always_on"]).default("push_to_talk"),
  wakeWord: z.string().default("hey tatya"),
  tts: z.object({
    voice: z.string().optional(),
    speed: z.number().optional(),
    apiKey: z.string().optional(),
    instructions: z.string().optional(),
    language: z.string().optional(),
    temperature: z.number().optional(),
    pace: z.number().optional(),
  }).optional(),
  stt: z.object({
    model: z.string().optional(),
    apiKey: z.string().optional(),
    language: z.string().optional(),
  }).optional(),
  geminiLive: z.object({
    enabled: z.boolean().default(false),
    apiKey: z.string().optional(),
    model: z.string().default("gemini-2.5-flash-native-audio-preview-12-2025"),
    voice: z.string().default("Orus"),
  }).optional(),
  telegramChatId: z.string().optional(),
});

const RateLimitConfigSchema = z.object({
  requestsPerMinute: z.number().default(30),
  burst: z.number().default(5),
  maxConcurrentLLM: z.number().default(5),
  dailyTokenBudgetPerUser: z.number().default(500000), // 500k tokens/day per user (0 = unlimited)
  interactiveLLMSlots: z.number().default(3),
  backgroundLLMSlots: z.number().default(2),
});

const AuthConfigSchema = z.object({
  storePath: z.string().default("./data/auth.json"),
  order: z.record(z.array(z.string())).optional(),
});

const AuditConfigSchema = z.object({
  enabled: z.boolean().default(true),  // Enabled by default for multi-user security
  logPath: z.string().default("./data/audit.jsonl"),
  maxFileSize: z.number().default(10 * 1024 * 1024), // 10MB
});

const CognitiveConfigSchema = z.object({
  enabled: z.boolean().default(false),
  perception: z.boolean().default(false),
  episodicMemory: z.boolean().default(false),
  goals: z.boolean().default(false),
  planning: z.boolean().default(false),
  learning: z.boolean().default(false),
  knowledgeGraph: z.boolean().default(false),
  metacognition: z.boolean().default(false),
  socialIntelligence: z.boolean().default(false),
  autonomy: z.boolean().default(false),
  worldModel: z.boolean().default(false),
});

const ConfigSchema = z.object({
  identity: z.object({
    name: z.string().default("Tatya"),
    systemPrompt: z.string().default("You are Tatya, a helpful personal AI assistant."),
    identityPath: z.string().default("./IDENTITY.md"),
    dialectPath: z.string().default("./DIALECT.md"),
  }),
  llm: z.object({
    defaultProvider: z.string().default("gemini"),
    defaultModel: z.string().default("gemini-2.5-flash"),
    providers: z.record(
      z.object({
        apiKey: z.string().optional(),
        apiKeys: z.array(z.string()).optional(),
        models: z.array(z.string()).default([]),
      }).passthrough()
    ),
    failoverChain: z.array(z.string()).optional(),
  }),
  channels: z.record(
    z.object({ enabled: z.boolean().default(false) }).passthrough()
  ).default({}),
  gateway: z.object({
    port: z.number().default(3778),
    host: z.string().default("127.0.0.1"),
  }),
  session: z.object({
    storePath: z.string().default("./data/sessions.json"),
    transcriptDir: z.string().default("./data/transcripts"),
  }),
  memory: z.object({
    enabled: z.boolean().default(true),
    dbPath: z.string().default("./data/memory.db"),
    embeddingProvider: z.string().default("auto"),
    embeddingModel: z.string().optional(),
    localModelPath: z.string().optional(),
    autoSave: z.boolean().default(true),
    importanceThreshold: z.number().default(0.3),
    distillation: z.object({
      enabled: z.boolean().default(false),
      schedule: z.string().default("0 3 * * *"),
      olderThanDays: z.number().default(30),
      minClusterSize: z.number().default(3),
      maxBatchSize: z.number().default(50),
    }).optional(),
  }),
  cron: z.object({
    enabled: z.boolean().default(true),
    storePath: z.string().default("./data/cron.json"),
  }),
  auth: AuthConfigSchema.optional(),
  voice: VoiceConfigSchema.optional(),
  agents: z.record(AgentConfigSchema).optional(),
  routing: z.record(RoutingRuleSchema).optional(),
  security: SecurityConfigSchema.optional(),
  rateLimiting: RateLimitConfigSchema.optional(),
  audit: AuditConfigSchema.optional(),
  tools: z.object({
    allowedPaths: z.array(z.string()).default(["./data", "./skills"]),  // Restricted by default for multi-user safety
    blockedPaths: z.array(z.string()).default([
      "/proc", "/sys",          // kernel virtual filesystems
      "/etc", "/var", "/usr",   // system directories
      "/root", "/home",         // other users' home dirs
    ]),
    blockedCommands: z.array(z.string()).default([
      "rm -rf /", "mkfs", "dd if=",  // destructive system commands
      "shutdown", "reboot", "init",    // system control
      "passwd", "useradd", "userdel",  // user management
    ]),
    enableSystemTools: z.boolean().default(true),
    skillsDir: z.string().default("./skills"),
  }).optional(),
  documents: z.object({
    dir: z.string().default("./documents"),
  }).optional(),
  users: z.object({
    dir: z.string().default("./data/users"),
  }).optional(),
  dailyNotes: z.object({
    dir: z.string().default("./data/memory/notes"),
  }).optional(),
  heartbeat: z.object({
    enabled: z.boolean().default(false),
    intervalMinutes: z.number().default(30),
    filePath: z.string().default("./HEARTBEAT.md"),
    channelId: z.string().optional(),
    to: z.string().optional(),
    mode: z.enum(["always", "check_then_dispatch"]).default("always"),
  }).optional(),
  spawn: z.object({
    maxConcurrent: z.number().default(3),
    maxDepth: z.number().default(3),
    defaultTimeoutSeconds: z.number().default(120),
    storePath: z.string().default("./data/spawn-tasks.json"),
    fallbackChannelId: z.string().optional(),
    fallbackTo: z.string().optional(),
  }).optional(),
  cognitive: CognitiveConfigSchema.optional(),
  media: z.object({
    enabled: z.boolean().default(true),
    downloadDir: z.string().default("./data/media"),
    maxFileSizeMB: z.number().default(20),
  }).optional(),
  workflows: z.object({
    enabled: z.boolean().default(false),
    maxWorkflows: z.number().default(50),
    yamlDir: z.string().default("./workflows"),
  }).optional(),
  rag: z.object({
    enabled: z.boolean().default(false),
    chunkSize: z.number().default(1600),
    chunkOverlap: z.number().default(320),
  }).optional(),
  taskGraphs: z.object({
    enabled: z.boolean().default(false),
    maxConcurrentNodes: z.number().default(3),
    maxTokenBudget: z.number().default(100000),
  }).optional(),
  threads: z.object({
    enabled: z.boolean().default(false),
    maxConcurrent: z.number().default(5),
    maxTokensPerExecution: z.number().default(50000),
    maxActivePerUser: z.number().default(5),
    maxRunsCap: z.number().default(200),
  }).optional(),
  selfHealing: z.object({
    enabled: z.boolean().default(false),
    maxFixAttempts: z.number().default(3),
  }).optional(),
  kolhapuri: z.object({
    enabled: z.boolean().default(false),
    normalizer: z.object({
      enabled: z.boolean().default(true),
      preserveOriginal: z.boolean().default(true),
    }).optional(),
    sentiment: z.object({
      enabled: z.boolean().default(true),
    }).optional(),
    toxicity: z.object({
      enabled: z.boolean().default(true),
      peerAdjustmentFactor: z.number().default(0.4),
      deescalationThreshold: z.number().default(0.7),
    }).optional(),
    responseControl: z.object({
      enabled: z.boolean().default(true),
      allowDialectMirroring: z.boolean().default(true),
      allowHumor: z.boolean().default(true),
    }).optional(),
    debugLogging: z.boolean().default(false),
  }).optional(),
  promiseGuard: z.object({
    enabled: z.boolean().default(true),
    mode: z.enum(["strip", "retry", "log"]).default("strip"),
  }).optional(),
  clawCode: z.object({
    binaryPath: z.string(),
    defaultModel: z.string().default("opus"),
    workingDir: z.string().optional(),
    timeoutMs: z.number().default(300000),
    permissionMode: z.enum(["read-only", "workspace-write", "danger-full-access"]).default("danger-full-access"),
    userProjectsDir: z.string().optional(),
  }).optional(),
});

function substituteEnv(text: string): string {
  return text.replace(/\$\{(\w+)\}/g, (_, key) => process.env[key] ?? "");
}

export function loadConfig(configPath?: string): TatyaConfig {
  const filePath = configPath ?? process.env.TATYA_CONFIG ?? resolve(process.cwd(), "tatya.config.yaml");

  if (!existsSync(filePath)) {
    throw new Error(
      `Config file not found: ${filePath}\n` +
      `  Run this command from a directory containing tatya.config.yaml,\n` +
      `  or pass --config <path> to specify the config file location.`
    );
  }

  // Load .env from the same directory as the config file
  const configDir = dirname(filePath);
  const envPath = resolve(configDir, ".env");
  if (existsSync(envPath)) {
    loadDotenv({ path: envPath });
  }

  const raw = readFileSync(filePath, "utf-8");
  const substituted = substituteEnv(raw);
  const parsed = parseYaml(substituted);
  return ConfigSchema.parse(parsed);
}
