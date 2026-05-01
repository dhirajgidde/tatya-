# Security Model

## Overview

Tatya is designed for multi-user public deployment. Security is defense-in-depth with multiple layers.

## Authentication & Access Control

### Pairing Codes (Default)

When enabled, new users must enter a 6-digit code to access the bot:

1. User sends any message to the Telegram bot
2. Bot generates a random code and displays it in the terminal
3. User sends the code back to the bot
4. Bot pairs the user — they can now interact freely
5. Pairing persists across restarts (stored in `data/paired.json`)

```yaml
security:
  pairing:
    enabled: true
    codeLength: 6
    codeExpiry: 300  # Code expires after 5 minutes
```

### Allowlist

Restrict access to specific Telegram user IDs:

```yaml
security:
  allowlist:
    telegram:
      - "111111111"
      - "222222222"
```

Users in the allowlist bypass pairing codes.

### Auto-Trust

For testing only — allows anyone to use the bot:

```yaml
security:
  autoTrust: true  # DO NOT use in production
```

## Data Isolation

### Memory Isolation

- Memory search queries include a `userId` filter
- User A's memories are never returned in User B's search results
- Both FTS5 (text) and vector (embedding) searches are filtered
- Entries with `session_key IS NULL` are shared (system-level knowledge)

### File System Sandboxing

- Tool operations restricted to `./data` and `./skills` by default
- Blocked system paths: `/proc`, `/sys`, `/etc`, `/var`, `/usr`, `/root`, `/home`
- Blocked commands: `rm -rf /`, `mkfs`, `dd if=`, `shutdown`, `reboot`, `passwd`, `useradd`, `userdel`
- Coding agent (Dagadu) sandboxed to `data/users/{userId}/projects/` per user

```yaml
tools:
  allowedPaths:
    - ./data
    - ./skills
  blockedPaths:
    - /proc
    - /sys
    - /etc
    - /var
    - /usr
    - /root
    - /home
  blockedCommands:
    - "rm -rf /"
    - mkfs
    - "dd if="
    - shutdown
    - reboot
    - passwd
    - useradd
    - userdel
```

### Per-User Data

Each user's data is isolated in `data/users/{userId}/`:
- `profile.md` — user preferences and info
- `model.json` — behavioral model
- `personality.json` — chosen personality mode
- `notes/` — daily notes
- `projects/` — coding workspace (if enabled)
- `skills/` — user-created skills

## Rate Limiting

### Per-User Token Budget

Default: 500,000 tokens per day per user. Resets at UTC midnight.

```yaml
rateLimiting:
  dailyTokenBudgetPerUser: 500000  # 0 = unlimited
```

### Request Rate Limiting

```yaml
rateLimiting:
  requestsPerMinute: 30
  burst: 5
  maxConcurrentLLM: 5
  interactiveLLMSlots: 3
  backgroundLLMSlots: 2
```

### LLM Semaphore

- Maximum concurrent LLM calls enforced globally
- Interactive (user-facing) and background (Dagadu) slots are separate
- Prevents API key exhaustion under load

## Audit Logging

Enabled by default. Logs all tool invocations, user interactions, and security events to JSONL:

```yaml
audit:
  enabled: true
  logPath: ./data/audit.jsonl
  maxFileSize: 10485760  # 10MB, rotates
```

## Secret Management

- All API keys via environment variables (`${ENV_VAR}` substitution in config)
- `.env` file excluded from git (in `.gitignore`)
- `.env.example` contains only empty placeholders
- No secrets in source code or config templates
- OAuth tokens stored in `data/auth.json` (gitignored)

## Tool Permission Model

Tools are categorized by risk level:

| Category | Examples | Access |
|----------|----------|--------|
| Safe | `read_file`, `list_dir`, `http_request` | All paired users |
| Moderate | `write_file`, `manage_cron`, `spawn_agent` | All paired users (with confirmation for destructive ops) |
| Dangerous | `run_shell`, `process_manage`, `shutdown_tatya` | Requires confirmation or admin allowlist |

## Pre-Deployment Checklist

- [ ] Set `autoTrust: false`
- [ ] Enable pairing or configure allowlist
- [ ] Set a daily token budget per user
- [ ] Review `tools.allowedPaths` — restrict to minimum needed
- [ ] Enable audit logging
- [ ] Verify no API keys in config files (use `${ENV_VAR}`)
- [ ] Review blocked commands list
- [ ] Set up rate limiting appropriate for your API budget
