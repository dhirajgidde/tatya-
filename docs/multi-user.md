# Multi-User Architecture

## How It Works

```
User A (Telegram)  ──┐
                     ├──▶  Telegram Bot  ──▶  Pipeline  ──▶  LLM
User B (Telegram)  ──┘          │
                                ▼
                         Security Gate
                     (pairing / allowlist)
```

When you run `tatya start`, the Telegram bot accepts messages from multiple users simultaneously. Each user is completely isolated.

## Per-User Isolation

| Resource | Isolation |
|----------|-----------|
| **Session** | Key: `telegram:{userId}` — separate conversation history |
| **Transcript** | Separate JSONL file: `data/transcripts/telegram_{userId}.jsonl` |
| **Memory** | Search filtered by `userId` — User A can't see User B's memories |
| **Profile** | `data/users/{userId}/profile.md` — auto-created on first message |
| **Daily notes** | `data/users/{userId}/notes/` |
| **Token budget** | 500k tokens/day per user (configurable) |
| **Cron jobs** | Owned per user |
| **Coding workspace** | `data/users/{userId}/projects/` (when `userProjectsDir` is set) |
| **User model** | `data/users/{userId}/model.json` — communication style, expertise, interests |
| **Personality** | `data/users/{userId}/personality.json` — chosen personality mode |

## Flow for a New User

1. User sends first message to Telegram bot
2. **Security gate** checks: is this user in the allowlist? If pairing is enabled, bot asks for a 6-digit code (shown in terminal)
3. Once paired/allowed, a **session** is created: `telegram:{userId}`
4. A **profile** is auto-created at `data/users/{userId}/profile.md`
5. Every message goes through the full pipeline — memory recall, LLM, tools — all scoped to that user
6. User B messaging at the same time gets a completely separate pipeline run with their own session

## Concurrency

- Each user's messages are **queued per-session** (FIFO) — prevents race conditions
- LLM calls have a **semaphore** (default 3 interactive + 2 background slots) — prevents overloading your API keys
- Background agents (Dagadu) use separate slots from interactive chat
- Per-user daily token budget prevents any single user from exhausting your API credits

## Security Modes

| Mode | Who can use the bot | Config |
|------|-------------------|--------|
| `autoTrust: true` | Anyone who messages the bot | `security.autoTrust: true` |
| `pairing: enabled` (default) | Anyone who enters the 6-digit code from terminal | `security.pairing.enabled: true` |
| `allowlist` | Only listed Telegram user IDs | `security.allowlist.telegram: ["id1", "id2"]` |

### Finding Your Telegram User ID

Message [@userinfobot](https://t.me/userinfobot) on Telegram — it replies with your numeric user ID.

### Recommended Security Setup

For a public bot:
```yaml
security:
  pairing:
    enabled: true
    codeLength: 6
    codeExpiry: 300  # 5 minutes
  allowlist:
    telegram:
      - "YOUR_TELEGRAM_ID"  # Admin user
  autoTrust: false
```

For private/testing:
```yaml
security:
  autoTrust: true
```

## Data Directory Structure

```
data/
├── sessions.json                    # Session registry
├── memory.db                        # SQLite memory store (shared, row-level isolation)
├── cron.json                        # Scheduled jobs
├── audit.jsonl                      # Audit log
├── paired.json                      # Paired client IDs
├── transcripts/
│   ├── telegram_111111.jsonl        # User A's transcript
│   └── telegram_222222.jsonl        # User B's transcript
└── users/
    ├── 111111/                      # User A's data
    │   ├── profile.md
    │   ├── model.json
    │   ├── personality.json
    │   ├── notes/
    │   │   └── 202604/
    │   │       └── 20260425.md
    │   └── projects/               # Coding sandbox
    └── 222222/                      # User B's data
        ├── profile.md
        ├── model.json
        └── notes/
```

## Rate Limiting

Default configuration:
```yaml
rateLimiting:
  requestsPerMinute: 30          # Per-IP rate limit
  burst: 5                       # Burst allowance
  maxConcurrentLLM: 5            # Total concurrent LLM calls
  dailyTokenBudgetPerUser: 500000  # 500k tokens/day per user (0 = unlimited)
  interactiveLLMSlots: 3         # Slots for user-facing requests
  backgroundLLMSlots: 2          # Slots for Dagadu/background tasks
```

## Agent Routing

Different users can be routed to different agents:

```yaml
routing:
  telegram:
    default: tatya           # Default agent for all users
    peers:
      "111111": dagadu       # User 111111 always talks to Dagadu
```

Users can also switch agents mid-conversation:
- "talk to dagadu" / "switch to dagadu" — switches to Dagadu agent
- "bye dagadu" / "stop dagadu" — returns to default agent
