import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import type { PluginDefinition, PluginContext } from "@tatya/core";

export interface UserProfileOptions {
  usersDir?: string;
}

function sanitizeKey(key: string): string {
  return key.replace(/[^a-zA-Z0-9_:-]/g, "_");
}

export function createUserProfilePlugin(options?: UserProfileOptions): PluginDefinition {
  const usersDir = options?.usersDir ?? "./data/users";

  return {
    id: "tatya-user-profile",
    name: "User Profile",

    async activate(ctx: PluginContext) {
      // read_user_profile
      ctx.registerTool(
        "read_user_profile",
        "Read a user's profile markdown file. Contains preferences, notes, and personalization data.",
        {
          type: "object",
          properties: {
            sessionKey: { type: "string", description: "Session key identifying the user (e.g. telegram:12345)" },
          },
          required: ["sessionKey"],
        },
        async (args) => {
          const sessionKey = args.sessionKey as string;
          const sanitized = sanitizeKey(sessionKey);
          const filePath = resolve(usersDir, `${sanitized}.md`);
          if (!existsSync(filePath)) {
            return `No profile found for ${sessionKey}. Use update_user_profile to create one.`;
          }
          return await readFile(filePath, "utf-8");
        },
      );

      // update_user_profile
      ctx.registerTool(
        "update_user_profile",
        "Create or update a user's profile markdown file. Overwrites the entire file.",
        {
          type: "object",
          properties: {
            sessionKey: { type: "string", description: "Session key identifying the user" },
            content: { type: "string", description: "Full markdown content for the user profile" },
          },
          required: ["sessionKey", "content"],
        },
        async (args) => {
          const sessionKey = args.sessionKey as string;
          const content = args.content as string;
          const sanitized = sanitizeKey(sessionKey);
          const filePath = resolve(usersDir, `${sanitized}.md`);

          await mkdir(dirname(filePath), { recursive: true });
          await writeFile(filePath, content, "utf-8");

          return `Profile updated for ${sessionKey}.`;
        },
      );

      ctx.logger.info("2 user profile tools registered");
    },
  };
}
