import { loadConfig } from "@tatya/core";
import { PluginRegistry, createSystemToolsPlugin } from "@tatya/plugins";
import { heading, muted, warn } from "../theme.js";
import { renderTable } from "../table.js";

export async function toolsCommand(opts: { config?: string }): Promise<void> {
  const config = loadConfig(opts.config);
  const registry = new PluginRegistry(config);
  await registry.load(createSystemToolsPlugin());

  const tools = registry.listTools();

  if (tools.length === 0) {
    console.log(warn("No tools registered."));
    return;
  }

  console.log("");
  console.log(heading("  Available Tools"));
  console.log("");

  const table = renderTable(
    [
      { header: "Name" },
      { header: "Description" },
    ],
    tools.map((t) => [t.name, t.description]),
  );
  console.log(table);
  console.log("");
  console.log(muted(`  ${tools.length} tools available`));
  console.log("");
}
