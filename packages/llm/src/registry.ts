import type { LLMProvider, LLMResponse } from "@tatya/core";

const providers = new Map<string, LLMProvider>();

export function registerProvider(provider: LLMProvider): void {
  providers.set(provider.id, provider);
}

export function getProvider(id: string): LLMProvider | undefined {
  return providers.get(id);
}

export function listProviders(): LLMProvider[] {
  return [...providers.values()];
}

/**
 * Attempt an LLM chat call with automatic failover to backup providers.
 * Client errors (400, 401, 403, 404) are NOT retried on other providers
 * since they indicate a problem with the request itself, not the provider.
 *
 * When no explicit failoverChain is provided, auto-failover kicks in:
 * all registered providers (except the primary) are tried in registration order.
 */
export async function chatWithFailover(
  primary: LLMProvider,
  params: Parameters<LLMProvider["chat"]>[0],
  failoverChain?: string[],
): Promise<LLMResponse> {
  try {
    return await primary.chat(params);
  } catch (err) {
    const statusCode = (err as Record<string, unknown>).status as number | undefined;
    const errMsg = (err as Error).message?.toLowerCase() ?? "";
    // Don't failover on client errors — they indicate bad request, not provider issues
    if (statusCode && statusCode >= 400 && statusCode < 500) {
      throw err;
    }

    // Determine failover candidates: explicit chain, or auto-discover from registered providers
    const candidates = failoverChain?.length
      ? failoverChain
      : [...providers.keys()].filter((id) => id !== primary.id);

    if (candidates.length === 0) throw err;

    // Check if this is a transient server error worth failing over
    const isServerError =
      (statusCode && statusCode >= 500) ||
      errMsg.includes("503") ||
      errMsg.includes("overloaded") ||
      errMsg.includes("high demand") ||
      errMsg.includes("rate limit") ||
      errMsg.includes("429");

    if (!isServerError) throw err;

    const primaryError = (err as Error).message ?? String(err);
    console.warn(`[failover] Primary provider "${primary.id}" failed: ${primaryError}`);

    for (const fallbackId of candidates) {
      if (fallbackId === primary.id) continue;
      const fallback = providers.get(fallbackId);
      if (!fallback) continue;

      // Use the first model from the fallback provider
      const fallbackModel = fallback.models[0]?.id;
      if (!fallbackModel) continue;

      try {
        console.warn(`[failover] Trying fallback provider "${fallbackId}" with model "${fallbackModel}"`);
        const response = await fallback.chat({
          ...params,
          model: fallbackModel,
        });
        console.warn(`[failover] Success with fallback provider "${fallbackId}"`);
        return response;
      } catch (fallbackErr) {
        console.warn(`[failover] Fallback provider "${fallbackId}" also failed: ${(fallbackErr as Error).message}`);
      }
    }

    // All fallbacks failed, throw the original error
    throw err;
  }
}
