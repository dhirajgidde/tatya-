import { createServer, type Server as HttpServer, type IncomingMessage, type ServerResponse } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { join, extname } from "node:path";
import { WebSocketServer, type WebSocket } from "ws";
import { createLogger, generateId } from "@tatya/core";
import { RateLimiter, type RateLimiterConfig } from "./rate-limit.js";

const log = createLogger("gateway");

const HTTP_TIMEOUT_MS = 120_000; // 2 minutes for HTTP requests
const RPC_TIMEOUT_MS = 90_000; // 90 seconds for RPC calls
const WS_HEARTBEAT_MS = 30_000; // 30 second WebSocket heartbeat

export interface RpcHandler {
  (params: Record<string, unknown>, clientId: string): Promise<unknown>;
}

export interface GatewayOptions {
  port: number;
  host: string;
  staticDir?: string;
  rateLimiting?: RateLimiterConfig;
}

interface HttpRouteEntry {
  method: string;
  path: string;
  handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>;
}

export class Gateway {
  private httpServer: HttpServer;
  private wss: WebSocketServer;
  private clients = new Map<string, WebSocket>();
  private userIdMap = new Map<string, string>(); // clientId → stable userId
  private rpcHandlers = new Map<string, RpcHandler>();
  private httpRoutes: HttpRouteEntry[] = [];
  private broadcastBuffer: Array<{ event: string; data: unknown }> = [];
  private broadcastTimer: ReturnType<typeof setTimeout> | null = null;
  private rateLimiter: RateLimiter | null = null;
  private disconnectHandlers: Array<(clientId: string) => void> = [];

  constructor(private options: GatewayOptions) {
    this.httpServer = createServer(this.handleHttp.bind(this));
    this.wss = new WebSocketServer({ server: this.httpServer });
    this.wss.on("connection", this.handleWsConnection.bind(this));
    if (options.rateLimiting) {
      this.rateLimiter = new RateLimiter(options.rateLimiting);
    }

    // Built-in RPC: identify — maps ephemeral clientId to stable userId
    this.registerRpc("identify", async (params, clientId) => {
      const userId = params.userId as string;
      if (userId && typeof userId === "string") {
        this.userIdMap.set(clientId, userId);
        log.info({ clientId, userId }, "Client identified");
      }
      return { status: "ok" };
    });
  }

  registerRpc(method: string, handler: RpcHandler): void {
    this.rpcHandlers.set(method, handler);
  }

  registerHttpRoute(method: string, path: string, handler: (req: unknown, res: unknown) => Promise<void>): void {
    this.httpRoutes.push({
      method: method.toUpperCase(),
      path,
      handler: handler as (req: IncomingMessage, res: ServerResponse) => Promise<void>,
    });
  }

  private setCorsHeaders(res: ServerResponse): void {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
    res.setHeader("Access-Control-Max-Age", "86400");
    res.setHeader("X-Content-Type-Options", "nosniff");
  }

