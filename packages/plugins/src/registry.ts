import { createLogger, type PluginDefinition, type PluginContext, type PluginHook, type TatyaConfig, type ToolSchema } from "@tatya/core";

const log = createLogger("plugins");

type HookHandler = (data: unknown) => Promise<unknown>;

export interface RegisteredTool {
  name: string;
  description: string;
  schema?: ToolSchema;
  handler: (args: Record<string, unknown>) => Promise<string>;
}

export interface RegisteredCommand {
  name: string;
  description: string;
  handler: (args: string[]) => Promise<string>;
}

export interface RegisteredService {
  name: string;
  pluginId: string;
  start: () => Promise<void>;
  stop: () => Promise<void>;
  running: boolean;
}

export interface RegisteredHttpRoute {
  method: string;
  path: string;
  handler: (req: unknown, res: unknown) => Promise<void>;
}

export interface RegisteredGatewayMethod {
  method: string;
  handler: (params: Record<string, unknown>, clientId: string) => Promise<unknown>;
}

export class PluginRegistry {
  private plugins = new Map<string, PluginDefinition>();
  private hooks = new Map<string, HookHandler[]>();
  private tools = new Map<string, RegisteredTool>();
  private commands = new Map<string, RegisteredCommand>();
  private services = new Map<string, RegisteredService>();
  private httpRoutes: RegisteredHttpRoute[] = [];
  private gatewayMethods = new Map<string, RegisteredGatewayMethod>();

  constructor(private config: TatyaConfig) {}

  async load(plugin: PluginDefinition): Promise<void> {
    if (this.plugins.has(plugin.id)) {
      log.warn({ id: plugin.id }, "Plugin already loaded");
      return;
    }

    const ctx: PluginContext = {
      config: this.config,
      logger: createLogger(`plugin:${plugin.id}`),
      registerTool: (name, description, schemaOrHandler, handler?) => {
        let schema: ToolSchema | undefined;
        let resolvedHandler: (args: Record<string, unknown>) => Promise<string>;

        if (typeof schemaOrHandler === "function") {
          // Backward compatible: registerTool(name, desc, handler)
          resolvedHandler = schemaOrHandler;
        } else {
          schema = schemaOrHandler;
          resolvedHandler = handler!;
        }

        this.tools.set(name, { name, description, schema, handler: resolvedHandler });
        log.debug({ plugin: plugin.id, tool: name }, "Tool registered");
      },
      registerHook: (hook, handler) => {
        const handlers = this.hooks.get(hook) ?? [];
        handlers.push(handler);
        this.hooks.set(hook, handlers);
      },
      registerCommand: (name, description, handler) => {
        this.commands.set(name, { name, description, handler });
        log.debug({ plugin: plugin.id, command: name }, "Command registered");
      },
      registerGatewayMethod: (method, handler) => {
        this.gatewayMethods.set(method, { method, handler });
        log.debug({ plugin: plugin.id, method }, "Gateway method registered");
      },
      registerService: (name, start, stop) => {
        this.services.set(name, { name, pluginId: plugin.id, start, stop, running: false });
        log.debug({ plugin: plugin.id, service: name }, "Service registered");
      },
      registerHttpRoute: (method, path, handler) => {
        this.httpRoutes.push({ method, path, handler });
        log.debug({ plugin: plugin.id, method, path }, "HTTP route registered");
      },
    };

    await plugin.activate(ctx);
    this.plugins.set(plugin.id, plugin);
    log.debug({ id: plugin.id, name: plugin.name }, "Plugin loaded");
  }

  async unload(id: string): Promise<void> {
    const plugin = this.plugins.get(id);
    if (!plugin) return;
    await plugin.deactivate?.();
    this.plugins.delete(id);
    log.debug({ id }, "Plugin unloaded");
  }

  async run(hook: string, data: unknown): Promise<unknown> {
    const handlers = this.hooks.get(hook) ?? [];
    let result: unknown = data;
    for (const handler of handlers) {
      result = await handler(result);
    }
    return result;
  }

  getTool(name: string): RegisteredTool | undefined {
    return this.tools.get(name);
  }

  listTools(): RegisteredTool[] {
    return [...this.tools.values()];
  }

  getCommand(name: string): RegisteredCommand | undefined {
    return this.commands.get(name);
  }

  listCommands(): RegisteredCommand[] {
    return [...this.commands.values()];
  }

  listHttpRoutes(): RegisteredHttpRoute[] {
    return [...this.httpRoutes];
  }

  listGatewayMethods(): RegisteredGatewayMethod[] {
    return [...this.gatewayMethods.values()];
  }

  listPlugins(): PluginDefinition[] {
    return [...this.plugins.values()];
  }

  async startServices(): Promise<void> {
    for (const service of this.services.values()) {
      if (!service.running) {
        try {
          await service.start();
          service.running = true;
          log.debug({ service: service.name }, "Service started");
        } catch (err) {
          log.error({ err, service: service.name }, "Service failed to start");
        }
      }
    }
  }

  async stopServices(): Promise<void> {
    for (const service of this.services.values()) {
      if (service.running) {
        try {
          await service.stop();
          service.running = false;
          log.debug({ service: service.name }, "Service stopped");
        } catch (err) {
          log.error({ err, service: service.name }, "Service failed to stop");
        }
      }
    }
  }

  async unloadAll(): Promise<void> {
    for (const id of [...this.plugins.keys()]) {
      await this.unload(id);
    }
  }
}
