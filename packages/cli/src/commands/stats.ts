import { loadConfig, loadAuthStore, resolveAuthProfile, fetchCodexUsage, ensureValidToken, type ProviderUsageSnapshot } from "@tatya/core";
import { SessionStore } from "@tatya/sessions";
import { heading, accent, muted } from "../theme.js";
import { renderTable } from "../table.js";

export async function statsCommand(opts: { config?: string }): Promise<void> {
  const config = loadConfig(opts.config);
  const sessionStore = new SessionStore(config.session.storePath);

  const sessions = sessionStore.list();
  const totalTokens = sessions.reduce((sum, s) => sum + s.tokenCount, 0);
  const activeSessions = sessions.filter(
    (s) => Date.now() - s.lastActiveAt < 24 * 60 * 60 * 1000,
  );

  const channelCounts = new Map<string, number>();
  for (const s of sessions) {
    channelCounts.set(s.channelId, (channelCounts.get(s.channelId) ?? 0) + 1);
  }

  console.log("");
  console.log(heading("  Tatya Statistics"));
  console.log("");

  const statsTable = renderTable(
    [
      { header: "Metric" },
      { header: "Value", align: "right" },
    ],
    [
      ["Total sessions", String(sessions.length)],
      ["Active (24h)", String(activeSessions.length)],
      ["Total tokens", totalTokens.toLocaleString()],
    ],
  );
  console.log(statsTable);

  if (channelCounts.size > 0) {
    console.log("");
    console.log(heading("  Sessions by Channel"));
    console.log("");

    const channelTable = renderTable(
      [
        { header: "Channel" },
        { header: "Sessions", align: "right" },
      ],
      [...channelCounts.entries()].map(([channel, count]) => [channel, String(count)]),
    );
    console.log(channelTable);
  }

  const usageSnapshots: ProviderUsageSnapshot[] = [];
  const store = loadAuthStore(config.auth?.storePath);

  // OpenAI Codex subscription usage
  const codexProfile = resolveAuthProfile("openai-codex", store);
  if (codexProfile?.type === "oauth") {
    const codexProfileId = Object.entries(store.profiles).find(([, p]) => p === codexProfile)?.[0];
    if (codexProfile.expires && codexProfile.expires < Date.now()) {
      if (codexProfileId) {
        const refreshed = await ensureValidToken(codexProfileId, store, config.auth?.storePath);
        if (refreshed) {
          usageSnapshots.push(await fetchCodexUsage(refreshed, codexProfile.accountId));
        } else {
          usageSnapshots.push({
            provider: "openai-codex",
            displayName: "Codex",
            windows: [],
            error: "token expired",
          });
        }
      }
    } else {
      usageSnapshots.push(await fetchCodexUsage(codexProfile.access, codexProfile.accountId));
    }
  }

  if (usageSnapshots.length > 0) {
    console.log("");
    console.log(heading("  Provider Usage"));
    console.log("");

    const rows: string[][] = [];
    for (const snap of usageSnapshots) {
      if (snap.error) {
        rows.push([snap.displayName, `error: ${snap.error}`]);
        continue;
      }
      const windowText =
        snap.windows.length > 0
          ? snap.windows
              .map((w) => `${w.label} ${w.usedPercent.toFixed(1)}%`)
              .join(" | ")
          : "no windows";
      rows.push([snap.displayName, windowText + (snap.plan ? ` (${snap.plan})` : "")]);
    }

    const usageTable = renderTable(
      [
        { header: "Provider" },
        { header: "Usage", align: "right" },
      ],
      rows,
    );
    console.log(usageTable);
  }
  console.log("");
}
