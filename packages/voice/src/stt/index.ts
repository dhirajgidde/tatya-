import type { STTProvider } from "../types.js";

const providers = new Map<string, STTProvider>();

export function registerSTTProvider(provider: STTProvider): void {
  providers.set(provider.id, provider);
}

export function getSTTProvider(id: string): STTProvider | undefined {
  return providers.get(id);
}

export function listSTTProviders(): STTProvider[] {
  return [...providers.values()];
}
