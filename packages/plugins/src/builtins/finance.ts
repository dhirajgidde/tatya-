import type { PluginDefinition, PluginContext } from "@tatya/core";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname } from "node:path";

interface WatchlistData {
  symbols: Array<{ symbol: string; type: "stock" | "crypto"; addedAt: string }>;
}

const DATA_PATH = "./data/finance-watchlist.json";

function loadData(): WatchlistData {
  if (!existsSync(DATA_PATH)) return { symbols: [] };
  try {
    return JSON.parse(readFileSync(DATA_PATH, "utf-8"));
  } catch {
    return { symbols: [] };
  }
}

function saveData(data: WatchlistData): void {
  mkdirSync(dirname(DATA_PATH), { recursive: true });
  writeFileSync(DATA_PATH, JSON.stringify(data, null, 2));
}

export function createFinancePlugin(): PluginDefinition {
  return {
    id: "tatya-finance",
    name: "Finance",

    async activate(ctx: PluginContext) {
      ctx.registerTool(
        "get_stock_price",
        "Get the current stock price for a ticker symbol using Yahoo Finance.",
        {
          type: "object",
          properties: {
            symbol: { type: "string", description: "Stock ticker symbol (e.g. AAPL, GOOGL, MSFT)" },
          },
          required: ["symbol"],
        },
        async (args) => {
          const symbol = String(args.symbol).toUpperCase();
          const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1d&interval=5m`;
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 10000);
          try {
            const res = await fetch(url, {
              signal: controller.signal,
              headers: { "User-Agent": "Tatya/1.0" },
            });
            clearTimeout(timeoutId);
            if (!res.ok) return JSON.stringify({ error: `Yahoo Finance returned ${res.status} for ${symbol}` });
            const data = await res.json() as Record<string, unknown>;
            const result = (data.chart as Record<string, unknown>)?.result as Array<Record<string, unknown>> | undefined;
            if (!result?.length) return JSON.stringify({ error: `No data for ${symbol}` });

            const meta = result[0].meta as Record<string, unknown>;
            return JSON.stringify({
              symbol,
              price: meta.regularMarketPrice,
              previousClose: meta.chartPreviousClose ?? meta.previousClose,
              currency: meta.currency,
              exchange: meta.exchangeName,
              marketState: meta.marketState,
              change: meta.regularMarketPrice && meta.chartPreviousClose
                ? Number((Number(meta.regularMarketPrice) - Number(meta.chartPreviousClose)).toFixed(2))
                : undefined,
              changePercent: meta.regularMarketPrice && meta.chartPreviousClose
                ? Number((((Number(meta.regularMarketPrice) - Number(meta.chartPreviousClose)) / Number(meta.chartPreviousClose)) * 100).toFixed(2))
                : undefined,
            });
          } catch (err) {
            clearTimeout(timeoutId);
            return JSON.stringify({ error: `Stock price request failed: ${(err as Error).message}` });
          }
        },
      );

      ctx.registerTool(
        "get_crypto_price",
        "Get the current cryptocurrency price using CoinGecko.",
        {
          type: "object",
          properties: {
            coin: { type: "string", description: "Coin ID (e.g. bitcoin, ethereum, solana)" },
            currency: { type: "string", description: "Target currency (e.g. usd, eur, inr). Default: usd" },
          },
          required: ["coin"],
        },
        async (args) => {
          const coin = String(args.coin).toLowerCase();
          const currency = args.currency ? String(args.currency).toLowerCase() : "usd";
          const url = `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(coin)}&vs_currencies=${encodeURIComponent(currency)}&include_24hr_change=true&include_market_cap=true&include_24hr_vol=true`;
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 10000);
          try {
            const res = await fetch(url, { signal: controller.signal });
            clearTimeout(timeoutId);
            if (!res.ok) return JSON.stringify({ error: `CoinGecko returned ${res.status}` });
            const data = await res.json() as Record<string, Record<string, number>>;
            const coinData = data[coin];
            if (!coinData) return JSON.stringify({ error: `No data for ${coin}` });

            return JSON.stringify({
              coin,
              currency,
              price: coinData[currency],
              change24h: coinData[`${currency}_24h_change`],
              marketCap: coinData[`${currency}_market_cap`],
              volume24h: coinData[`${currency}_24h_vol`],
            });
          } catch (err) {
            clearTimeout(timeoutId);
            return JSON.stringify({ error: `Crypto price request failed: ${(err as Error).message}` });
          }
        },
      );

      ctx.registerTool(
        "manage_watchlist",
        "Add, remove, or list symbols in the finance watchlist.",
        {
          type: "object",
          properties: {
            action: { type: "string", description: "Action to perform", enum: ["add", "remove", "list"] },
            symbol: { type: "string", description: "Symbol to add/remove" },
            type: { type: "string", description: "Type: stock or crypto", enum: ["stock", "crypto"] },
          },
          required: ["action"],
        },
        async (args) => {
          const action = String(args.action);
          const data = loadData();

          if (action === "list") {
            return JSON.stringify({ watchlist: data.symbols });
          }

          if (action === "add") {
            if (!args.symbol) return JSON.stringify({ error: "Symbol is required" });
            const symbol = String(args.symbol).toUpperCase();
            const type = (args.type as "stock" | "crypto") ?? "stock";
            if (data.symbols.some((s) => s.symbol === symbol)) {
              return JSON.stringify({ error: `${symbol} is already in watchlist` });
            }
            data.symbols.push({ symbol, type, addedAt: new Date().toISOString() });
            saveData(data);
            return JSON.stringify({ added: symbol, type });
          }

          if (action === "remove") {
            if (!args.symbol) return JSON.stringify({ error: "Symbol is required" });
            const symbol = String(args.symbol).toUpperCase();
            const idx = data.symbols.findIndex((s) => s.symbol === symbol);
            if (idx === -1) return JSON.stringify({ error: `${symbol} not in watchlist` });
            data.symbols.splice(idx, 1);
            saveData(data);
            return JSON.stringify({ removed: symbol });
          }

          return JSON.stringify({ error: `Unknown action: ${action}` });
        },
      );

      ctx.registerTool(
        "get_market_summary",
        "Get a summary of major market indices (S&P 500, Dow Jones, Nasdaq).",
        {
          type: "object",
          properties: {},
        },
        async () => {
          const indices = [
            { symbol: "^GSPC", name: "S&P 500" },
            { symbol: "^DJI", name: "Dow Jones" },
            { symbol: "^IXIC", name: "Nasdaq" },
          ];
          const results: Array<{ name: string; symbol: string; price?: number; change?: number; changePercent?: number; error?: string }> = [];

          for (const idx of indices) {
            const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(idx.symbol)}?range=1d&interval=1d`;
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 10000);
            try {
              const res = await fetch(url, {
                signal: controller.signal,
                headers: { "User-Agent": "Tatya/1.0" },
              });
              clearTimeout(timeoutId);
              if (!res.ok) {
                results.push({ name: idx.name, symbol: idx.symbol, error: `HTTP ${res.status}` });
                continue;
              }
              const data = await res.json() as Record<string, unknown>;
              const result = (data.chart as Record<string, unknown>)?.result as Array<Record<string, unknown>> | undefined;
              if (!result?.length) {
                results.push({ name: idx.name, symbol: idx.symbol, error: "No data" });
                continue;
              }
              const meta = result[0].meta as Record<string, unknown>;
              const price = Number(meta.regularMarketPrice);
              const prevClose = Number(meta.chartPreviousClose ?? meta.previousClose);
              results.push({
                name: idx.name,
                symbol: idx.symbol,
                price,
                change: Number((price - prevClose).toFixed(2)),
                changePercent: Number((((price - prevClose) / prevClose) * 100).toFixed(2)),
              });
            } catch (err) {
              clearTimeout(timeoutId);
              results.push({ name: idx.name, symbol: idx.symbol, error: (err as Error).message });
            }
          }

          return JSON.stringify({ indices: results });
        },
      );

      ctx.logger.info("Finance plugin activated (4 tools)");
    },
  };
}
