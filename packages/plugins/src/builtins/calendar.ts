import type { PluginDefinition, PluginContext } from "@tatya/core";

export interface CalendarOptions {
  provider?: "caldav" | "google";
  caldav?: {
    serverUrl: string;
    username: string;
    password: string;
  };
  google?: {
    apiKey: string;
    calendarId?: string;
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function loadTsdav(): Promise<any> {
  return import("tsdav");
}

export function createCalendarPlugin(options: CalendarOptions): PluginDefinition {
  const provider = options.provider ?? (options.caldav ? "caldav" : "google");

  async function makeCaldavClient() {
    const tsdav = await loadTsdav();
    const DAVClient = tsdav.DAVClient ?? tsdav.default?.DAVClient;
    const client = new DAVClient({
      serverUrl: options.caldav!.serverUrl,
      credentials: {
        username: options.caldav!.username,
        password: options.caldav!.password,
      },
      authMethod: "Basic",
      defaultAccountType: "caldav",
    });
    await client.login();
    return client;
  }

  return {
    id: "tatya-calendar",
    name: "Calendar",

    async activate(ctx: PluginContext) {
      ctx.registerTool(
        "calendar_list_events",
        "List upcoming calendar events within a date range.",
        {
          type: "object",
          properties: {
            startDate: { type: "string", description: "Start date (YYYY-MM-DD or ISO). Defaults to today." },
            endDate: { type: "string", description: "End date (YYYY-MM-DD or ISO). Defaults to 7 days from now." },
            limit: { type: "number", description: "Max events to return (default 20)" },
          },
        },
        async (args) => {
          const now = new Date();
          const startDate = args.startDate ? new Date(String(args.startDate)) : now;
          const endDate = args.endDate ? new Date(String(args.endDate)) : new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
          const limit = args.limit ? Number(args.limit) : 20;

          if (provider === "google" && options.google) {
            const calId = encodeURIComponent(options.google.calendarId ?? "primary");
            const url = `https://www.googleapis.com/calendar/v3/calendars/${calId}/events?key=${options.google.apiKey}&timeMin=${startDate.toISOString()}&timeMax=${endDate.toISOString()}&maxResults=${limit}&singleEvents=true&orderBy=startTime`;
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 10000);
            try {
              const res = await fetch(url, { signal: controller.signal });
              clearTimeout(timeoutId);
              if (!res.ok) return JSON.stringify({ error: `Google Calendar returned ${res.status}: ${await res.text()}` });
              const data = await res.json() as { items?: Array<{ id: string; summary: string; start: { dateTime?: string; date?: string }; end: { dateTime?: string; date?: string }; location?: string; description?: string }> };
              const events = (data.items ?? []).map((e) => ({
                id: e.id,
                title: e.summary,
                start: e.start.dateTime ?? e.start.date,
                end: e.end.dateTime ?? e.end.date,
                location: e.location,
                description: e.description?.slice(0, 200),
              }));
              return JSON.stringify({ provider: "google", count: events.length, events });
            } catch (err) {
              clearTimeout(timeoutId);
              return JSON.stringify({ error: `Google Calendar failed: ${(err as Error).message}` });
            }
          }

          if (provider === "caldav" && options.caldav) {
            try {
              const client = await makeCaldavClient();

              const calendars = await client.fetchCalendars();
              if (!calendars.length) return JSON.stringify({ error: "No calendars found" });

              const calendarObjects = await client.fetchCalendarObjects({
                calendar: calendars[0],
                timeRange: {
                  start: startDate.toISOString(),
                  end: endDate.toISOString(),
                },
              });

              const events = calendarObjects.slice(0, limit).map((obj: { data?: string }) => {
                const data = obj.data ?? "";
                const summary = data.match(/SUMMARY:(.*)/)?.[1]?.trim() ?? "Untitled";
                const dtStart = data.match(/DTSTART[^:]*:(.*)/)?.[1]?.trim() ?? "";
                const dtEnd = data.match(/DTEND[^:]*:(.*)/)?.[1]?.trim() ?? "";
                const location = data.match(/LOCATION:(.*)/)?.[1]?.trim();
                const description = data.match(/DESCRIPTION:(.*)/)?.[1]?.trim()?.slice(0, 200);
                const uid = data.match(/UID:(.*)/)?.[1]?.trim() ?? "";
                return { id: uid, title: summary, start: dtStart, end: dtEnd, location, description };
              });

              return JSON.stringify({ provider: "caldav", count: events.length, events });
            } catch (err) {
              return JSON.stringify({ error: `CalDAV failed: ${(err as Error).message}` });
            }
          }

          return JSON.stringify({ error: "No calendar provider configured" });
        },
      );

      ctx.registerTool(
        "calendar_create_event",
        "Create a new calendar event.",
        {
          type: "object",
          properties: {
            title: { type: "string", description: "Event title" },
            start: { type: "string", description: "Start date/time (ISO 8601 format)" },
            end: { type: "string", description: "End date/time (ISO 8601 format)" },
            location: { type: "string", description: "Event location" },
            description: { type: "string", description: "Event description" },
          },
          required: ["title", "start", "end"],
        },
        async (args) => {
          const title = String(args.title);
          const start = String(args.start);
          const end = String(args.end);
          const location = args.location ? String(args.location) : undefined;
          const description = args.description ? String(args.description) : undefined;

          if (provider === "google" && options.google) {
            const calId = encodeURIComponent(options.google.calendarId ?? "primary");
            const url = `https://www.googleapis.com/calendar/v3/calendars/${calId}/events?key=${options.google.apiKey}`;
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 10000);
            try {
              const res = await fetch(url, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  summary: title,
                  start: { dateTime: start },
                  end: { dateTime: end },
                  location,
                  description,
                }),
                signal: controller.signal,
              });
              clearTimeout(timeoutId);
              if (!res.ok) return JSON.stringify({ error: `Google Calendar returned ${res.status}: ${await res.text()}` });
              const event = await res.json() as { id: string; htmlLink: string };
              return JSON.stringify({ created: { id: event.id, title, start, end, link: event.htmlLink } });
            } catch (err) {
              clearTimeout(timeoutId);
              return JSON.stringify({ error: `Google Calendar failed: ${(err as Error).message}` });
            }
          }

          if (provider === "caldav" && options.caldav) {
            try {
              const client = await makeCaldavClient();

              const calendars = await client.fetchCalendars();
              if (!calendars.length) return JSON.stringify({ error: "No calendars found" });

              const uid = `tatya-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@tatya`;
              const dtStart = new Date(start).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
              const dtEnd = new Date(end).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

              const icalData = [
                "BEGIN:VCALENDAR",
                "VERSION:2.0",
                "PRODID:-//Tatya//Calendar//EN",
                "BEGIN:VEVENT",
                `UID:${uid}`,
                `DTSTART:${dtStart}`,
                `DTEND:${dtEnd}`,
                `SUMMARY:${title}`,
                ...(location ? [`LOCATION:${location}`] : []),
                ...(description ? [`DESCRIPTION:${description}`] : []),
                "END:VEVENT",
                "END:VCALENDAR",
              ].join("\r\n");

              await client.createCalendarObject({
                calendar: calendars[0],
                filename: `${uid}.ics`,
                iCalString: icalData,
              });

              return JSON.stringify({ created: { id: uid, title, start, end, location } });
            } catch (err) {
              return JSON.stringify({ error: `CalDAV create failed: ${(err as Error).message}` });
            }
          }

          return JSON.stringify({ error: "No calendar provider configured" });
        },
      );

      ctx.registerTool(
        "calendar_update_event",
        "Update an existing calendar event.",
        {
          type: "object",
          properties: {
            eventId: { type: "string", description: "Event ID to update" },
            title: { type: "string", description: "New title" },
            start: { type: "string", description: "New start date/time (ISO 8601)" },
            end: { type: "string", description: "New end date/time (ISO 8601)" },
            location: { type: "string", description: "New location" },
            description: { type: "string", description: "New description" },
          },
          required: ["eventId"],
        },
        async (args) => {
          const eventId = String(args.eventId);

          if (provider === "google" && options.google) {
            const calId = encodeURIComponent(options.google.calendarId ?? "primary");
            const url = `https://www.googleapis.com/calendar/v3/calendars/${calId}/events/${encodeURIComponent(eventId)}?key=${options.google.apiKey}`;
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 10000);
            try {
              const getRes = await fetch(url, { signal: controller.signal });
              if (!getRes.ok) {
                clearTimeout(timeoutId);
                return JSON.stringify({ error: `Event not found: ${getRes.status}` });
              }
              const existing = await getRes.json() as Record<string, unknown>;

              if (args.title) existing.summary = String(args.title);
              if (args.start) existing.start = { dateTime: String(args.start) };
              if (args.end) existing.end = { dateTime: String(args.end) };
              if (args.location !== undefined) existing.location = args.location ? String(args.location) : undefined;
              if (args.description !== undefined) existing.description = args.description ? String(args.description) : undefined;

              const putRes = await fetch(url, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(existing),
                signal: controller.signal,
              });
              clearTimeout(timeoutId);
              if (!putRes.ok) return JSON.stringify({ error: `Update failed: ${putRes.status}` });
              return JSON.stringify({ updated: { eventId, title: existing.summary } });
            } catch (err) {
              clearTimeout(timeoutId);
              return JSON.stringify({ error: `Google Calendar update failed: ${(err as Error).message}` });
            }
          }

          if (provider === "caldav") {
            return JSON.stringify({ error: "CalDAV event update: use calendar_delete_event + calendar_create_event as a workaround" });
          }

          return JSON.stringify({ error: "No calendar provider configured" });
        },
      );

      ctx.registerTool(
        "calendar_delete_event",
        "Delete a calendar event by ID.",
        {
          type: "object",
          properties: {
            eventId: { type: "string", description: "Event ID to delete" },
          },
          required: ["eventId"],
        },
        async (args) => {
          const eventId = String(args.eventId);

          if (provider === "google" && options.google) {
            const calId = encodeURIComponent(options.google.calendarId ?? "primary");
            const url = `https://www.googleapis.com/calendar/v3/calendars/${calId}/events/${encodeURIComponent(eventId)}?key=${options.google.apiKey}`;
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 10000);
            try {
              const res = await fetch(url, { method: "DELETE", signal: controller.signal });
              clearTimeout(timeoutId);
              if (!res.ok && res.status !== 204) return JSON.stringify({ error: `Delete failed: ${res.status}` });
              return JSON.stringify({ deleted: eventId });
            } catch (err) {
              clearTimeout(timeoutId);
              return JSON.stringify({ error: `Google Calendar delete failed: ${(err as Error).message}` });
            }
          }

          if (provider === "caldav" && options.caldav) {
            try {
              const client = await makeCaldavClient();

              const calendars = await client.fetchCalendars();
              if (!calendars.length) return JSON.stringify({ error: "No calendars found" });

              const objects = await client.fetchCalendarObjects({ calendar: calendars[0] });
              const target = objects.find((o: { data?: string }) => (o.data ?? "").includes(`UID:${eventId}`));
              if (!target) return JSON.stringify({ error: `Event not found: ${eventId}` });

              await client.deleteCalendarObject({ calendarObject: target });
              return JSON.stringify({ deleted: eventId });
            } catch (err) {
              return JSON.stringify({ error: `CalDAV delete failed: ${(err as Error).message}` });
            }
          }

          return JSON.stringify({ error: "No calendar provider configured" });
        },
      );

      ctx.logger.info("Calendar plugin activated (4 tools)");
    },
  };
}
