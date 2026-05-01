import type { PluginDefinition, PluginContext } from "@tatya/core";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname } from "node:path";

export interface DailyBriefingOptions {
  channelSender: (channelId: string, to: string, message: string) => Promise<void>;
}

interface BriefingConfig {
  id: string;
  time: string;
  channelId: string;
  to: string;
  topics: string[];
  weatherCity: string;
  timezone: string;
  enabled: boolean;
  lastSentDate: string;
  createdAt: string;
}

interface BriefingData {
  briefings: BriefingConfig[];
}

const DATA_PATH = "./data/briefings.json";

const QUOTES = [
  "The only way to do great work is to love what you do. — Steve Jobs",
  "In the middle of difficulty lies opportunity. — Albert Einstein",
  "It does not matter how slowly you go as long as you do not stop. — Confucius",
  "The best time to plant a tree was 20 years ago. The second best time is now. — Chinese Proverb",
  "Believe you can and you're halfway there. — Theodore Roosevelt",
  "The future belongs to those who believe in the beauty of their dreams. — Eleanor Roosevelt",
  "Success is not final, failure is not fatal: it is the courage to continue that counts. — Winston Churchill",
  "What you get by achieving your goals is not as important as what you become by achieving your goals. — Zig Ziglar",
  "Strive not to be a success, but rather to be of value. — Albert Einstein",
  "The mind is everything. What you think you become. — Buddha",
  "An unexamined life is not worth living. — Socrates",
  "Happiness is not something ready made. It comes from your own actions. — Dalai Lama",
  "The only impossible journey is the one you never begin. — Tony Robbins",
  "Life is what happens when you're busy making other plans. — John Lennon",
  "You miss 100% of the shots you don't take. — Wayne Gretzky",
  "Whether you think you can or you think you can't, you're right. — Henry Ford",
  "I have not failed. I've just found 10,000 ways that won't work. — Thomas Edison",
  "The secret of getting ahead is getting started. — Mark Twain",
  "Do what you can, with what you have, where you are. — Theodore Roosevelt",
  "Everything you've ever wanted is on the other side of fear. — George Addair",
  "Act as if what you do makes a difference. It does. — William James",
  "The best revenge is massive success. — Frank Sinatra",
  "Well done is better than well said. — Benjamin Franklin",
  "If you want to lift yourself up, lift up someone else. — Booker T. Washington",
  "Creativity is intelligence having fun. — Albert Einstein",
  "Quality is not an act, it is a habit. — Aristotle",
  "You are never too old to set another goal or to dream a new dream. — C.S. Lewis",
  "The only limit to our realization of tomorrow is our doubts of today. — Franklin D. Roosevelt",
  "Keep your face always toward the sunshine—and shadows will fall behind you. — Walt Whitman",
  "It is during our darkest moments that we must focus to see the light. — Aristotle",
];

function loadData(): BriefingData {
  if (!existsSync(DATA_PATH)) return { briefings: [] };
  try {
    return JSON.parse(readFileSync(DATA_PATH, "utf-8"));
  } catch {
    return { briefings: [] };
  }
}

function saveData(data: BriefingData): void {
  mkdirSync(dirname(DATA_PATH), { recursive: true });
  writeFileSync(DATA_PATH, JSON.stringify(data, null, 2));
}

function getDailyQuote(): string {
  const dayOfYear = Math.floor(
    (Date.now() - new Date(new Date().getFullYear(), 0, 0).getTime()) / (1000 * 60 * 60 * 24),
  );
  return QUOTES[dayOfYear % QUOTES.length];
}

async function fetchWeather(city: string): Promise<string> {
  try {
    const res = await fetch(`https://wttr.in/${encodeURIComponent(city)}?format=j1`);
    if (!res.ok) return `Weather data unavailable for ${city}`;
    const data = await res.json();
    const current = (data as Record<string, unknown>).current_condition as Record<string, unknown>[];
    if (!current || !current[0]) return `Weather data unavailable for ${city}`;
    const c = current[0] as Record<string, unknown>;
    const desc = (c.weatherDesc as Record<string, unknown>[])?.[0]?.value ?? "Unknown";
    const tempC = c.temp_C;
    const tempF = c.temp_F;
    const humidity = c.humidity;
    const feelsLikeC = c.FeelsLikeC;
    return `${city}: ${desc}, ${tempC}°C (${tempF}°F), feels like ${feelsLikeC}°C, humidity ${humidity}%`;
  } catch {
    return `Weather data unavailable for ${city}`;
  }
}

function getFormattedDate(timezone: string): string {
  const now = new Date();
  try {
    return now.toLocaleDateString("en-US", {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
      timeZone: timezone || "UTC",
    });
  } catch {
    return now.toLocaleDateString("en-US", {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
    });
  }
}

async function buildBriefing(config: BriefingConfig): Promise<string> {
  const topics = config.topics.length > 0 ? config.topics : ["date", "weather", "quote"];
  const sections: string[] = [];

  sections.push("Good morning! Here's your daily briefing:\n");

  for (const topic of topics) {
    switch (topic) {
      case "date":
        sections.push(`📅 ${getFormattedDate(config.timezone)}`);
        break;
      case "weather":
        if (config.weatherCity) {
          sections.push(`🌤 ${await fetchWeather(config.weatherCity)}`);
        }
        break;
      case "quote":
        sections.push(`💬 ${getDailyQuote()}`);
        break;
    }
  }

  return sections.join("\n");
}

