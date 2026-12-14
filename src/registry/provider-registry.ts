import type { KnowledgeProvider } from "../contracts/knowledge-provider.js";

export class ProviderRegistry {
  private readonly providers = new Map<string, KnowledgeProvider>();

  register(provider: KnowledgeProvider): void {
    if (!provider.id.trim()) {
      throw new Error("KNOWLEDGE_PROVIDER_ID_REQUIRED");
    }
    if (this.providers.has(provider.id)) {
      throw new Error(`KNOWLEDGE_PROVIDER_DUPLICATE:${provider.id}`);
    }
    this.providers.set(provider.id, provider);
  }

  get(providerId: string): KnowledgeProvider {
    const provider = this.providers.get(providerId);
    if (!provider) {
      throw new Error(`KNOWLEDGE_PROVIDER_NOT_FOUND:${providerId}`);
    }
    return provider;
  }

  list(): readonly KnowledgeProvider[] {
    return [...this.providers.values()];
  }
}
