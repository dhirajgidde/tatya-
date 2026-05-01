import type { PluginDefinition, PluginContext } from "@tatya/core";
import { Client } from "ssh2";
import { readFileSync } from "node:fs";

export interface BatoceraOptions {
  /** Batocera IP/hostname. */
  host?: string;
  /** SSH port. Defaults to 22. */
  port?: number;
  /** SSH user. Defaults to "root". */
  username?: string;
  /** SSH password. Defaults to "linux". */
  password?: string;
  /** Path to SSH private key (alternative to password). */
  privateKeyPath?: string;
  /** Connection timeout in ms. Defaults to 10000. */
  connectTimeout?: number;
  /** Command execution timeout in ms. Defaults to 30000. */
  commandTimeout?: number;
  /** Auto-connect on plugin activation. */
  autoConnect?: boolean;
}

// --- Input sanitization ---

const SHELL_META = /[;|&`$(){}[\]<>!\n\r]/;
const PATH_TRAVERSAL = /\.\./;
const NULL_BYTE = /\0/;

function sanitizeArg(value: string, name: string): string {
  if (SHELL_META.test(value)) {
    throw new Error(`Invalid characters in ${name}: shell metacharacters are not allowed`);
  }
  if (NULL_BYTE.test(value)) {
    throw new Error(`Invalid characters in ${name}: null bytes are not allowed`);
  }
  return value;
}

function sanitizePath(value: string, name: string): string {
  sanitizeArg(value, name);
  if (PATH_TRAVERSAL.test(value)) {
    throw new Error(`Invalid path in ${name}: directory traversal is not allowed`);
  }
  return value;
}

// --- SSH Client ---

interface ExecResult {
  stdout: string;
  stderr: string;
  code: number;
}

class BatoceraSSH {
  private client: Client | undefined;
  private connected = false;
  private defaultTimeout: number;

  constructor(defaultTimeout = 30000) {
    this.defaultTimeout = defaultTimeout;
  }

  async connect(
    host: string,
    port: number,
    username: string,
    password?: string,
    privateKeyPath?: string,
    connectTimeout = 10000,
  ): Promise<string> {
    if (this.connected) {
      await this.disconnect();
    }

    return new Promise((resolve, reject) => {
      const client = new Client();
      const timer = setTimeout(() => {
        client.end();
        reject(new Error(`SSH connection timed out after ${connectTimeout}ms`));
      }, connectTimeout);

      client.on("ready", () => {
        clearTimeout(timer);
        this.client = client;
        this.connected = true;
        resolve(`Connected to ${host}:${port} as ${username}`);
      });

      client.on("error", (err) => {
        clearTimeout(timer);
        this.connected = false;
        reject(new Error(`SSH connection failed: ${err.message}`));
      });

      client.on("close", () => {
        this.connected = false;
        this.client = undefined;
      });

      const connectOpts: Record<string, unknown> = {
        host,
        port,
        username,
        readyTimeout: connectTimeout,
      };

      if (privateKeyPath) {
        connectOpts.privateKey = readFileSync(privateKeyPath);
      } else if (password) {
        connectOpts.password = password;
      }

      client.connect(connectOpts);
    });
  }

  async disconnect(): Promise<void> {
    if (this.client) {
      this.client.end();
      this.client = undefined;
      this.connected = false;
    }
  }

  isConnected(): boolean {
    return this.connected;
  }

  async exec(command: string, timeout?: number): Promise<ExecResult> {
    if (!this.client || !this.connected) {
      throw new Error("Not connected to Batocera. Use batocera_connect first.");
    }

    const execTimeout = timeout ?? this.defaultTimeout;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Command timed out after ${execTimeout}ms: ${command}`));
      }, execTimeout);

      this.client!.exec(command, (err, stream) => {
        if (err) {
          clearTimeout(timer);
          reject(new Error(`SSH exec failed: ${err.message}`));
          return;
        }

        let stdout = "";
        let stderr = "";

        stream.on("data", (data: Buffer) => {
          stdout += data.toString();
        });

        stream.stderr.on("data", (data: Buffer) => {
          stderr += data.toString();
        });

        stream.on("close", (code: number) => {
          clearTimeout(timer);
          resolve({ stdout: stdout.trim(), stderr: stderr.trim(), code: code ?? 0 });
        });
      });
    });
  }

  async readFile(path: string): Promise<string> {
    const result = await this.exec(`cat '${path}'`);
    if (result.code !== 0) {
      throw new Error(`Failed to read ${path}: ${result.stderr}`);
    }
    return result.stdout;
  }
}

