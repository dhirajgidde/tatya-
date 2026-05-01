# Architecture

## Package Dependency Flow

```
@tatya/core (types, config, event bus)
    |
    +-- @tatya/llm (5 providers: Gemini, Groq, Ollama, OpenAI, Sarvam)
    +-- @tatya/sessions (JSON sessions + JSONL transcripts)
    +-- @tatya/memory (SQLite + vector/FTS5 hybrid search)
    +-- @tatya/cron (croner-based scheduling)
    |
    +-- @tatya/pipeline (dispatch loop — the heart)
    +-- @tatya/channels (Telegram adapter via Grammy)
    +-- @tatya/gateway (HTTP + WebSocket, JSON-RPC 2.0, port 3777)
    +-- @tatya/plugins (55+ built-in plugins)
    |
    +-- @tatya/browser (Playwright tools)
    +-- @tatya/android (ADB tools)
    +-- @tatya/voice (TTS/STT)
    +-- @tatya/code (Dagadu coding agent)
    +-- @tatya/cli (Commander.js entry point)
```

## Pipeline Dispatch

The core message processing loop (`packages/pipeline/src/dispatch.ts`):

1. **Security gate** — allowlist, pairing codes, auto-trust
2. **Agent routing** — channel → peer → default → first agent
3. **Session** — load/create + transcript append (JSONL)
4. **Plugin hooks** — `message_received`
5. **Memory recall** — hybrid search (70% vector + 30% FTS5), top 3 injected, scoped to user
6. **Context building** — user profile, daily notes, user model, personality
7. **Context summarization** — auto-compress if >50 messages
8. **Plugin hooks** — `before_llm`
9. **Tool loop** (max 15 iterations) — LLM call → parse tool calls → permission check → execute → feedback → loop
10. **Plugin hooks** — `after_llm`
11. **Response chunking** — per-channel limits (Telegram: 4000 chars)
12. **Channel.send()**

## LLM Provider Pattern

All providers implement `LLMProvider` from `@tatya/core`:

| Provider | SDK | Models |
|----------|-----|--------|
| **Gemini** | @google/generative-ai | gemini-2.5-flash, gemini-2.5-pro |
| **Groq** | groq-sdk | llama-3.3-70b, mixtral-8x7b |
| **Ollama** | HTTP (localhost:11434) | llama3.2, mistral |
| **OpenAI** | HTTP + openai-compat | gpt-4.1, gpt-4o, o-series |
| **Sarvam** | HTTP + openai-compat | sarvam-m |

**Failover chain**: Primary provider fails → automatic fallback to next in chain. Client errors (400-403) are not retried; server errors (500+), 429, overloaded trigger failover.

## Plugin System

Plugins get a `PluginContext` with:
- `registerTool(name, description, schema, handler)` — Register an LLM-callable tool
- `registerHook(hookName, handler)` — Register a lifecycle hook
- `registerCommand(name, description, handler)` — Register a command
- `registerService(id, startFn, stopFn)` — Register a background service
- `registerHttpRoute(method, path, handler)` — Register an HTTP endpoint
- `registerGatewayMethod(name, handler)` — Register a WebSocket RPC method

**Hook chain** (sequential):
`message_received` → `before_llm` → `after_llm` → `before_send` → `session_created` → `session_deleted`

## Memory System

SQLite-backed with hybrid search:
- **70% vector similarity** + **30% FTS5 text search**
- **Temporal decay**: 30-day half-life (recent memories score higher)
- **MMR deduplication**: Suppresses near-duplicate results
- **User isolation**: Search results filtered by `userId`

**Embedding providers** (auto-fallback): OpenAI → Gemini → local llama-cpp → keyword-only

**Auxiliary stores** (shared SQLite connection):
- EpisodeManager — episodic memory with summaries
- GoalStore — active/completed goals
- LearningStore — preferences, corrections, patterns, skill outcomes
- KnowledgeStore — entity-relation knowledge graph
- ProcedureStore — observed procedural patterns
- WorldModelStore — user activity, mood, goals

## Cognitive Pipeline

Optional enhanced dispatch with:
- **Perception** — Heuristic urgency/sentiment detection (~20-40 tokens)
- **Episodes** — Create/accumulate/close episodic memory
- **Learning** — Build learning context from observed preferences
- **Autonomy** — Proactive actions (reminders, check-ins, briefings)
- **Metacognition** — Confidence estimation, error detection

## Background Agent (Dagadu)

- Spawned via `spawn_agent` tool with `agentId: "dagadu"`
- Runs in **separate LLM pipeline** with independent session
- **Async, fire-and-forget**: Tatya delegates, Dagadu executes autonomously
- Results delivered back via Telegram
- Has full tool access including `claw_code` for coding tasks
- Configurable timeout (default 120s, max 600s)
- Model/provider override per task
- Max 3 levels of nesting to prevent recursive spawn bombs

## Skills System

Skills are created via the skill-creator plugin:
- Each skill has `manifest.json` (tool definitions with JS function bodies) + `SKILL.md`
- Stored in `skills/{name}/` (global) or `data/users/{userId}/skills/{name}/` (per-user)
- Tools execute via `new Function("args", implementation)`
- Security scan blocks dangerous patterns (eval, require, process.exit)
- Version history with rollback support
- Usage tracking (success/failure/duration)

## Configuration

`tatya.config.yaml` — YAML with `${ENV_VAR}` substitution, validated by Zod schema in `packages/core/src/config.ts`.

Data stored in `./data/` — sessions.json, transcripts/*.jsonl, memory.db, cron.json, users/.

## Key Conventions

- **ESM only** — all imports use `.js` extension
- **Strict TypeScript** — target ES2022, module Node16
- Tool handlers return `Promise<string>` (JSON-stringified results)
- Config uses `.passthrough()` on provider schemas to allow custom fields
- Identity defined in `IDENTITY.md`, Kolhapuri dialect in `DIALECT.md`
- The bot personality responds in Kolhapuri Marathi (रांगडी बोली)
