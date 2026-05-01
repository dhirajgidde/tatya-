import type { PluginDefinition, PluginContext } from "@tatya/core";
import { PageSession, registerBrowserTools } from "@tatya/browser";

export function createBrowserToolsPlugin(): PluginDefinition {
  let session: PageSession | undefined;

  return {
    id: "tatya-browser-tools",
    name: "Browser Tools",

    async activate(ctx: PluginContext) {
      session = new PageSession({ headless: true });
      registerBrowserTools(session, ctx.registerTool.bind(ctx));
      ctx.logger.info("Browser tools registered");
    },

    async deactivate() {
      if (session?.isActive) {
        await session.close();
      }
    },
  };
}
