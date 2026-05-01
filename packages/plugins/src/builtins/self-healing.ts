import type { PluginDefinition, PluginContext } from "@tatya/core";
import type { HealingStore } from "@tatya/memory";

export interface SelfHealingPluginOptions {
  healingStore: HealingStore;
}

export function createSelfHealingPlugin(options: SelfHealingPluginOptions): PluginDefinition {
  const { healingStore } = options;

  return {
    id: "tatya-self-healing",
    name: "Self Healing",

    async activate(ctx: PluginContext) {
      // approve_fix
      ctx.registerTool(
        "approve_fix",
        "Approve a proposed self-healing fix by its ID. The approved fix will be applied to resolve the detected issue.",
        {
          type: "object",
          properties: {
            id: { type: "string", description: "Healing event ID to approve" },
          },
          required: ["id"],
        },
        async (args) => {
          const id = String(args.id);

          try {
            const event = healingStore.get(id);
            if (!event) {
              return JSON.stringify({ error: `Healing event not found: ${id}` });
            }
            healingStore.approve(id);
            ctx.logger.info({ healingId: id }, "Healing fix approved");
            return JSON.stringify({
              approved: true,
              id,
              message: `Fix approved and applied for healing event ${id}.`,
            });
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            ctx.logger.error({ err, id }, "Failed to approve healing fix");
            return JSON.stringify({ error: `Failed to approve fix: ${msg}` });
          }
        },
      );

      // deny_fix
      ctx.registerTool(
        "deny_fix",
        "Deny a proposed self-healing fix by its ID. The fix will not be applied and the event will be marked as denied.",
        {
          type: "object",
          properties: {
            id: { type: "string", description: "Healing event ID to deny" },
          },
          required: ["id"],
        },
        async (args) => {
          const id = String(args.id);

          try {
            const event = healingStore.get(id);
            if (!event) {
              return JSON.stringify({ error: `Healing event not found: ${id}` });
            }
            healingStore.deny(id);
            ctx.logger.info({ healingId: id }, "Healing fix denied");
            return JSON.stringify({
              denied: true,
              id,
              message: `Fix denied for healing event ${id}.`,
            });
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            ctx.logger.error({ err, id }, "Failed to deny healing fix");
            return JSON.stringify({ error: `Failed to deny fix: ${msg}` });
          }
        },
      );

      // list_healing_events
      ctx.registerTool(
        "list_healing_events",
        "List recent self-healing events including detected issues, proposed fixes, and their approval status.",
        {
          type: "object",
          properties: {},
        },
        async () => {
          try {
            const events = healingStore.getRecent();
            if (events.length === 0) {
              return JSON.stringify({ count: 0, events: [] });
            }
            return JSON.stringify({
              count: events.length,
              events: events.map((e) => ({
                id: e.id,
                errorMessage: e.errorMessage,
                proposedFix: e.proposedFix,
                approved: e.approved,
                errorType: e.errorType,
                createdAt: e.createdAt,
                resolvedAt: e.resolvedAt ?? null,
              })),
            });
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            ctx.logger.error({ err }, "Failed to list healing events");
            return JSON.stringify({ error: `Failed to list healing events: ${msg}` });
          }
        },
      );

      ctx.logger.info("Self-healing plugin activated (3 tools)");
    },
  };
}
