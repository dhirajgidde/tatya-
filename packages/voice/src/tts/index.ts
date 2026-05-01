import type { TTSProvider } from "../types.js";

const providers = new Map<string, TTSProvider>();

export function registerTTSProvider(provider: TTSProvider): void {
  providers.set(provider.id, provider);
}

export function getTTSProvider(id: string): TTSProvider | undefined {
  return providers.get(id);
}

export function listTTSProviders(): TTSProvider[] {
  return [...providers.values()];
}
