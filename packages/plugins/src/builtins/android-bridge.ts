import type { PluginDefinition, PluginContext } from "@tatya/core";
import { AdbClient, registerAndroidTools } from "@tatya/android";

export interface AndroidBridgeOptions {
  /** Path to ADB binary. Defaults to "adb". */
  adbPath?: string;
  /** Auto-connect to this host on activation. */
  autoConnectHost?: string;
  /** Auto-connect port. Defaults to 5555. */
  autoConnectPort?: number;
  /** Default timeout for ADB commands in ms. */
  timeout?: number;
}

export function createAndroidBridgePlugin(opts: AndroidBridgeOptions = {}): PluginDefinition {
  let adb: AdbClient | undefined;

  return {
    id: "tatya-android-bridge",
    name: "Android Bridge",

    async activate(ctx: PluginContext) {
      adb = new AdbClient({
        adbPath: opts.adbPath,
        timeout: opts.timeout,
      });

      registerAndroidTools(adb, ctx.registerTool.bind(ctx));

      // Auto-connect if configured
      if (opts.autoConnectHost) {
        try {
          const result = await adb.connect(opts.autoConnectHost, opts.autoConnectPort);
          ctx.logger.info(`Android auto-connect: ${result}`);
        } catch (err) {
          ctx.logger.warn(`Android auto-connect failed: ${(err as Error).message}`);
        }
      }

      ctx.logger.info("Android Bridge tools registered (18 tools)");
    },

    async deactivate() {
      if (adb) {
        try {
          await adb.disconnect();
        } catch {
          // Ignore disconnect errors on shutdown
        }
        adb = undefined;
      }
    },
  };
}
