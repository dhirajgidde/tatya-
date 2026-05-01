import { createConnection, type Socket } from "node:net";
import type { PluginDefinition, PluginContext } from "@tatya/core";

/**
 * TatyaOS Bridge Plugin
 *
 * Connects to the tatyad Go daemon via Unix socket (/run/tatyad.sock)
 * and exposes structured system management tools to the Tatya AI pipeline.
 *
 * This replaces raw `run_shell("systemctl restart nginx")` with
 * typed `service_manage({ action: "restart", name: "nginx" })`.
 */

const DEFAULT_SOCKET = "/run/tatyad.sock";
const RPC_TIMEOUT_MS = 30_000;

// --- JSON-RPC client ---

interface RPCResponse {
  jsonrpc: string;
  id: number;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

class TatyadClient {
  private socketPath: string;
  private requestId = 0;
  private connected = false;
  private socket: Socket | null = null;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  private buffer = "";

  constructor(socketPath: string) {
    this.socketPath = socketPath;
  }

  async connect(): Promise<void> {
    if (this.connected && this.socket) return;

    return new Promise((resolve, reject) => {
      const sock = createConnection(this.socketPath, () => {
        this.connected = true;
        this.socket = sock;
        resolve();
      });

      sock.setEncoding("utf-8");

      sock.on("data", (data: string) => {
        this.buffer += data;
        // Process complete JSON lines
        let newlineIdx: number;
        while ((newlineIdx = this.buffer.indexOf("\n")) !== -1) {
          const line = this.buffer.slice(0, newlineIdx);
          this.buffer = this.buffer.slice(newlineIdx + 1);
          if (line.trim()) {
            this.handleMessage(line);
          }
        }
        // Also try to parse the buffer directly (tatyad may not use newline delimiter)
        if (this.buffer.trim()) {
          try {
            const resp = JSON.parse(this.buffer) as RPCResponse;
            this.buffer = "";
            this.handleResponse(resp);
          } catch {
            // Incomplete JSON, wait for more data
          }
        }
      });

      sock.on("error", (err) => {
        this.connected = false;
        this.socket = null;
        // Reject all pending requests
        for (const [id, p] of this.pending) {
          clearTimeout(p.timer);
          p.reject(new Error(`tatyad connection error: ${err.message}`));
        }
        this.pending.clear();
        reject(err);
      });

      sock.on("close", () => {
        this.connected = false;
        this.socket = null;
      });
    });
  }

  private handleMessage(line: string) {
    try {
      const resp = JSON.parse(line) as RPCResponse;
      this.handleResponse(resp);
    } catch {
      // Not valid JSON, ignore
    }
  }

  private handleResponse(resp: RPCResponse) {
    const id = resp.id as number;
    const p = this.pending.get(id);
    if (!p) return;

    clearTimeout(p.timer);
    this.pending.delete(id);

    if (resp.error) {
      p.reject(new Error(resp.error.message));
    } else {
      p.resolve(resp.result);
    }
  }

  async call(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    if (!this.connected || !this.socket) {
      await this.connect();
    }

    const id = ++this.requestId;
    const request = JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n";

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`tatyad RPC timeout: ${method} (${RPC_TIMEOUT_MS}ms)`));
      }, RPC_TIMEOUT_MS);

      this.pending.set(id, { resolve, reject, timer });
      this.socket!.write(request);
    });
  }

  disconnect() {
    if (this.socket) {
      this.socket.destroy();
      this.socket = null;
      this.connected = false;
    }
  }

  get isConnected() {
    return this.connected;
  }
}

// --- Plugin definition ---

export interface OsBridgeOptions {
  socketPath?: string;
}

