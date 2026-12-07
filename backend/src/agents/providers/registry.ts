import type { AgentProvider, ProviderId } from "./types";

export class UnknownProviderError extends Error {
  constructor(id: string) {
    super(`No agent provider registered for "${id}".`);
    this.name = "UnknownProviderError";
  }
}

/**
 * Maps a competitor's provider id to its implementation. Adding a provider
 * (a new API, a local model, another rule-based strategy) is one class and one
 * register() call; nothing else in the system changes.
 */
export class ProviderRegistry {
  private readonly providers = new Map<string, AgentProvider>();

  register(provider: AgentProvider) {
    if (this.providers.has(provider.id)) throw new Error(`Provider ${provider.id} is already registered.`);
    this.providers.set(provider.id, provider);
    return this;
  }

  get(id: string): AgentProvider {
    const p = this.providers.get(id);
    if (!p) throw new UnknownProviderError(id);
    return p;
  }

  isAvailable(id: string) {
    return this.providers.get(id)?.isAvailable() ?? false;
  }

  get ids(): ProviderId[] {
    return [...this.providers.keys()] as ProviderId[];
  }
}
