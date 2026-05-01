import { loadConfig } from "@tatya/core";
import { heading, warn, muted } from "../theme.js";
import { renderTable } from "../table.js";

export async function agentsCommand(opts: { config?: string }): Promise<void> {
  const config = loadConfig(opts.config);

  const agents = config.agents;
  if (!agents || Object.keys(agents).length === 0) {
    console.log(warn("No agents configured."));
    return;
  }

  console.log("");
  console.log(heading("  Configured Agents"));
  console.log("");

  const table = renderTable(
    [
      { header: "ID" },
      { header: "Name" },
      { header: "Model" },
      { header: "Skills" },
    ],
    Object.entries(agents).map(([id, agent]) => [
      id,
      agent.identity.name,
      agent.model ?? config.llm.defaultModel,
      agent.skills?.join(", ") ?? muted("none"),
    ]),
  );
  console.log(table);
  console.log("");
}