export function createOsBridgePlugin(options?: OsBridgeOptions): PluginDefinition {
  const socketPath = options?.socketPath ?? DEFAULT_SOCKET;
  let client: TatyadClient;

  return {
    id: "tatyaos-bridge",
    name: "TatyaOS System Bridge",

    async activate(ctx: PluginContext) {
      client = new TatyadClient(socketPath);

      // Try to connect — if tatyad isn't running, tools will attempt reconnect on each call
      try {
        await client.connect();
        ctx.logger.info({ socket: socketPath }, "Connected to tatyad");
      } catch {
        ctx.logger.warn({ socket: socketPath }, "tatyad not available — tools will retry on each call");
      }

      // Helper: wrap RPC call with error handling and JSON response
      async function rpc(method: string, args: Record<string, unknown>): Promise<string> {
        const result = await client.call(method, args);
        return typeof result === "string" ? result : JSON.stringify(result, null, 2);
      }

      // ===== SERVICE MANAGEMENT =====

      ctx.registerTool(
        "service_manage",
        `Manage systemd services. Actions: list, status, start, stop, restart, enable, disable, logs.
Examples:
  service_manage(action: "restart", name: "nginx")
  service_manage(action: "logs", name: "nginx", lines: 50)
  service_manage(action: "list")`,
        {
          type: "object",
          properties: {
            action: { type: "string", description: "Action: list, status, start, stop, restart, enable, disable, logs", enum: ["list", "status", "start", "stop", "restart", "enable", "disable", "logs"] },
            name: { type: "string", description: "Service name (e.g. nginx, docker, ssh)" },
            lines: { type: "string", description: "Number of log lines to return (for logs action, default: 100)" },
            since: { type: "string", description: "Show logs since timestamp (e.g. '1 hour ago', '2024-01-01')" },
          },
          required: ["action"],
        },
        async (args) => {
          const action = args.action as string;
          const name = args.name as string | undefined;
          const lines = args.lines ? parseInt(String(args.lines), 10) : undefined;
          const since = args.since as string | undefined;

          if (action === "list") {
            return rpc("service.list", {});
          }
          if (!name) throw new Error("name is required for this action");

          if (action === "logs") {
            return rpc("service.logs", { name, lines, since });
          }
          return rpc(`service.${action}`, { name });
        },
      );

      // ===== DOCKER MANAGEMENT =====

      ctx.registerTool(
        "docker_manage",
        `Manage Docker containers and compose stacks. Actions: ps, start, stop, restart, remove, logs, inspect, images, compose_up, compose_down, compose_ps.
Examples:
  docker_manage(action: "ps")
  docker_manage(action: "restart", id: "my-container")
  docker_manage(action: "compose_up", file: "/home/user/app/docker-compose.yml")`,
        {
          type: "object",
          properties: {
            action: { type: "string", description: "Action: ps, start, stop, restart, remove, logs, inspect, images, compose_up, compose_down, compose_ps", enum: ["ps", "start", "stop", "restart", "remove", "logs", "inspect", "images", "compose_up", "compose_down", "compose_ps"] },
            id: { type: "string", description: "Container ID or name (for container actions)" },
            file: { type: "string", description: "docker-compose.yml path (for compose actions)" },
            project: { type: "string", description: "Compose project name (optional)" },
            lines: { type: "string", description: "Number of log lines (default: 100)" },
            all: { type: "string", description: "Show all containers including stopped (true/false)" },
          },
          required: ["action"],
        },
        async (args) => {
          const action = args.action as string;

          switch (action) {
            case "ps":
              return rpc("docker.ps", { all: args.all === "true" });
            case "images":
              return rpc("docker.images", {});
            case "start":
            case "stop":
            case "restart":
            case "remove":
            case "inspect": {
              if (!args.id) throw new Error("id is required");
              return rpc(`docker.${action}`, { id: args.id });
            }
            case "logs": {
              if (!args.id) throw new Error("id is required");
              const lines = args.lines ? parseInt(String(args.lines), 10) : 100;
              return rpc("docker.logs", { id: args.id, lines });
            }
            case "compose_up": {
              if (!args.file) throw new Error("file is required");
              return rpc("docker.compose.up", { file: args.file, project: args.project });
            }
            case "compose_down": {
              if (!args.file) throw new Error("file is required");
              return rpc("docker.compose.down", { file: args.file, project: args.project });
            }
            case "compose_ps": {
              if (!args.file) throw new Error("file is required");
              return rpc("docker.compose.ps", { file: args.file, project: args.project });
            }
            default:
              throw new Error(`Unknown docker action: ${action}`);
          }
        },
      );

      // ===== NETWORK MANAGEMENT =====

      ctx.registerTool(
        "network_manage",
        `Manage network interfaces, connections, firewall, and DNS. Actions: interfaces, connections, firewall_list, firewall_allow, firewall_deny, dns_resolve, ping.
Examples:
  network_manage(action: "interfaces")
  network_manage(action: "firewall_allow", port: "80")
  network_manage(action: "ping", host: "google.com")`,
        {
          type: "object",
          properties: {
            action: { type: "string", description: "Action: interfaces, connections, firewall_list, firewall_allow, firewall_deny, dns_resolve, ping", enum: ["interfaces", "connections", "firewall_list", "firewall_allow", "firewall_deny", "dns_resolve", "ping"] },
            host: { type: "string", description: "Hostname or IP (for dns_resolve, ping)" },
            port: { type: "string", description: "Port number (for firewall rules)" },
            proto: { type: "string", description: "Protocol: tcp, udp (for firewall rules)" },
            from: { type: "string", description: "Source IP (for firewall_allow)" },
            state: { type: "string", description: "Connection state filter: listening, established, all" },
            type: { type: "string", description: "DNS record type: A, AAAA, MX, NS, etc." },
            count: { type: "string", description: "Ping count (default: 4)" },
          },
          required: ["action"],
        },
        async (args) => {
          const action = args.action as string;

          switch (action) {
            case "interfaces":
              return rpc("net.interfaces", {});
            case "connections":
              return rpc("net.connections", { state: args.state });
            case "firewall_list":
              return rpc("net.firewall.list", {});
            case "firewall_allow": {
              if (!args.port) throw new Error("port is required");
              return rpc("net.firewall.allow", { port: parseInt(String(args.port), 10), proto: args.proto, from: args.from });
            }
            case "firewall_deny": {
              if (!args.port) throw new Error("port is required");
              return rpc("net.firewall.deny", { port: parseInt(String(args.port), 10), proto: args.proto });
            }
            case "dns_resolve": {
              if (!args.host) throw new Error("host is required");
              return rpc("net.dns.resolve", { host: args.host, type: args.type });
            }
            case "ping": {
              if (!args.host) throw new Error("host is required");
              const count = args.count ? parseInt(String(args.count), 10) : 4;
              return rpc("net.ping", { host: args.host, count });
            }
            default:
              throw new Error(`Unknown network action: ${action}`);
          }
        },
      );

      // ===== PACKAGE MANAGEMENT (STRUCTURED) =====

      ctx.registerTool(
        "os_package_manage",
        `Manage system packages via apt. Actions: search, info, list, install, remove, update, upgradable.
Examples:
  os_package_manage(action: "search", query: "nginx")
  os_package_manage(action: "install", name: "htop")
  os_package_manage(action: "upgradable")`,
        {
          type: "object",
          properties: {
            action: { type: "string", description: "Action: search, info, list, install, remove, update, upgradable", enum: ["search", "info", "list", "install", "remove", "update", "upgradable"] },
            name: { type: "string", description: "Package name (for info, install, remove)" },
            query: { type: "string", description: "Search query (for search)" },
            filter: { type: "string", description: "Filter installed packages (for list)" },
            purge: { type: "string", description: "Remove config files too (true/false, for remove)" },
          },
          required: ["action"],
        },
        async (args) => {
          const action = args.action as string;

          switch (action) {
            case "search": {
              if (!args.query) throw new Error("query is required");
              return rpc("pkg.search", { query: args.query });
            }
            case "info": {
              if (!args.name) throw new Error("name is required");
              return rpc("pkg.info", { name: args.name });
            }
            case "list":
              return rpc("pkg.list", { filter: args.filter });
            case "install": {
              if (!args.name) throw new Error("name is required");
              return rpc("pkg.install", { name: args.name });
            }
            case "remove": {
              if (!args.name) throw new Error("name is required");
              return rpc("pkg.remove", { name: args.name, purge: args.purge === "true" });
            }
            case "update":
              return rpc("pkg.update", {});
            case "upgradable":
              return rpc("pkg.upgradable", {});
            default:
              throw new Error(`Unknown package action: ${action}`);
          }
        },
      );

      // ===== DISK MANAGEMENT =====

      ctx.registerTool(
        "disk_manage",
        `View disk usage, devices, and SMART health. Actions: usage, devices, smart.
Examples:
  disk_manage(action: "usage")
  disk_manage(action: "devices")
  disk_manage(action: "smart", device: "/dev/sda")`,
        {
          type: "object",
          properties: {
            action: { type: "string", description: "Action: usage, devices, smart", enum: ["usage", "devices", "smart"] },
            path: { type: "string", description: "Specific mount path (for usage)" },
            device: { type: "string", description: "Device path e.g. /dev/sda (for smart)" },
          },
          required: ["action"],
        },
        async (args) => {
          const action = args.action as string;

          switch (action) {
            case "usage":
              return rpc("disk.usage", { path: args.path });
            case "devices":
              return rpc("disk.devices", {});
            case "smart": {
              if (!args.device) throw new Error("device is required (e.g. /dev/sda)");
              return rpc("disk.smart", { device: args.device });
            }
            default:
              throw new Error(`Unknown disk action: ${action}`);
          }
        },
      );

      // ===== SYSTEM HEALTH =====

      ctx.registerTool(
        "system_health",
        `Get comprehensive system health report: CPU, memory, disk, load, uptime, and Tatya process status. Returns structured data from the tatyad watchdog.`,
        {
          type: "object",
          properties: {},
        },
        async () => rpc("monitor.health", {}),
      );

      const toolCount = 6;
      ctx.logger.info(`TatyaOS bridge: ${toolCount} structured system tools registered (socket: ${socketPath})`);

      // Register cleanup service
      ctx.registerService(
        "tatyaos-bridge",
        async () => { /* connection already established */ },
        async () => { client.disconnect(); },
      );
    },

    async deactivate() {
      client?.disconnect();
    },
  };
}
