import type {
  KnowledgeProvider,
  ProviderHealth
} from "../../contracts/knowledge-provider.js";
import type {
  KnowledgeQuery,
  KnowledgeRetrievalResult,
  RetrievalContext
} from "../../contracts/query.js";

export interface WeKnoraAdapterConfig {
  readonly enabled: boolean;
  readonly providerId?: string;
  readonly baseUrl?: string;
}

export interface WeKnoraTransport {
  retrieve(
    query: KnowledgeQuery,
    context: RetrievalContext
  ): Promise<KnowledgeRetrievalResult>;
  health?(): Promise<{ readonly ok: boolean; readonly message?: string }>;
}

export class WeKnoraAdapter implements KnowledgeProvider {
  readonly id: string;
  readonly kind = "weknora";

  constructor(
    private readonly config: WeKnoraAdapterConfig,
    private readonly transport?: WeKnoraTransport
  ) {
    this.id = config.providerId ?? "weknora";
  }

  async health(): Promise<ProviderHealth> {
    if (!this.config.enabled) {
      return {
        providerId: this.id,
        kind: this.kind,
        availability: "disabled",
        message: "WeKnora adapter is optional and disabled."
      };
    }

    if (!this.transport) {
      return {
        providerId: this.id,
        kind: this.kind,
        availability: "degraded",
        message: "No WeKnora transport is configured."
      };
    }

    if (!this.transport.health) {
      return {
        providerId: this.id,
        kind: this.kind,
        availability: "ready"
      };
    }

    const status = await this.transport.health();
    return {
      providerId: this.id,
      kind: this.kind,
      availability: status.ok ? "ready" : "degraded",
      message: status.message
    };
  }

  async retrieve(
    query: KnowledgeQuery,
    context: RetrievalContext
  ): Promise<KnowledgeRetrievalResult> {
    if (!this.config.enabled || !this.transport) {
      throw new Error("WEKNORA_NOT_CONFIGURED");
    }

    const result = await this.transport.retrieve(query, context);
    if (result.providerId !== this.id) {
      return { ...result, providerId: this.id };
    }
    return result;
  }
}
