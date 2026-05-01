import { execSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { input, confirm } from "@inquirer/prompts";
import { loadConfig, loadAuthStore, saveAuthStore, type AuthStore, type OAuthProfile } from "@tatya/core";
import { accent, muted, success, error as errorColor, symbols } from "../theme.js";

type CodexCliTokens = {
  access: string;
  refresh: string;
  expires?: number;
  accountId?: string;
};

function base64UrlEncode(buf: Buffer): string {
  return buf
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function base64UrlDecode(input: string): Buffer {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const pad = "=".repeat((4 - (normalized.length % 4)) % 4);
  const padded = normalized + pad;
  return Buffer.from(padded, "base64");
}

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split(".");
  if (parts.length < 2) return null;
  try {
    const payload = base64UrlDecode(parts[1]).toString("utf-8");
    return JSON.parse(payload) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function resolveCodexHomePath(): string {
  const configured = process.env.CODEX_HOME;
  if (configured) {
    if (configured.startsWith("~")) {
      return resolve(homedir(), configured.slice(1));
    }
    return resolve(configured);
  }
  return resolve(homedir(), ".codex");
}

function computeCodexKeychainAccount(codexHome: string): string {
  const hash = createHash("sha256").update(codexHome).digest("hex");
  return `cli|${hash.slice(0, 16)}`;
}

function readCodexKeychainCredentials(): CodexCliTokens | null {
  if (process.platform !== "darwin") return null;
  const codexHome = resolveCodexHomePath();
  const account = computeCodexKeychainAccount(codexHome);
  try {
    const secret = execSync(
      `security find-generic-password -s "Codex Auth" -a "${account}" -w`,
      { encoding: "utf8", timeout: 5000, stdio: ["pipe", "pipe", "pipe"] },
    ).trim();
    const parsed = JSON.parse(secret) as Record<string, unknown>;
    const tokens = parsed.tokens as Record<string, unknown> | undefined;
    const accessToken = tokens?.access_token;
    const refreshToken = tokens?.refresh_token;
    if (typeof accessToken !== "string" || typeof refreshToken !== "string") return null;
    const lastRefreshRaw = parsed.last_refresh;
    const lastRefresh =
      typeof lastRefreshRaw === "string" || typeof lastRefreshRaw === "number"
        ? new Date(lastRefreshRaw).getTime()
        : Date.now();
    const expires = Number.isFinite(lastRefresh) ? lastRefresh + 60 * 60 * 1000 : Date.now() + 60 * 60 * 1000;
    const accountId = typeof tokens?.account_id === "string" ? tokens.account_id : undefined;
    return { access: accessToken, refresh: refreshToken, expires, accountId };
  } catch {
    return null;
  }
}

function readCodexAuthJson(): CodexCliTokens | null {
  const codexHome = resolveCodexHomePath();
  const authPath = join(codexHome, "auth.json");
  if (!existsSync(authPath)) return null;
  try {
    const raw = readFileSync(authPath, "utf-8");
    const data = JSON.parse(raw) as Record<string, unknown>;
    const tokens = data.tokens as Record<string, unknown> | undefined;
    const accessToken = tokens?.access_token;
    const refreshToken = tokens?.refresh_token;
    if (typeof accessToken !== "string" || typeof refreshToken !== "string") return null;
    const accountId = typeof tokens?.account_id === "string" ? tokens.account_id : undefined;
    return { access: accessToken, refresh: refreshToken, accountId };
  } catch {
    return null;
  }
}

function resolveCodexCliTokens(): CodexCliTokens | null {
  return readCodexKeychainCredentials() ?? readCodexAuthJson();
}

function upsertProfile(store: AuthStore, profileId: string, profile: OAuthProfile): void {
  store.profiles[profileId] = profile;
  if (!store.order) store.order = {};
  if (!store.order[profile.provider]) {
    store.order[profile.provider] = [profileId];
  } else if (!store.order[profile.provider]!.includes(profileId)) {
    store.order[profile.provider]!.unshift(profileId);
  }
}

export async function authCommand(opts: {
  config?: string;
  provider?: string;
  importCodexCli?: boolean;
  profileId?: string;
  clientId?: string;
  redirectUri?: string;
  scope?: string;
}): Promise<void> {
  const config = loadConfig(opts.config);
  const provider = opts.provider ?? "openai-codex";

  const store = loadAuthStore(config.auth?.storePath);

  // --- OpenAI / Codex ---
  if (provider !== "openai-codex") {
    console.log(errorColor(`  ${symbols.cross} Unsupported provider: ${provider}. Use "openai-codex"`));
    process.exit(1);
  }

  if (opts.importCodexCli) {
    const tokens = resolveCodexCliTokens();
    if (!tokens) {
      console.log(errorColor(`  ${symbols.cross} No Codex CLI credentials found`));
      process.exit(1);
    }
    const profileId = opts.profileId ?? (tokens.accountId ? `openai-codex:${tokens.accountId}` : "openai-codex:default");
    upsertProfile(store, profileId, {
      type: "oauth",
      provider: "openai-codex",
      access: tokens.access,
      refresh: tokens.refresh,
      expires: tokens.expires,
      accountId: tokens.accountId,
      source: "codex-cli",
    });
    saveAuthStore(store, config.auth?.storePath);
    console.log(success(`  ${symbols.check} Imported Codex CLI credentials (${accent(profileId)})`));
    return;
  }

  const hasCliTokens = !!resolveCodexCliTokens();
  if (hasCliTokens) {
    const useImport = await confirm({
      message: "Codex CLI credentials found. Import them instead of OAuth login?",
      default: true,
    });
    if (useImport) {
      return authCommand({ ...opts, importCodexCli: true });
    }
  }

  const clientId = opts.clientId ?? (await input({ message: "OpenAI OAuth client_id:" }));
  if (!clientId) {
    console.log(errorColor(`  ${symbols.cross} client_id is required for OAuth login`));
    process.exit(1);
  }

  const redirectUri =
    opts.redirectUri ?? (await input({ message: "Redirect URI:", default: "http://127.0.0.1:1455/auth/callback" }));
  const scope = opts.scope ?? "openid profile email offline_access";

  const codeVerifier = base64UrlEncode(randomBytes(32));
  const codeChallenge = base64UrlEncode(createHash("sha256").update(codeVerifier).digest());
  const state = base64UrlEncode(randomBytes(16));

  const authUrl = new URL("https://auth.openai.com/oauth/authorize");
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("client_id", clientId);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("scope", scope);
  authUrl.searchParams.set("code_challenge", codeChallenge);
  authUrl.searchParams.set("code_challenge_method", "S256");
  authUrl.searchParams.set("state", state);

  console.log("");
  console.log(muted("  Open this URL in your browser and finish login:"));
  console.log(`  ${accent(authUrl.toString())}`);
  console.log("");

  const pasted = await input({
    message: "Paste the full redirect URL (or just the code):",
  });
  if (!pasted) {
    console.log(errorColor(`  ${symbols.cross} OAuth code is required`));
    process.exit(1);
  }

  let code = pasted.trim();
  let returnedState: string | null = null;
  try {
    const parsed = new URL(pasted);
    code = parsed.searchParams.get("code") ?? code;
    returnedState = parsed.searchParams.get("state");
  } catch {
    const match = pasted.match(/code=([^&]+)/);
    if (match?.[1]) code = match[1];
    const stateMatch = pasted.match(/state=([^&]+)/);
    if (stateMatch?.[1]) returnedState = stateMatch[1];
  }

  if (returnedState && returnedState !== state) {
    console.log(muted("  Warning: OAuth state mismatch. Continuing anyway."));
  }

  const tokenRes = await fetch("https://auth.openai.com/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: clientId,
      code_verifier: codeVerifier,
      code,
      redirect_uri: redirectUri,
    }),
  });

  if (!tokenRes.ok) {
    const text = await tokenRes.text();
    console.log(errorColor(`  ${symbols.cross} OAuth token exchange failed (${tokenRes.status})`));
    console.log(muted(text.slice(0, 400)));
    process.exit(1);
  }

  const tokenData = (await tokenRes.json()) as Record<string, unknown>;
  const access = tokenData.access_token;
  const refresh = tokenData.refresh_token;
  const expiresIn = tokenData.expires_in;

  if (typeof access !== "string" || typeof refresh !== "string") {
    console.log(errorColor(`  ${symbols.cross} OAuth token response missing access/refresh tokens`));
    process.exit(1);
  }

  const expires =
    typeof expiresIn === "number" && Number.isFinite(expiresIn)
      ? Date.now() + expiresIn * 1000
      : undefined;

  const payload = decodeJwtPayload(access);
  const accountId =
    (payload?.account_id as string | undefined) ??
    (payload?.accountId as string | undefined) ??
    (payload?.aid as string | undefined);

  const profileId = opts.profileId ?? (accountId ? `openai-codex:${accountId}` : "openai-codex:default");
  upsertProfile(store, profileId, {
    type: "oauth",
    provider: "openai-codex",
    access,
    refresh,
    expires,
    accountId,
    source: "manual",
  });
  saveAuthStore(store, config.auth?.storePath);

  console.log(success(`  ${symbols.check} OAuth login stored (${accent(profileId)})`));
}
