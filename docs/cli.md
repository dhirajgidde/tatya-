# CLI Commands

Tatya provides a full CLI for chatting, managing sessions, and administration.

## Commands

```bash
tatya chat          # Interactive terminal REPL — chat directly in your terminal
tatya code          # Interactive coding assistant (Dagadu)
tatya start         # Start gateway + Telegram bot (multi-user mode)
tatya setup         # Interactive setup wizard
tatya config        # Show current config (keys redacted)
tatya session       # List/delete sessions
tatya memory        # Search or ingest documents
tatya plugins       # List loaded plugins
tatya tools         # List available tools
tatya agents        # List configured agents
tatya stats         # Usage statistics
tatya export <id>   # Export transcript as markdown/JSON
tatya auth          # OAuth provider authentication
```

## Command Details

### `tatya chat`

Single-user terminal REPL. You type, Tatya responds. Has full tool access (shell, files, memory, browser). This is a local-only session with `channelId: "cli"`.

```bash
tatya chat
tatya chat --config ./custom-config.yaml
tatya chat --verbose   # Show raw pino JSON logs
```

### `tatya code`

Interactive coding assistant (Dagadu). Opens a REPL focused on code tasks — reading, writing, refactoring, debugging code in a project.

```bash
tatya code
tatya code --dir /path/to/project
```

### `tatya start`

This is the **multi-user mode**. Starts the Telegram bot + HTTP/WebSocket gateway. Multiple Telegram users can message the bot simultaneously.

```bash
tatya start
tatya start --config ./tatya.config.yaml
tatya start --verbose
```

### `tatya session`

Manage user sessions.

```bash
tatya session --list       # List all sessions
tatya session --delete <key>  # Delete a specific session
```

### `tatya memory`

Search or ingest documents into the memory store.

```bash
tatya memory --search "what did we discuss about APIs"
tatya memory --ingest ./documents/notes.md
```

### `tatya export`

Export a session transcript as markdown or JSON.

```bash
tatya export telegram_12345 --format markdown
tatya export telegram_12345 --format json --output ./export.json
```

### `tatya stats`

Show usage statistics — token counts, session activity, provider usage.

```bash
tatya stats
```

### `tatya auth`

Authenticate with OAuth providers (OpenAI Codex).

```bash
tatya auth --provider openai-codex
tatya auth --import-codex-cli    # Import Codex CLI credentials
```

## Global Options

All commands support:
- `-c, --config <path>` — Path to config file (default: `./tatya.config.yaml`)
- `-v, --verbose` — Show raw pino JSON logs (where applicable)
