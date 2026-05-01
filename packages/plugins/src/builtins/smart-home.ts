import type { PluginDefinition, PluginContext } from "@tatya/core";

export interface SmartHomeOptions {
  haUrl: string;
  haToken: string;
  timeout?: number;
}

export function createSmartHomePlugin(options: SmartHomeOptions): PluginDefinition {
  const { haUrl, haToken } = options;
  const timeout = options.timeout ?? 10000;
  const baseUrl = haUrl.replace(/\/+$/, "");
  const headers = {
    "Authorization": `Bearer ${haToken}`,
    "Content-Type": "application/json",
  };

  return {
    id: "tatya-smart-home",
    name: "Smart Home",

    async activate(ctx: PluginContext) {
      ctx.registerTool(
        "ha_get_states",
        "Get the current states of all Home Assistant entities, or a specific entity.",
        {
          type: "object",
          properties: {
            entityId: { type: "string", description: "Entity ID (e.g. 'light.living_room'). Omit for all entities." },
            domain: { type: "string", description: "Filter by domain (e.g. 'light', 'switch', 'sensor')" },
          },
        },
        async (args) => {
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), timeout);
          try {
            const endpoint = args.entityId
              ? `${baseUrl}/api/states/${String(args.entityId)}`
              : `${baseUrl}/api/states`;
            const res = await fetch(endpoint, { headers, signal: controller.signal });
            clearTimeout(timeoutId);
            if (!res.ok) return JSON.stringify({ error: `HA returned ${res.status}: ${await res.text()}` });
            let data = await res.json() as unknown;

            if (!args.entityId && args.domain && Array.isArray(data)) {
              const domain = String(args.domain);
              data = (data as Array<{ entity_id: string }>).filter((e) => e.entity_id.startsWith(`${domain}.`));
            }

            if (Array.isArray(data)) {
              // Summarize to reduce token usage
              const entities = (data as Array<{ entity_id: string; state: string; attributes: Record<string, unknown> }>).map((e) => ({
                entityId: e.entity_id,
                state: e.state,
                friendlyName: e.attributes?.friendly_name,
              }));
              return JSON.stringify({ count: entities.length, entities });
            }

            return JSON.stringify(data);
          } catch (err) {
            clearTimeout(timeoutId);
            return JSON.stringify({ error: `HA request failed: ${(err as Error).message}` });
          }
        },
      );

      ctx.registerTool(
        "ha_call_service",
        "Call a Home Assistant service (e.g. turn on/off lights, lock doors, set thermostat).",
        {
          type: "object",
          properties: {
            domain: { type: "string", description: "Service domain (e.g. 'light', 'switch', 'climate')" },
            service: { type: "string", description: "Service name (e.g. 'turn_on', 'turn_off', 'toggle')" },
            entityId: { type: "string", description: "Target entity ID" },
            data: { type: "string", description: "Additional service data as JSON string (e.g. '{\"brightness\": 128}')" },
          },
          required: ["domain", "service", "entityId"],
        },
        async (args) => {
          const domain = String(args.domain);
          const service = String(args.service);
          const entityId = String(args.entityId);
          let serviceData: Record<string, unknown> = { entity_id: entityId };
          if (args.data) {
            try {
              const extra = JSON.parse(String(args.data)) as Record<string, unknown>;
              serviceData = { ...serviceData, ...extra };
            } catch {
              return JSON.stringify({ error: "Invalid JSON in data parameter" });
            }
          }

          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), timeout);
          try {
            const res = await fetch(`${baseUrl}/api/services/${domain}/${service}`, {
              method: "POST",
              headers,
              body: JSON.stringify(serviceData),
              signal: controller.signal,
            });
            clearTimeout(timeoutId);
            if (!res.ok) return JSON.stringify({ error: `HA returned ${res.status}: ${await res.text()}` });
            const result = await res.json() as unknown;
            return JSON.stringify({ success: true, domain, service, entityId, result });
          } catch (err) {
            clearTimeout(timeoutId);
            return JSON.stringify({ error: `HA service call failed: ${(err as Error).message}` });
          }
        },
      );

      ctx.registerTool(
        "ha_list_areas",
        "List Home Assistant areas/rooms from the configuration.",
        {
          type: "object",
          properties: {},
        },
        async () => {
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), timeout);
          try {
            const res = await fetch(`${baseUrl}/api/config`, { headers, signal: controller.signal });
            clearTimeout(timeoutId);
            if (!res.ok) return JSON.stringify({ error: `HA returned ${res.status}` });
            const config = await res.json() as Record<string, unknown>;
            return JSON.stringify({
              locationName: config.location_name,
              latitude: config.latitude,
              longitude: config.longitude,
              unitSystem: config.unit_system,
              version: config.version,
            });
          } catch (err) {
            clearTimeout(timeoutId);
            return JSON.stringify({ error: `HA config fetch failed: ${(err as Error).message}` });
          }
        },
      );

      ctx.registerTool(
        "ha_history",
        "Get the state history of a Home Assistant entity over a time period.",
        {
          type: "object",
          properties: {
            entityId: { type: "string", description: "Entity ID to get history for" },
            hours: { type: "number", description: "Number of hours of history (default 24)" },
          },
          required: ["entityId"],
        },
        async (args) => {
          const entityId = String(args.entityId);
          const hours = args.hours ? Number(args.hours) : 24;
          const startTime = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();

          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), timeout);
          try {
            const res = await fetch(
              `${baseUrl}/api/history/period/${startTime}?filter_entity_id=${encodeURIComponent(entityId)}&minimal_response`,
              { headers, signal: controller.signal },
            );
            clearTimeout(timeoutId);
            if (!res.ok) return JSON.stringify({ error: `HA returned ${res.status}` });
            const data = await res.json() as Array<Array<{ state: string; last_changed: string }>>;
            const history = data[0] ?? [];
            const entries = history.map((h) => ({
              state: h.state,
              changedAt: h.last_changed,
            }));
            return JSON.stringify({ entityId, hours, entries: entries.slice(-50) });
          } catch (err) {
            clearTimeout(timeoutId);
            return JSON.stringify({ error: `HA history failed: ${(err as Error).message}` });
          }
        },
      );

      ctx.logger.info("Smart home plugin activated (4 tools)");
    },
  };
}
