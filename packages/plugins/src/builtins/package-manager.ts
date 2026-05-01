import type { PluginDefinition, PluginContext } from "@tatya/core";
import {
  pkgSearchTool,
  pkgInfoTool,
  pkgListTool,
  pkgInstallTool,
  pkgRemoveTool,
  pkgUpdateTool,
} from "@tatya/pipeline";
import type { PackageManagerOptions } from "@tatya/pipeline";

export { type PackageManagerOptions } from "@tatya/pipeline";

export function createPackageManagerPlugin(options?: PackageManagerOptions): PluginDefinition {
  return {
    id: "tatya-package-manager",
    name: "Package Manager",

    async activate(ctx: PluginContext) {
      // pkg_search
      ctx.registerTool(
        "pkg_search",
        "Search for available packages by keyword using the system package manager (apt, dnf, pacman, brew, etc.).",
        {
          type: "object",
          properties: {
            query: { type: "string", description: "Package name or keyword to search for" },
          },
          required: ["query"],
        },
        async (args) => pkgSearchTool(args, options),
      );

      // pkg_info
      ctx.registerTool(
        "pkg_info",
        "Get detailed information about a specific package (version, description, dependencies).",
        {
          type: "object",
          properties: {
            name: { type: "string", description: "Exact package name to get info for" },
          },
          required: ["name"],
        },
        async (args) => pkgInfoTool(args, options),
      );

      // pkg_list
      ctx.registerTool(
        "pkg_list",
        "List installed packages on the system, optionally filtered by keyword.",
        {
          type: "object",
          properties: {
            filter: { type: "string", description: "Optional keyword to filter the package list" },
          },
        },
        async (args) => pkgListTool(args, options),
      );

      // pkg_install
      ctx.registerTool(
        "pkg_install",
        "Install a package using the system package manager. Requires user confirmation.",
        {
          type: "object",
          properties: {
            name: { type: "string", description: "Package name to install" },
          },
          required: ["name"],
        },
        async (args) => pkgInstallTool(args, options),
      );

      // pkg_remove
      ctx.registerTool(
        "pkg_remove",
        "Remove/uninstall a package using the system package manager. Requires user confirmation.",
        {
          type: "object",
          properties: {
            name: { type: "string", description: "Package name to remove" },
          },
          required: ["name"],
        },
        async (args) => pkgRemoveTool(args, options),
      );

      // pkg_update
      ctx.registerTool(
        "pkg_update",
        "Update all packages or a specific package to the latest version. Requires user confirmation.",
        {
          type: "object",
          properties: {
            name: { type: "string", description: "Specific package to update (omit to update all)" },
          },
        },
        async (args) => pkgUpdateTool(args, options),
      );

      ctx.logger.info("6 package manager tools registered");
    },
  };
}
