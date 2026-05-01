# Tatya (तात्या)

**A multi-user AI assistant for Telegram — bring your own LLM, your own bot, your own server.**

> ⚠️ **Work in Progress** — Tatya is under active development. APIs, config keys, and behavior may change between commits. Use it, fork it, break it — but don't expect a stable production release yet. Issues and PRs welcome.

Tatya bridges any LLM provider (Gemini, Groq, Ollama, OpenAI, Sarvam) to a Telegram bot, with persistent per-user memory, plugins, scheduling, browser automation, voice I/O, and a Kolhapuri Marathi personality. Self-host it, run it on a Raspberry Pi, drop it on a VPS — it's yours.

Named after the respected elder (तात्या) — authoritative, warm, gets things done.

---

## Table of Contents

- [What can it do?](#what-can-it-do)
- [Quick Start](#quick-start)
- [Configuration](#configuration)
- [Architecture](#architecture)
- [Development](#development)
- [Status & Roadmap](#status--roadmap)
- [Contributing](#contributing)
- [License](#license)

---

## What can it do?

| Capability | What it means for you |
|---|---|
| 🧠 **Bring your own LLM** | Gemini, Groq, Ollama, OpenAI, Sarvam — with automatic failover. Mix free and paid providers. |
| 👥 **Multi-user, isolated** | Every Telegram user gets their own session, memory, profile, and sandboxed workspace. |
| 🔌 **50+ built-in plugins** | Calendar, news, weather, translations, web search, image generation, social posting, and more. |
| 🛠️ **Custom skills** | Drop a `SKILL.md` + `manifest.json` into `skills/` and Tatya picks up the new tool. |
| 💾 **Persistent memory** | Hybrid SQLite + vector/FTS5 search with temporal decay — remembers across conversations. |
| ⏰ **Cron scheduling** | "Every Monday at 9am, summarise my unread emails" — Tatya holds the schedule across restarts. |
| 🌐 **Browser automation** | Playwright under the hood: browse pages, fill forms, take screenshots. |
| 🗣️ **Voice I/O** | TTS via Edge / OpenAI / ElevenLabs and STT for voice notes. |
| 💻 **Coding agent (Dagadu)** | A second agent that handles code tasks autonomously and reports back. |
| 🎭 **Kolhapuri Marathi** | Responds in रांगडी कोल्हापुरी बोली — full personality and dialect rules. Override or remove if you want a neutral assistant. |

---

## Quick Start

### Prerequisites

- **Node.js 22+** — `node --version`
- **pnpm 9+** — `corepack enable && corepack prepare pnpm@latest --activate`
- **A Telegram bot token** — message [@BotFather](https://t.me/BotFather), `/newbot`, copy the token
- **One LLM API key** — free tier works:
  - [Gemini](https://aistudio.google.com/apikey) (recommended for first-time users)
  - [Groq](https://console.groq.com/keys)
  - or run [Ollama](https://ollama.com/download) locally

### Install

```bash
git clone https://github.com/YOUR_USERNAME/tatya.git
cd tatya
pnpm install
pnpm build
```

### Configure

```bash
# 1. API keys
cp .env.example .env
# edit .env — paste your TELEGRAM_BOT_TOKEN and one LLM key

# 2. App config
cp tatya.config.yaml.example tatya.config.yaml
# edit if you want — defaults work for most users
```

### Run

```bash
pnpm start
```

Open Telegram, find your bot, and say hi. First time you message it, you'll be prompted with a 6-digit pairing code (printed in the terminal) — enter it to authorise yourself.

---

## Configuration

### Required Environment Variables

| Variable | Required | Purpose |
|---|---|---|
| `TELEGRAM_BOT_TOKEN` | ✅ | Telegram bot token from [@BotFather](https://t.me/BotFather) |
| `GEMINI_API_KEY` | One of these | Google Gemini |
| `GROQ_API_KEY` | One of these | Groq |
| `OPENAI_API_KEY` | Optional | OpenAI / ChatGPT |
| `SARVAM_API_KEY` | Optional | Sarvam AI (Indian languages) |

You only need **one** LLM key. Tatya will fail over automatically if you configure multiple.

### Security Defaults

These are safe out of the box:

- **Pairing codes** — every new Telegram user must enter a one-time 6-digit code before talking to the bot
- **Allowlist** — optional: restrict to specific Telegram user IDs in `tatya.config.yaml`
- **Auto-trust** — disabled (you must explicitly add users)
- **Per-user token budget** — 500k tokens/day default, configurable
- **Tool sandboxing** — file ops restricted to `./data` and `./skills`
- **Audit log** — every action written to `./data/audit.jsonl`

### Multi-User Isolation

Each Telegram user gets:

- Their own session and message transcript
- Private memory (vector search scoped to user)
- Personal profile at `data/users/{userId}/profile.md`
- Personal daily notes
- Sandboxed file workspace — can't see other users' data

---

## Architecture

```
@tatya/core       — Types, config (Zod), logger, event bus
    │
    ├── @tatya/llm        — LLM providers with failover
    ├── @tatya/sessions   — JSON sessions + JSONL transcripts
    ├── @tatya/memory     — SQLite + vector/FTS5 hybrid search
    ├── @tatya/cron       — Persistent scheduling (Croner)
    │
    ├── @tatya/pipeline   — Dispatch loop (security → routing → memory → LLM → tools → response)
    ├── @tatya/channels   — Telegram adapter (Grammy)
    ├── @tatya/gateway    — HTTP + WebSocket, JSON-RPC 2.0
    ├── @tatya/plugins    — 50+ built-in plugins
    │
    ├── @tatya/browser    — Playwright automation
    ├── @tatya/voice      — TTS/STT providers
    ├── @tatya/code       — Coding agent (Dagadu)
    └── @tatya/cli        — Commander.js entry point
```

### Pipeline flow (per message)

1. **Security gate** — allowlist, pairing, auto-trust check
2. **Agent routing** — pick the right agent for this user
3. **Session** — load/create + append transcript
4. **Plugin hooks** — `message_received`
5. **Memory recall** — hybrid search, top-3 results injected
6. **Context build** — user profile, daily notes, summarisation
7. **Tool loop** — up to 15 LLM ↔ tool iterations
8. **Response chunking** — split for channel limits
9. **Channel delivery** — send to Telegram

More detail in [`docs/architecture.md`](docs/architecture.md).

---

## Development

```bash
pnpm build          # Build all packages
pnpm dev            # Watch mode
pnpm test           # Run all tests
pnpm clean          # Remove dist/

# Single package
pnpm --filter @tatya/core build
pnpm --filter @tatya/pipeline test
```

Documentation:

- [`docs/setup.md`](docs/setup.md) — full setup walkthrough
- [`docs/architecture.md`](docs/architecture.md) — internals
- [`docs/plugins.md`](docs/plugins.md) — writing plugins and skills
- [`docs/security.md`](docs/security.md) — security model
- [`docs/multi-user.md`](docs/multi-user.md) — multi-user isolation
- [`docs/cli.md`](docs/cli.md) — CLI reference
- [`docs/TEST_CASES.md`](docs/TEST_CASES.md) — manual test catalogue

---

## Status & Roadmap

Tatya is **alpha-quality**. Things that work today:

- ✅ Multi-provider LLM with failover
- ✅ Multi-user Telegram with sandboxed memory
- ✅ Plugin system + dynamic skills
- ✅ Cron scheduling
- ✅ Browser automation
- ✅ File / shell tools with sandbox
- ✅ Voice I/O (basic)
- ✅ Coding agent

Things being actively worked on:

- 🚧 Cognitive pipeline (episodic memory, learning, knowledge graph) — gated behind `cognitive.enabled`
- 🚧 More channel adapters beyond Telegram
- 🚧 Stable plugin SDK
- 🚧 Better install / Docker story

Expect rough edges. File issues if you hit them.

---

## Contributing

PRs and issues welcome — this is hobby-grade code being shaped in the open.

Before opening a PR:

1. `pnpm build` and `pnpm test` should pass
2. Don't commit `.env`, `tatya.config.yaml`, or anything under `data/`
3. Keep changes scoped — small, focused PRs land faster

---

## License

[Apache License 2.0](LICENSE) — use it, fork it, ship it.