  private handleHttp(req: IncomingMessage, res: ServerResponse): void {
    this.setCorsHeaders(res);

    // Handle CORS preflight
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.url === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "ok", uptime: process.uptime() }));
      return;
    }

    if (req.url === "/api/status") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        clients: this.clients.size,
        uptime: process.uptime(),
      }));
      return;
    }

    // Rate limiting for API routes
    if (this.rateLimiter && req.url?.startsWith("/api/")) {
      const clientIp = req.socket.remoteAddress ?? "unknown";
      const result = this.rateLimiter.check(clientIp);
      if (!result.allowed) {
        const retryAfter = Math.ceil((result.retryAfterMs ?? 1000) / 1000);
        res.writeHead(429, {
          "Content-Type": "application/json",
          "Retry-After": String(retryAfter),
        });
        res.end(JSON.stringify({ error: "Too many requests", retryAfter }));
        return;
      }
    }

    // Check plugin HTTP routes
    const route = this.httpRoutes.find(
      (r) => r.method === (req.method ?? "GET").toUpperCase() && req.url?.startsWith(r.path),
    );
    if (route) {
      route.handler(req, res).catch((err) => {
        log.error({ err, path: route.path }, "Plugin HTTP route error");
        res.writeHead(500);
        res.end("Internal Server Error");
      });
      return;
    }

    // Serve static files from staticDir if configured
    if (this.options.staticDir && req.method === "GET" && !req.url?.startsWith("/api/")) {
      const urlPath = req.url === "/" ? "/index.html" : req.url ?? "/index.html";
      const filePath = join(this.options.staticDir, urlPath.split("?")[0]);
      if (existsSync(filePath)) {
        const mimeTypes: Record<string, string> = {
          ".html": "text/html",
          ".js": "application/javascript",
          ".css": "text/css",
          ".json": "application/json",
          ".png": "image/png",
          ".svg": "image/svg+xml",
          ".ico": "image/x-icon",
        };
        const ext = extname(filePath);
        const contentType = mimeTypes[ext] ?? "application/octet-stream";
        res.writeHead(200, { "Content-Type": contentType });
        res.end(readFileSync(filePath));
        return;
      }
    }

    res.writeHead(404);
    res.end("Not Found");
  }

  private handleWsConnection(ws: WebSocket): void {
    const clientId = generateId();
    this.clients.set(clientId, ws);
    (ws as unknown as { isAlive?: boolean }).isAlive = true;
    ws.on("pong", () => { (ws as unknown as { isAlive?: boolean }).isAlive = true; });
    log.info({ clientId }, "WS client connected");

    ws.on("message", async (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.jsonrpc === "2.0" && msg.method) {
          await this.handleRpc(ws, msg, clientId);
        }
      } catch (err) {
        log.warn({ err }, "Invalid WS message");
      }
    });

    ws.on("close", () => {
      this.clients.delete(clientId);
      this.userIdMap.delete(clientId);
      for (const handler of this.disconnectHandlers) handler(clientId);
      log.info({ clientId }, "WS client disconnected");
    });

    ws.send(JSON.stringify({ type: "connected", clientId }));
  }

  private async handleRpc(
    ws: WebSocket,
    msg: { id?: string | number; method: string; params?: Record<string, unknown> },
    clientId: string,
  ): Promise<void> {
    // Rate limiting for RPC calls
    if (this.rateLimiter) {
      const result = this.rateLimiter.check(clientId);
      if (!result.allowed) {
        ws.send(JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          error: { code: 429, message: "Rate limit exceeded. Try again later." },
        }));
        return;
      }
    }

    const handler = this.rpcHandlers.get(msg.method);
    if (!handler) {
      ws.send(JSON.stringify({
        jsonrpc: "2.0",
        id: msg.id,
        error: { code: -32601, message: `Method not found: ${msg.method}` },
      }));
      return;
    }

    try {
      const result = await Promise.race([
        handler(msg.params ?? {}, clientId),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("RPC call timed out")), RPC_TIMEOUT_MS),
        ),
      ]);
      ws.send(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result }));
    } catch (err) {
      const errorMsg = (err as Error).message;
      // Sanitize error — don't leak file paths or internals to clients
      const safeMsg = errorMsg.includes("/") || errorMsg.includes("\\")
        ? "Internal server error"
        : errorMsg;
      ws.send(JSON.stringify({
        jsonrpc: "2.0",
        id: msg.id,
        error: { code: -32000, message: safeMsg },
      }));
      log.error({ err, method: msg.method, clientId }, "RPC handler error");
    }
  }

  broadcast(event: string, data: unknown): void {
    this.broadcastBuffer.push({ event, data });
    if (!this.broadcastTimer) {
      this.broadcastTimer = setTimeout(() => this.flushBroadcast(), 150);
    }
  }

  private flushBroadcast(): void {
    this.broadcastTimer = null;
    const msgs = this.broadcastBuffer.splice(0);
    const payload = JSON.stringify({ type: "broadcast", events: msgs });
    for (const ws of this.clients.values()) {
      if (ws.readyState === ws.OPEN) {
        ws.send(payload);
      }
    }
  }

  sendTo(id: string, data: unknown): void {
    // Direct clientId lookup (fast path)
    let ws = this.clients.get(id);
    // Fallback: id may be a stable userId — reverse-lookup the clientId
    if (!ws) {
      for (const [clientId, userId] of this.userIdMap) {
        if (userId === id) {
          ws = this.clients.get(clientId);
          if (ws) break;
        }
      }
    }
    if (ws && ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify(data));
    }
  }

  streamChunk(clientId: string, chunk: string, sessionKey?: string): void {
    this.sendTo(clientId, { type: "stream:chunk", chunk, sessionKey });
  }

  getClientIds(): string[] {
    return [...this.clients.keys()];
  }

  /** Resolve stable userId for a WebSocket client (falls back to clientId) */
  getUserId(clientId: string): string {
    return this.userIdMap.get(clientId) ?? clientId;
  }

  onClientDisconnect(handler: (clientId: string) => void): void {
    this.disconnectHandlers.push(handler);
  }

  private _heartbeatInterval?: ReturnType<typeof setInterval>;

  async start(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.httpServer.once("error", reject);
      this.httpServer.listen(this.options.port, this.options.host, () => {
        this.httpServer.removeListener("error", reject);
        // Set server-level timeouts for slow clients / external network
        this.httpServer.setTimeout(HTTP_TIMEOUT_MS);
        this.httpServer.keepAliveTimeout = 65_000; // Slightly above typical LB idle timeout (60s)
        this.httpServer.headersTimeout = 66_000;
        log.info({ port: this.options.port, host: this.options.host }, "Gateway started");
        resolve();
      });
    });

    // WebSocket ping/pong keepalive to detect dead connections
    this._heartbeatInterval = setInterval(() => {
      for (const [clientId, ws] of this.clients) {
        if ((ws as unknown as { isAlive?: boolean }).isAlive === false) {
          log.info({ clientId }, "WS client failed heartbeat, terminating");
          ws.terminate();
          this.clients.delete(clientId);
          continue;
        }
        (ws as unknown as { isAlive?: boolean }).isAlive = false;
        ws.ping();
      }
    }, WS_HEARTBEAT_MS);
  }

  async stop(): Promise<void> {
    if (this._heartbeatInterval) clearInterval(this._heartbeatInterval);
    if (this.broadcastTimer) clearTimeout(this.broadcastTimer);
    for (const ws of this.clients.values()) ws.close();
    this.wss.close();
    return new Promise((resolve) => {
      this.httpServer.close(() => {
        log.info("Gateway stopped");
        resolve();
      });
    });
  }
}
