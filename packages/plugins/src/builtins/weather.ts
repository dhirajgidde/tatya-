import type { PluginDefinition, PluginContext } from "@tatya/core";

export interface WeatherOptions {
  defaultCity?: string;
  units?: "metric" | "imperial";
}

export function createWeatherPlugin(options?: WeatherOptions): PluginDefinition {
  const defaultCity = options?.defaultCity ?? "";
  const units = options?.units ?? "metric";

  return {
    id: "tatya-weather",
    name: "Weather",

    async activate(ctx: PluginContext) {
      ctx.registerTool(
        "get_weather",
        "Get current weather conditions for a city using wttr.in.",
        {
          type: "object",
          properties: {
            city: { type: "string", description: "City name (e.g. 'London', 'New York')" },
          },
        },
        async (args) => {
          const city = args.city ? String(args.city) : defaultCity;
          if (!city) return JSON.stringify({ error: "City is required" });

          const unitParam = units === "imperial" ? "u" : "m";
          const url = `https://wttr.in/${encodeURIComponent(city)}?format=j1&${unitParam}`;
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 10000);
          try {
            const res = await fetch(url, { signal: controller.signal });
            clearTimeout(timeoutId);
            if (!res.ok) return JSON.stringify({ error: `wttr.in returned ${res.status}` });
            const data = await res.json() as Record<string, unknown>;
            const current = (data.current_condition as Array<Record<string, unknown>>)?.[0];
            if (!current) return JSON.stringify({ error: "No weather data available" });

            const nearest = (data.nearest_area as Array<Record<string, unknown>>)?.[0];
            const areaName = (nearest?.areaName as Array<{ value: string }>)?.[0]?.value ?? city;
            const country = (nearest?.country as Array<{ value: string }>)?.[0]?.value ?? "";

            return JSON.stringify({
              location: `${areaName}, ${country}`,
              temperature: units === "imperial" ? `${current.temp_F}°F` : `${current.temp_C}°C`,
              feelsLike: units === "imperial" ? `${current.FeelsLikeF}°F` : `${current.FeelsLikeC}°C`,
              humidity: `${current.humidity}%`,
              description: (current.weatherDesc as Array<{ value: string }>)?.[0]?.value ?? "",
              windSpeed: units === "imperial" ? `${current.windspeedMiles} mph` : `${current.windspeedKmph} km/h`,
              windDirection: current.winddir16Point,
              visibility: units === "imperial" ? `${current.visibilityMiles} mi` : `${current.visibility} km`,
              uvIndex: current.uvIndex,
              precipitation: units === "imperial" ? `${current.precipInches} in` : `${current.precipMM} mm`,
            });
          } catch (err) {
            clearTimeout(timeoutId);
            return JSON.stringify({ error: `Weather request failed: ${(err as Error).message}` });
          }
        },
      );

      ctx.registerTool(
        "get_forecast",
        "Get a 3-day weather forecast for a city using wttr.in.",
        {
          type: "object",
          properties: {
            city: { type: "string", description: "City name (e.g. 'London', 'New York')" },
          },
        },
        async (args) => {
          const city = args.city ? String(args.city) : defaultCity;
          if (!city) return JSON.stringify({ error: "City is required" });

          const unitParam = units === "imperial" ? "u" : "m";
          const url = `https://wttr.in/${encodeURIComponent(city)}?format=j1&${unitParam}`;
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 10000);
          try {
            const res = await fetch(url, { signal: controller.signal });
            clearTimeout(timeoutId);
            if (!res.ok) return JSON.stringify({ error: `wttr.in returned ${res.status}` });
            const data = await res.json() as Record<string, unknown>;
            const weatherArr = data.weather as Array<Record<string, unknown>> | undefined;
            if (!weatherArr?.length) return JSON.stringify({ error: "No forecast data available" });

            const nearest = (data.nearest_area as Array<Record<string, unknown>>)?.[0];
            const areaName = (nearest?.areaName as Array<{ value: string }>)?.[0]?.value ?? city;

            const forecast = weatherArr.map((day) => ({
              date: day.date,
              maxTemp: units === "imperial" ? `${day.maxtempF}°F` : `${day.maxtempC}°C`,
              minTemp: units === "imperial" ? `${day.mintempF}°F` : `${day.mintempC}°C`,
              avgTemp: units === "imperial" ? `${day.avgtempF}°F` : `${day.avgtempC}°C`,
              sunHours: day.sunHour,
              totalSnow: units === "imperial" ? `${day.totalSnow_cm} cm` : `${day.totalSnow_cm} cm`,
              uvIndex: day.uvIndex,
              hourly: (day.hourly as Array<Record<string, unknown>>)?.filter((_, i) => i % 3 === 0).map((h) => ({
                time: `${String(Number(h.time as string) / 100).padStart(2, "0")}:00`,
                temp: units === "imperial" ? `${h.tempF}°F` : `${h.tempC}°C`,
                description: (h.weatherDesc as Array<{ value: string }>)?.[0]?.value ?? "",
                chanceOfRain: `${h.chanceofrain}%`,
              })),
            }));

            return JSON.stringify({ location: areaName, forecast });
          } catch (err) {
            clearTimeout(timeoutId);
            return JSON.stringify({ error: `Forecast request failed: ${(err as Error).message}` });
          }
        },
      );

      ctx.logger.info("Weather plugin activated (2 tools)");
    },
  };
}
