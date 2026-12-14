import type {
  KnowledgeQuery,
  KnowledgeRetrievalResult,
  RetrievalContext
} from "./query.js";

export type ProviderAvailability = "ready" | "disabled" | "degraded";

export interface ProviderHealth {
  readonly providerId: string;
  readonly kind: string;
  readonly availability: ProviderAvailability;
  readonly message?: string;
}

export interface KnowledgeProvider {
  readonly id: string;
  readonly kind: string;

  health(): Promise<ProviderHealth>;

  retrieve(
    query: KnowledgeQuery,
    context: RetrievalContext
  ): Promise<KnowledgeRetrievalResult>;
}
