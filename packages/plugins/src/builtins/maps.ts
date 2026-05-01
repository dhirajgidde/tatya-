import type { PluginDefinition, PluginContext } from "@tatya/core";

export interface MapsOptions {
  userAgent?: string;
}

export function createMapsPlugin(options?: MapsOptions): PluginDefinition {
  const userAgent = options?.userAgent ?? "Tatya/1.0 (AI Assistant)";

  return {
    id: "tatya-maps",
    name: "Maps/Places",

    async activate(ctx: PluginContext) {
      ctx.registerTool(
        "geocode",
        "Convert an address or place name to latitude/longitude coordinates using OpenStreetMap Nominatim.",
        {
          type: "object",
          properties: {
            query: { type: "string", description: "Address or place name to geocode" },
            limit: { type: "number", description: "Max results (default 3)" },
          },
          required: ["query"],
        },
        async (args) => {
          const query = String(args.query);
          const limit = args.limit ? Number(args.limit) : 3;
          const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query)}&format=json&limit=${limit}&addressdetails=1`;
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 10000);
          try {
            const res = await fetch(url, {
              signal: controller.signal,
              headers: { "User-Agent": userAgent },
            });
            clearTimeout(timeoutId);
            const data = await res.json() as Array<{ lat: string; lon: string; display_name: string; type: string; address?: Record<string, string> }>;
            const results = data.map((r) => ({
              lat: Number(r.lat),
              lon: Number(r.lon),
              displayName: r.display_name,
              type: r.type,
            }));
            return JSON.stringify({ query, results });
          } catch (err) {
            clearTimeout(timeoutId);
            return JSON.stringify({ error: `Geocoding failed: ${(err as Error).message}` });
          }
        },
      );

      ctx.registerTool(
        "reverse_geocode",
        "Convert latitude/longitude coordinates to an address using OpenStreetMap Nominatim.",
        {
          type: "object",
          properties: {
            lat: { type: "number", description: "Latitude" },
            lon: { type: "number", description: "Longitude" },
          },
          required: ["lat", "lon"],
        },
        async (args) => {
          const lat = Number(args.lat);
          const lon = Number(args.lon);
          const url = `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=json&addressdetails=1`;
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 10000);
          try {
            const res = await fetch(url, {
              signal: controller.signal,
              headers: { "User-Agent": userAgent },
            });
            clearTimeout(timeoutId);
            const data = await res.json() as { display_name?: string; address?: Record<string, string>; error?: string };
            if (data.error) return JSON.stringify({ error: data.error });
            return JSON.stringify({
              lat,
              lon,
              displayName: data.display_name,
              address: data.address,
            });
          } catch (err) {
            clearTimeout(timeoutId);
            return JSON.stringify({ error: `Reverse geocoding failed: ${(err as Error).message}` });
          }
        },
      );

      ctx.registerTool(
        "search_places",
        "Search for places/points of interest near a location using OpenStreetMap Nominatim.",
        {
          type: "object",
          properties: {
            query: { type: "string", description: "Place type or name to search (e.g. 'restaurant', 'hospital', 'coffee shop')" },
            near: { type: "string", description: "Location name or 'lat,lon' to search near" },
            limit: { type: "number", description: "Max results (default 5)" },
          },
          required: ["query"],
        },
        async (args) => {
          const query = String(args.query);
          const limit = args.limit ? Number(args.limit) : 5;
          let searchQuery = query;
          if (args.near) searchQuery += ` near ${String(args.near)}`;

          const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(searchQuery)}&format=json&limit=${limit}&addressdetails=1`;
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 10000);
          try {
            const res = await fetch(url, {
              signal: controller.signal,
              headers: { "User-Agent": userAgent },
            });
            clearTimeout(timeoutId);
            const data = await res.json() as Array<{ lat: string; lon: string; display_name: string; type: string; class: string }>;
            const results = data.map((r) => ({
              lat: Number(r.lat),
              lon: Number(r.lon),
              displayName: r.display_name,
              type: r.type,
              category: r.class,
            }));
            return JSON.stringify({ query, count: results.length, places: results });
          } catch (err) {
            clearTimeout(timeoutId);
            return JSON.stringify({ error: `Place search failed: ${(err as Error).message}` });
          }
        },
      );

      ctx.registerTool(
        "get_directions",
        "Get driving directions between two points using OSRM (Open Source Routing Machine).",
        {
          type: "object",
          properties: {
            fromLat: { type: "number", description: "Start latitude" },
            fromLon: { type: "number", description: "Start longitude" },
            toLat: { type: "number", description: "End latitude" },
            toLon: { type: "number", description: "End longitude" },
            profile: { type: "string", description: "Routing profile: driving, walking, cycling", enum: ["driving", "walking", "cycling"] },
          },
          required: ["fromLat", "fromLon", "toLat", "toLon"],
        },
        async (args) => {
          const fromLat = Number(args.fromLat);
          const fromLon = Number(args.fromLon);
          const toLat = Number(args.toLat);
          const toLon = Number(args.toLon);
          const profile = args.profile ? String(args.profile) : "driving";

          const osrmProfile = profile === "walking" ? "foot" : profile === "cycling" ? "bike" : "car";
          const url = `https://router.project-osrm.org/route/v1/${osrmProfile}/${fromLon},${fromLat};${toLon},${toLat}?overview=false&steps=true`;
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 15000);
          try {
            const res = await fetch(url, {
              signal: controller.signal,
              headers: { "User-Agent": userAgent },
            });
            clearTimeout(timeoutId);
            const data = await res.json() as { code?: string; routes?: Array<{ distance: number; duration: number; legs: Array<{ steps: Array<{ maneuver: { type: string; modifier?: string }; name: string; distance: number; duration: number }> }> }> };
            if (data.code !== "Ok" || !data.routes?.length) {
              return JSON.stringify({ error: `Routing failed: ${data.code ?? "no routes"}` });
            }

            const route = data.routes[0];
            const distKm = (route.distance / 1000).toFixed(1);
            const durMin = Math.round(route.duration / 60);

            const steps = route.legs[0]?.steps.map((s) => ({
              instruction: `${s.maneuver.type}${s.maneuver.modifier ? ` ${s.maneuver.modifier}` : ""} on ${s.name || "unnamed road"}`,
              distance: `${(s.distance / 1000).toFixed(1)} km`,
              duration: `${Math.round(s.duration / 60)} min`,
            })) ?? [];

            return JSON.stringify({
              profile,
              totalDistance: `${distKm} km`,
              totalDuration: `${durMin} min`,
              steps,
            });
          } catch (err) {
            clearTimeout(timeoutId);
            return JSON.stringify({ error: `Directions request failed: ${(err as Error).message}` });
          }
        },
      );

      ctx.logger.info("Maps/Places plugin activated (4 tools)");
    },
  };
}
