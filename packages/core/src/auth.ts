import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

export type OAuthProfile = {
  type: "oauth";
  provider: string;
  access: string;
  refresh?: string;
  expires?: number;
  accountId?: string;
  source?: "codex-cli" | "manual" | "import";
  subscriptionType?: string;
  rateLimitTier?: string;
};

export type ApiKeyProfile = {
  type: "apiKey";
  provider: string;
  apiKey: string;
};

export type AuthProfile = OAuthProfile | ApiKeyProfile;

export type AuthStore = {
  profiles: Record<string, AuthProfile>;
  updatedAt?: number;
  order?: Record<string, string[]>;
};

export function resolveAuthStorePath(pathOverride?: string): string {
  return resolve(process.cwd(), pathOverride ?? "./data/auth.json");
}

export function loadAuthStore(pathOverride?: string): AuthStore {
  const path = resolveAuthStorePath(pathOverride);
  if (!existsSync(path)) {
    return { profiles: {} };
  }
  const raw = readFileSync(path, "utf-8");
  const parsed = JSON.parse(raw) as AuthStore;
  return parsed?.profiles ? parsed : { profiles: {} };
}

export function saveAuthStore(store: AuthStore, pathOverride?: string): void {
  const path = resolveAuthStorePath(pathOverride);
  mkdirSync(dirname(path), { recursive: true });
  const payload: AuthStore = {
    profiles: store.profiles ?? {},
    updatedAt: Date.now(),
    order: store.order,
  };
  writeFileSync(path, JSON.stringify(payload, null, 2));
}

export function resolveAuthProfile(
  provider: string,
  store: AuthStore,
): AuthProfile | null {
  const ordered = store.order?.[provider];
  if (ordered?.length) {
    for (const id of ordered) {
      const profile = store.profiles[id];
      if (profile?.provider === provider) return profile;
    }
  }
  for (const profile of Object.values(store.profiles)) {
    if (profile.provider === provider) return profile;
  }
  return null;
}

// --- OAuth token refresh ---

export async function refreshOpenAIToken(
  refreshToken: string,
  clientId = "app_EMoamEEZ73f0CkXaXp7hrann",
  timeoutMs = 15_000,
): Promise<{ access: string; refresh: string; expiresAt: number } | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch("https://auth.openai.com/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: clientId,
      }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Record<string, unknown>;
    const access = data.access_token;
    const refresh = data.refresh_token ?? refreshToken;
    const expiresIn = data.expires_in;
    if (typeof access !== "string") return null;
    return {
      access: access as string,
      refresh: refresh as string,
      expiresAt: typeof expiresIn === "number"
        ? Date.now() + expiresIn * 1000
        : Date.now() + 3600_000,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Ensure an OAuth profile has a valid (non-expired) token.
 * If expired and a refresh token is available, attempts to refresh.
 * Updates the auth store on success.
 * Returns the (possibly refreshed) access token, or null if unusable.
 */
export async function ensureValidToken(
  profileId: string,
  store: AuthStore,
  storePath?: string,
): Promise<string | null> {
  const profile = store.profiles[profileId];
  if (!profile || profile.type !== "oauth") return null;

  // Token still valid — return it
  if (!profile.expires || profile.expires > Date.now() + 60_000) {
    return profile.access;
  }

  // Expired and no refresh token — unusable
  if (!profile.refresh) return null;

  // Attempt refresh
  let result: { access: string; refresh: string; expiresAt: number } | null = null;

  if (profile.provider === "openai-codex") {
    result = await refreshOpenAIToken(profile.refresh);
  }

  if (!result) return null;

  // Update profile in store
  profile.access = result.access;
  profile.refresh = result.refresh;
  profile.expires = result.expiresAt;
  store.profiles[profileId] = profile;
  saveAuthStore(store, storePath);

  return result.access;
}
