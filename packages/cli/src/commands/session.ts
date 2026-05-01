import { loadConfig } from "@tatya/core";
import { SessionStore } from "@tatya/sessions";
import { heading, muted, warn, success } from "../theme.js";
import { renderTable } from "../table.js";

export function sessionCommand(opts: { config?: string; list?: boolean; delete?: string }): void {
  const config = loadConfig(opts.config);
  const store = new SessionStore(config.session.storePath);

  if (opts.list) {
    const sessions = store.list();
    if (sessions.length === 0) {
      console.log(warn("No sessions found."));
      return;
    }

    console.log("");
    console.log(heading("  Sessions"));
    console.log("");

    const table = renderTable(
      [
        { header: "Key" },
        { header: "User" },
        { header: "Tokens", align: "right" },
        { header: "Last Active" },
      ],
      sessions.map((s) => {
        const age = Math.round((Date.now() - s.lastActiveAt) / 60000);
        return [
          s.key,
          s.fromName ?? s.from,
          s.tokenCount.toLocaleString(),
          `${age}m ago`,
        ];
      }),
    );
    console.log(table);
    console.log("");
    console.log(muted(`  ${sessions.length} sessions total`));
    console.log("");
    return;
  }

  if (opts.delete) {
    const deleted = store.delete(opts.delete);
    store.save();
    console.log(deleted ? success(`Deleted session: ${opts.delete}`) : warn(`Session not found: ${opts.delete}`));
    return;
  }

  console.log(muted("Use --list or --delete <key>. Run tatya session --help for more."));
}
