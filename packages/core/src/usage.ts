export type ProviderUsageWindow = {
  label: string;
  usedPercent: number;
  resetAt?: number;
};

export type ProviderUsageSnapshot = {
  provider: string;
  displayName: string;
  windows: ProviderUsageWindow[];
  plan?: string;
  error?: string;
};

type CodexUsageResponse = {
  rate_limit?: {
    primary_window?: {
      limit_window_seconds?: number;
      used_percent?: number;
      reset_at?: number;
    };
    secondary_window?: {
      limit_window_seconds?: number;
      used_percent?: number;
      reset_at?: number;
    };
  };
  plan_type?: string;
  credits?: { balance?: number | string | null };
};

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value * 100) / 100));
}

function withTimeout(timeoutMs: number): { signal: AbortSignal; clear: () => void } {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  return {
    signal: controller.signal,
    clear: () => clearTimeout(timeout),
  };
}

// --- OpenAI Codex ---

export async function fetchCodexUsage(
  token: string,
  accountId?: string,
  timeoutMs = 8000,
): Promise<ProviderUsageSnapshot> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    "User-Agent": "Tatya",
    Accept: "application/json",
  };
  if (accountId) {
    headers["ChatGPT-Account-Id"] = accountId;
  }

  const { signal, clear } = withTimeout(timeoutMs);
  try {
    const res = await fetch("https://chatgpt.com/backend-api/wham/usage", {
      method: "GET",
      headers,
      signal,
    });

    if (!res.ok) {
      return {
        provider: "openai-codex",
        displayName: "Codex",
        windows: [],
        error: `HTTP ${res.status}`,
      };
    }

    const data = (await res.json()) as CodexUsageResponse;
    const windows: ProviderUsageWindow[] = [];

    if (data.rate_limit?.primary_window) {
      const pw = data.rate_limit.primary_window;
      const windowHours = Math.round((pw.limit_window_seconds || 10800) / 3600);
      windows.push({
        label: `${windowHours}h`,
        usedPercent: clampPercent(pw.used_percent || 0),
        resetAt: pw.reset_at ? pw.reset_at * 1000 : undefined,
      });
    }

    if (data.rate_limit?.secondary_window) {
      const sw = data.rate_limit.secondary_window;
      const windowHours = Math.round((sw.limit_window_seconds || 86400) / 3600);
      windows.push({
        label: windowHours >= 24 ? "Day" : `${windowHours}h`,
        usedPercent: clampPercent(sw.used_percent || 0),
        resetAt: sw.reset_at ? sw.reset_at * 1000 : undefined,
      });
    }

    let plan = data.plan_type;
    if (data.credits?.balance !== undefined && data.credits.balance !== null) {
      const balance =
        typeof data.credits.balance === "number"
          ? data.credits.balance
          : parseFloat(data.credits.balance) || 0;
      plan = plan ? `${plan} ($${balance.toFixed(2)})` : `$${balance.toFixed(2)}`;
    }

    return {
      provider: "openai-codex",
      displayName: "Codex",
      windows,
      plan,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "unknown error";
    return {
      provider: "openai-codex",
      displayName: "Codex",
      windows: [],
      error: message,
    };
  } finally {
    clear();
  }
}