export function createDailyBriefingPlugin(options: DailyBriefingOptions): PluginDefinition {
  let checkerInterval: ReturnType<typeof setInterval> | undefined;

  return {
    id: "tatya-daily-briefing",
    name: "Smart Daily Briefing",

    async activate(ctx: PluginContext) {
      // setup_briefing
      ctx.registerTool(
        "setup_briefing",
        "Configure a daily briefing with time, channel, topics, and optional weather city.",
        {
          type: "object",
          properties: {
            time: { type: "string", description: "Time to send briefing (HH:MM, 24h format)" },
            channelId: { type: "string", description: "Channel to send briefing via" },
            to: { type: "string", description: "Recipient identifier" },
            topics: { type: "string", description: "Comma-separated topics: date, weather, quote" },
            weatherCity: { type: "string", description: "City for weather info" },
            timezone: { type: "string", description: "Timezone (e.g. America/New_York). Default: UTC" },
            enabled: { type: "string", description: "Enable briefing (true/false). Default: true" },
          },
          required: ["time", "channelId", "to"],
        },
        async (args) => {
          const data = loadData();
          // Update existing or create new
          const existingIdx = data.briefings.findIndex((b) => b.to === String(args.to));
          const briefing: BriefingConfig = {
            id: existingIdx >= 0 ? data.briefings[existingIdx].id : `brief-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            time: String(args.time),
            channelId: String(args.channelId),
            to: String(args.to),
            topics: args.topics ? String(args.topics).split(",").map((s) => s.trim()) : ["date", "weather", "quote"],
            weatherCity: args.weatherCity ? String(args.weatherCity) : "",
            timezone: args.timezone ? String(args.timezone) : "UTC",
            enabled: args.enabled !== undefined ? String(args.enabled) !== "false" : true,
            lastSentDate: existingIdx >= 0 ? data.briefings[existingIdx].lastSentDate : "",
            createdAt: existingIdx >= 0 ? data.briefings[existingIdx].createdAt : new Date().toISOString(),
          };
          if (existingIdx >= 0) {
            data.briefings[existingIdx] = briefing;
          } else {
            data.briefings.push(briefing);
          }
          saveData(data);
          return JSON.stringify({ configured: briefing });
        },
      );

      // get_briefing_now
      ctx.registerTool(
        "get_briefing_now",
        "Trigger an immediate briefing for a recipient or generate a default briefing.",
        {
          type: "object",
          properties: {
            to: { type: "string", description: "Recipient to send briefing to (uses their config if exists)" },
          },
        },
        async (args) => {
          const data = loadData();
          let config: BriefingConfig | undefined;
          if (args.to) {
            config = data.briefings.find((b) => b.to === String(args.to));
          }
          if (!config) {
            config = {
              id: "immediate",
              time: "00:00",
              channelId: "",
              to: args.to ? String(args.to) : "",
              topics: ["date", "weather", "quote"],
              weatherCity: "",
              timezone: "UTC",
              enabled: true,
              lastSentDate: "",
              createdAt: new Date().toISOString(),
            };
          }
          const briefing = await buildBriefing(config);

          // If we have a channel, send it
          if (config.channelId && config.to) {
            await options.channelSender(config.channelId, config.to, briefing);
            return JSON.stringify({ sent: true, briefing });
          }

          return JSON.stringify({ briefing });
        },
      );

      // list_briefings
      ctx.registerTool(
        "list_briefings",
        "List all configured daily briefings.",
        {
          type: "object",
          properties: {},
        },
        async () => {
          const data = loadData();
          return JSON.stringify({ count: data.briefings.length, briefings: data.briefings });
        },
      );

      // remove_briefing
      ctx.registerTool(
        "remove_briefing",
        "Remove a daily briefing configuration by recipient.",
        {
          type: "object",
          properties: {
            to: { type: "string", description: "Recipient whose briefing to remove" },
          },
          required: ["to"],
        },
        async (args) => {
          const data = loadData();
          const to = String(args.to);
          const idx = data.briefings.findIndex((b) => b.to === to);
          if (idx === -1) return JSON.stringify({ error: `No briefing found for: ${to}` });
          const removed = data.briefings.splice(idx, 1)[0];
          saveData(data);
          return JSON.stringify({ removed });
        },
      );

      // Service: daily-briefing-checker
      ctx.registerService(
        "daily-briefing-checker",
        async () => {
          checkerInterval = setInterval(async () => {
            const data = loadData();
            const today = new Date().toISOString().slice(0, 10);

            for (const briefing of data.briefings) {
              if (!briefing.enabled) continue;
              if (briefing.lastSentDate === today) continue;

              // Check if it's time
              const now = new Date();
              let currentTime: string;
              try {
                currentTime = now.toLocaleTimeString("en-US", {
                  hour12: false,
                  hour: "2-digit",
                  minute: "2-digit",
                  timeZone: briefing.timezone || "UTC",
                });
              } catch {
                currentTime = now.toLocaleTimeString("en-US", {
                  hour12: false,
                  hour: "2-digit",
                  minute: "2-digit",
                });
              }

              if (currentTime !== briefing.time) continue;

              // Time to send!
              try {
                const text = await buildBriefing(briefing);
                await options.channelSender(briefing.channelId, briefing.to, text);
                briefing.lastSentDate = today;
                saveData(data);
                ctx.logger.info({ to: briefing.to }, "Daily briefing sent");
              } catch (err) {
                ctx.logger.error({ err, to: briefing.to }, "Failed to send daily briefing");
              }
            }
          }, 60_000);
        },
        async () => {
          if (checkerInterval) {
            clearInterval(checkerInterval);
            checkerInterval = undefined;
          }
        },
      );

      ctx.logger.info("Daily briefing plugin activated (4 tools, 1 service)");
    },
  };
}