// --- Plugin factory ---

export function createBatoceraPlugin(opts: BatoceraOptions = {}): PluginDefinition {
  const ssh = new BatoceraSSH(opts.commandTimeout ?? 30000);

  return {
    id: "tatya-batocera",
    name: "Batocera",

    async activate(ctx: PluginContext) {
      // --- Tool 1: batocera_connect ---
      ctx.registerTool(
        "batocera_connect",
        "Connect to a Batocera retro gaming machine via SSH. Must be called before using other batocera tools.",
        {
          type: "object",
          properties: {
            host: { type: "string", description: "Batocera IP or hostname" },
            port: { type: "string", description: "SSH port (default: 22)" },
            username: { type: "string", description: "SSH username (default: root)" },
            password: { type: "string", description: "SSH password (default: linux)" },
          },
          required: [],
        },
        async (args) => {
          const host = (args.host as string) || opts.host;
          if (!host) {
            return "Error: host is required. Provide it as an argument or configure batocera.host in config.";
          }
          const port = Number(args.port) || opts.port || 22;
          const username = (args.username as string) || opts.username || "root";
          const password = (args.password as string) || opts.password || "linux";

          try {
            const result = await ssh.connect(
              host,
              port,
              username,
              password,
              opts.privateKeyPath,
              opts.connectTimeout ?? 10000,
            );
            return result;
          } catch (err) {
            return `Error: ${(err as Error).message}`;
          }
        },
      );

      // --- Tool 2: batocera_system_info ---
      ctx.registerTool(
        "batocera_system_info",
        "Get Batocera system information: version, architecture, uptime, storage, and memory.",
        {
          type: "object",
          properties: {},
          required: [],
        },
        async () => {
          try {
            const [version, arch, uptime, storage, memory] = await Promise.all([
              ssh.exec("batocera-es-swissknife --version").catch(() => ({ stdout: "unknown", stderr: "", code: 1 })),
              ssh.exec("batocera-es-swissknife --arch").catch(() => ({ stdout: "unknown", stderr: "", code: 1 })),
              ssh.exec("uptime"),
              ssh.exec("df -h /userdata"),
              ssh.exec("free -h"),
            ]);

            return [
              `Version: ${version.stdout}`,
              `Architecture: ${arch.stdout}`,
              `Uptime: ${uptime.stdout}`,
              `Storage:\n${storage.stdout}`,
              `Memory:\n${memory.stdout}`,
            ].join("\n\n");
          } catch (err) {
            return `Error: ${(err as Error).message}`;
          }
        },
      );

      // --- Tool 3: batocera_list_systems ---
      ctx.registerTool(
        "batocera_list_systems",
        "List available emulation systems (consoles) on Batocera. Returns directory names under /userdata/roms/.",
        {
          type: "object",
          properties: {},
          required: [],
        },
        async () => {
          try {
            const result = await ssh.exec("ls -1 /userdata/roms/");
            if (result.code !== 0) {
              return `Error listing systems: ${result.stderr}`;
            }
            const systems = result.stdout.split("\n").filter(Boolean);
            return `Found ${systems.length} systems:\n${systems.join("\n")}`;
          } catch (err) {
            return `Error: ${(err as Error).message}`;
          }
        },
      );

      // --- Tool 4: batocera_list_games ---
      ctx.registerTool(
        "batocera_list_games",
        "List games for a specific system. Reads gamelist.xml for metadata (name, description, rating) when available.",
        {
          type: "object",
          properties: {
            system: { type: "string", description: "System/console name (e.g. snes, nes, megadrive, psx)" },
            search: { type: "string", description: "Optional search term to filter games by name" },
          },
          required: ["system"],
        },
        async (args) => {
          try {
            const system = sanitizePath(args.system as string, "system");
            const search = args.search ? sanitizeArg(args.search as string, "search") : undefined;
            const romsDir = `/userdata/roms/${system}`;

            // Try to read gamelist.xml for metadata
            let gamelistXml = "";
            try {
              gamelistXml = await ssh.readFile(`${romsDir}/gamelist.xml`);
            } catch {
              // No gamelist.xml, fall back to ls
            }

            if (gamelistXml) {
              // Parse basic info from gamelist.xml
              const games: string[] = [];
              const gameRegex = /<game[^>]*>[\s\S]*?<\/game>/g;
              const nameRegex = /<name>(.*?)<\/name>/;
              const pathRegex = /<path>(.*?)<\/path>/;
              const ratingRegex = /<rating>(.*?)<\/rating>/;
              const descRegex = /<desc>(.*?)<\/desc>/;

              let match;
              while ((match = gameRegex.exec(gamelistXml)) !== null) {
                const block = match[0];
                const name = nameRegex.exec(block)?.[1] ?? "Unknown";
                const path = pathRegex.exec(block)?.[1] ?? "";
                const rating = ratingRegex.exec(block)?.[1];
                const desc = descRegex.exec(block)?.[1];

                if (search && !name.toLowerCase().includes(search.toLowerCase())) {
                  continue;
                }

                let entry = `- ${name}`;
                if (path) entry += ` (${path.replace("./", "")})`;
                if (rating) entry += ` [${Math.round(Number(rating) * 5)}/5]`;
                if (desc) entry += `\n  ${desc.substring(0, 120)}${desc.length > 120 ? "..." : ""}`;
                games.push(entry);
              }

              if (games.length === 0) {
                return search
                  ? `No games matching "${search}" found in ${system}.`
                  : `No games found in ${system} gamelist.xml.`;
              }

              return `Games for ${system} (${games.length}):\n\n${games.join("\n")}`;
            }

            // Fallback: plain directory listing
            const result = await ssh.exec(`ls -1 '${romsDir}'`);
            if (result.code !== 0) {
              return `Error: System "${system}" not found or empty. ${result.stderr}`;
            }

            let files = result.stdout.split("\n").filter((f) => f && !f.endsWith(".xml") && !f.endsWith(".txt"));
            if (search) {
              files = files.filter((f) => f.toLowerCase().includes(search.toLowerCase()));
            }

            if (files.length === 0) {
              return search
                ? `No games matching "${search}" found in ${system}.`
                : `No games found in ${system}.`;
            }

            return `Games for ${system} (${files.length}):\n\n${files.map((f) => `- ${f}`).join("\n")}`;
          } catch (err) {
            return `Error: ${(err as Error).message}`;
          }
        },
      );

      // --- Tool 5: batocera_launch_game ---
      ctx.registerTool(
        "batocera_launch_game",
        "Launch a game ROM on Batocera. Kills any running emulator first, then starts the specified game.",
        {
          type: "object",
          properties: {
            system: { type: "string", description: "System/console name (e.g. snes, nes, megadrive, psx)" },
            rom: { type: "string", description: "ROM filename (e.g. 'Super Mario World.sfc')" },
          },
          required: ["system", "rom"],
        },
        async (args) => {
          try {
            const system = sanitizePath(args.system as string, "system");
            const rom = sanitizePath(args.rom as string, "rom");
            const romPath = `/userdata/roms/${system}/${rom}`;

            // Verify the ROM exists
            const check = await ssh.exec(`test -f '${romPath}' && echo exists`);
            if (!check.stdout.includes("exists")) {
              return `Error: ROM not found at ${romPath}. Use batocera_list_games to find available games.`;
            }

            // Kill any running emulator
            await ssh.exec("batocera-es-swissknife --emukill").catch(() => {});

            // Launch the game
            const result = await ssh.exec(
              `batocera-es-swissknife --emulaunch '${system}' '${romPath}'`,
            );

            if (result.code !== 0 && result.stderr) {
              return `Error launching game: ${result.stderr}`;
            }

            return `Launched ${rom} on ${system}.`;
          } catch (err) {
            return `Error: ${(err as Error).message}`;
          }
        },
      );

      // --- Tool 6: batocera_stop_game ---
      ctx.registerTool(
        "batocera_stop_game",
        "Stop the currently running game/emulator on Batocera.",
        {
          type: "object",
          properties: {},
          required: [],
        },
        async () => {
          try {
            await ssh.exec("batocera-es-swissknife --emukill");

            // Verify it stopped
            const pid = await ssh.exec("batocera-es-swissknife --emupid");
            if (pid.stdout && pid.stdout !== "0" && pid.stdout !== "") {
              return `Warning: Emulator may still be running (PID: ${pid.stdout}). Try again.`;
            }

            return "Emulator stopped.";
          } catch (err) {
            return `Error: ${(err as Error).message}`;
          }
        },
      );

      // --- Tool 7: batocera_screenshot ---
      ctx.registerTool(
        "batocera_screenshot",
        "Take a screenshot of the current Batocera screen. Saves to /userdata/screenshots/.",
        {
          type: "object",
          properties: {},
          required: [],
        },
        async () => {
          try {
            const result = await ssh.exec("batocera-screenshot");
            if (result.code !== 0) {
              return `Error taking screenshot: ${result.stderr || result.stdout}`;
            }
            // Try to find the saved file path
            const ls = await ssh.exec("ls -1t /userdata/screenshots/ | head -1");
            const filename = ls.stdout.trim();
            if (filename) {
              return `Screenshot saved: /userdata/screenshots/${filename}`;
            }
            return `Screenshot taken. ${result.stdout}`;
          } catch (err) {
            return `Error: ${(err as Error).message}`;
          }
        },
      );

      // --- Tool 8: batocera_system_control ---
      ctx.registerTool(
        "batocera_system_control",
        "Control the Batocera system: reboot, shutdown, or restart EmulationStation.",
        {
          type: "object",
          properties: {
            action: {
              type: "string",
              description: "Action to perform",
              enum: ["reboot", "shutdown", "restart-es"],
            },
          },
          required: ["action"],
        },
        async (args) => {
          try {
            const action = args.action as string;

            switch (action) {
              case "reboot": {
                await ssh.exec("batocera-es-swissknife --reboot");
                ssh.disconnect();
                return "Batocera is rebooting. You will need to reconnect with batocera_connect after it restarts.";
              }
              case "shutdown": {
                await ssh.exec("batocera-es-swissknife --shutdown");
                ssh.disconnect();
                return "Batocera is shutting down.";
              }
              case "restart-es": {
                await ssh.exec("batocera-es-swissknife --restart");
                return "EmulationStation is restarting.";
              }
              default:
                return `Error: Unknown action "${action}". Use: reboot, shutdown, or restart-es.`;
            }
          } catch (err) {
            return `Error: ${(err as Error).message}`;
          }
        },
      );

      // --- Tool 9: batocera_get_config ---
      ctx.registerTool(
        "batocera_get_config",
        "Read Batocera configuration (batocera.conf). Optionally filter by a specific key prefix.",
        {
          type: "object",
          properties: {
            key: { type: "string", description: "Optional config key or prefix to filter (e.g. 'wifi', 'global.videomode')" },
          },
          required: [],
        },
        async (args) => {
          try {
            const configContent = await ssh.readFile("/userdata/system/batocera.conf");
            const key = args.key ? sanitizeArg(args.key as string, "key") : undefined;

            if (!key) {
              // Return full config (skip comments and empty lines for readability)
              const lines = configContent
                .split("\n")
                .filter((l) => l.trim() && !l.trim().startsWith("#"));
              return `Batocera config (${lines.length} settings):\n\n${lines.join("\n")}`;
            }

            // Filter by key prefix
            const filtered = configContent
              .split("\n")
              .filter((l) => l.trim() && !l.trim().startsWith("#") && l.toLowerCase().includes(key.toLowerCase()));

            if (filtered.length === 0) {
              return `No config entries matching "${key}" found.`;
            }

            return `Config entries matching "${key}":\n\n${filtered.join("\n")}`;
          } catch (err) {
            return `Error: ${(err as Error).message}`;
          }
        },
      );

      // Auto-connect if configured
      if (opts.autoConnect && opts.host) {
        try {
          const result = await ssh.connect(
            opts.host,
            opts.port ?? 22,
            opts.username ?? "root",
            opts.password ?? "linux",
            opts.privateKeyPath,
            opts.connectTimeout ?? 10000,
          );
          ctx.logger.info(`Batocera auto-connect: ${result}`);
        } catch (err) {
          ctx.logger.warn(`Batocera auto-connect failed: ${(err as Error).message}`);
        }
      }

      ctx.logger.info("Batocera tools registered (9 tools)");
    },

    async deactivate() {
      try {
        await ssh.disconnect();
      } catch {
        // Ignore disconnect errors on shutdown
      }
    },
  };
}
