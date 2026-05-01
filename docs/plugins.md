# Plugins

## Built-in Plugins

Tatya ships with 55+ built-in plugins organized by category.

### Core System
| Plugin | Description |
|--------|-------------|
| system-tools | File I/O, shell, HTTP, process management, notifications |
| browser-tools | Playwright automation — browse, click, type, screenshot |
| android-bridge | ADB device control — tap, swipe, type, screenshot |
| background-processes | Long-running shell commands (run, poll, kill) |
| spawn-agent | Fire-and-forget background LLM tasks (Dagadu) |
| claw-code-bridge | Coding agent integration (read, write, refactor code) |

### Memory & Learning
| Plugin | Description |
|--------|-------------|
| memory-tools | Save, search, tag, pin, archive memories |
| memory-curator | Closed learning loop — detects preferences, corrections, patterns |
| user-profile | Read/update per-user markdown profiles |
| user-modeling | Dialectic user modeling — tracks style, expertise, interests |
| rag-ingest | Ingest documents into RAG knowledge base |
| self-healing | Error analysis and fix proposals |

### Automation
| Plugin | Description |
|--------|-------------|
| workflows | Event-driven reactive workflows (cron, pattern, webhook triggers) |
| task-graph | Task dependency graphs |
| persistent-threads | Autonomous monitoring threads |
| daily-briefing | Scheduled morning/evening briefings |
| daily-notes | Per-user daily notes |

### Skills
| Plugin | Description |
|--------|-------------|
| skill-creator | Create, update, improve, rollback custom skills |
| skill-suggest | Auto-suggest skill creation after multi-tool chains |

### Communication
| Plugin | Description |
|--------|-------------|
| auto-reply | Auto-respond when assistant is busy |
| message-bridge | Bridge messages between channels |
| email | Send/receive email (IMAP/SMTP) |
| contacts | Contact management |
| social-poster | Post to social platforms |

### Content
| Plugin | Description |
|--------|-------------|
| news-rss | RSS feed reader |
| news-radar | Smart news monitoring with alerts |
| web-search | Web search integration |
| youtube | YouTube search and info |
| image-gen | Image generation |
| translation | Text translation |
| qrcode | QR code generation/reading |

### Productivity
| Plugin | Description |
|--------|-------------|
| calendar | CalDAV calendar integration |
| shopping-list | Shopping list management |
| expense-tracker | Expense tracking |
| download-manager | File download management |
| file-organizer | File organization tools |

### Personality & Language
| Plugin | Description |
|--------|-------------|
| kolhapuri | Kolhapuri Marathi dialect enforcement |
| personality | Personality mode switching (रांगडा, formal, tech, custom) |
| session-search | Cross-session transcript search |

### System
| Plugin | Description |
|--------|-------------|
| analytics | Usage analytics tracking |
| moderation | Content moderation |
| export | Transcript export |
| heartbeat | Health monitoring |
| health-monitor | Service health checks |
| os-bridge | TatyaOS daemon bridge |
| smart-home | Smart home device control |
| batocera | Gaming/retro system control |

## Creating a Plugin

### Plugin Structure

```typescript
import type { PluginContext } from "@tatya/core";

export function createMyPlugin(options: MyOptions) {
  return (ctx: PluginContext) => {
    // Register a tool
    ctx.registerTool(
      "my_tool",
      "Description of what this tool does",
      {
        type: "object",
        properties: {
          param1: { type: "string", description: "First parameter" },
        },
        required: ["param1"],
      },
      async (args) => {
        const param1 = args.param1 as string;
        // Do work...
        return JSON.stringify({ result: "done" });
      },
    );

    // Register a hook
    ctx.registerHook("before_llm", async (data) => {
      // Modify system prompt, messages, etc.
      return data;
    });

    // Register a background service
    ctx.registerService(
      "my-service",
      async () => { /* start */ },
      async () => { /* stop */ },
    );

    ctx.logger.info("My plugin loaded");
  };
}
```

### PluginContext API

```typescript
interface PluginContext {
  registerTool(name, description, handler): void;
  registerTool(name, description, schema, handler): void;
  registerHook(hookName, handler): void;
  registerCommand(name, description, handler): void;
  registerService(id, startFn, stopFn): void;
  registerHttpRoute(method, path, handler): void;
  registerGatewayMethod(name, handler): void;
  logger: Logger;
}
```

### Available Hooks

| Hook | When | Input | Use Case |
|------|------|-------|----------|
| `message_received` | Message arrives | InboundMessage | Intercept, filter, route |
| `before_llm` | Before LLM call | messages, systemPrompt | Inject context, modify prompt |
| `after_llm` | After LLM response | response, toolCalls | Log metrics, track learning |
| `before_send` | Before sending reply | outbound message | Modify, translate, filter |
| `session_created` | New session | session info | Initialize user data |
| `session_deleted` | Session removed | session info | Cleanup user data |

### Tool Handler

Tool handlers receive args as `Record<string, unknown>` and must return `Promise<string>`.

Special args injected by the pipeline:
- `_msgFrom` — User ID of the message sender
- `_msgChannelId` — Channel ID (e.g., "telegram")
- `_fallbackChannelId` — Fallback channel for notifications
- `_fallbackTo` — Fallback recipient
- `_spawnDepth` — Current spawn nesting depth

## Skills (User-Created Plugins)

Skills are lightweight plugins created at runtime via the `create_skill` tool.

### Skill Structure

```
skills/my-skill/
├── manifest.json    # Tool definitions with JS implementations
└── SKILL.md         # Documentation
```

### manifest.json

```json
{
  "name": "my-skill",
  "version": "1.0.0",
  "description": "What this skill does",
  "author": "tatya",
  "tags": ["utility"],
  "tools": [
    {
      "name": "my_tool",
      "description": "Tool description",
      "parameters": {
        "input": {
          "type": "string",
          "description": "Input parameter",
          "required": true
        }
      },
      "implementation": "return JSON.stringify({ result: args.input.toUpperCase() });"
    }
  ],
  "hooks": []
}
```

### Creating Skills via Chat

Tell Tatya to create a skill:
> "Create a skill called 'weather-check' that fetches weather for a city using wttr.in API"

Tatya will generate the manifest.json, SKILL.md, and register the tools immediately.
