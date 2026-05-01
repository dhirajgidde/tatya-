import { pathToFileURL } from "node:url";
import { createLogger, type PluginDefinition } from "@tatya/core";

const log = createLogger("plugin-loader");

export async function loadPluginFromPath(filePath: string): Promise<PluginDefinition> {
  const url = pathToFileURL(filePath).href;
  const mod = await import(url);
  const plugin = mod.default ?? mod;
  if (!plugin.id || !plugin.name || !plugin.activate) {
    throw new Error(`Invalid plugin at ${filePath}: missing id, name, or activate`);
  }
  log.debug({ path: filePath, id: plugin.id }, "Plugin loaded from path");
  return plugin as PluginDefinition;
}
