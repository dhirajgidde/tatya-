import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadConfig } from "@tatya/core";
import { accent, muted, success, error as errorColor, symbols } from "../theme.js";

interface BaseOpts {
  config?: string;
}

function readAdminToken(): string {
  const tokenPath = resolve(process.cwd(), "data", "admin.token");
  if (!existsSync(tokenPath)) {
    console.log(errorColor(`  ${symbols.cross} Admin token not found at ${tokenPath}`));
    console.log(muted(`    The token is generated on first \`tatya start\` with security enabled.`));
    console.log(muted(`    Make sure the gateway has run at least once.`));
    process.exit(1);
  }
  return readFileSync(tokenPath, "utf-8").trim();
}

async function adminFetch(
  opts: BaseOpts,
  method: "GET" | "POST",
  path: string,
  body?: unknown,
): Promise<unknown> {
  const config = loadConfig(opts.config);
  const token = readAdminToken();
  const url = `http://127.0.0.1:${config.gateway.port}${path}`;

  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: {
        "Authorization": `Bearer ${token}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    console.log(errorColor(`  ${symbols.cross} Could not reach gateway at ${url}`));
    console.log(muted(`    ${(err as Error).message}`));
    console.log(muted(`    Is \`tatya start\` running?`));
    process.exit(1);
  }

  const text = await res.text();
  let data: unknown;
  try { data = text ? JSON.parse(text) : {}; } catch { data = text; }

  if (!res.ok) {
    const msg = (data as { error?: string })?.error ?? `HTTP ${res.status}`;
    console.log(errorColor(`  ${symbols.cross} ${msg}`));
    process.exit(1);
  }
  return data;
}

export async function securityAllow(channelId: string, from: string, opts: BaseOpts): Promise<void> {
  await adminFetch(opts, "POST", "/admin/security/pair", { channelId, from });
  console.log(success(`  ${symbols.check} Paired ${accent(from)} on ${accent(channelId)}`));
}

export async function securityRevoke(channelId: string, from: string, opts: BaseOpts): Promise<void> {
  const result = await adminFetch(opts, "POST", "/admin/security/unpair", { channelId, from }) as { removed?: boolean };
  if (result.removed) {
    console.log(success(`  ${symbols.check} Unpaired ${accent(from)} on ${accent(channelId)}`));
  } else {
    console.log(muted(`  ${from} was not paired on ${channelId}`));
  }
}

export async function securityList(opts: BaseOpts): Promise<void> {
  const result = await adminFetch(opts, "GET", "/admin/security/paired") as { paired: Array<{ channelId: string; from: string }> };
  if (!result.paired.length) {
    console.log(muted("  No paired senders"));
    return;
  }
  for (const { channelId, from } of result.paired) {
    console.log(`  ${accent(channelId)}  ${from}`);
  }
}
