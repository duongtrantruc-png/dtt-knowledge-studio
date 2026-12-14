import type {
  KnowledgeProvider,
  ProviderHealth
} from "../contracts/knowledge-provider.js";
import type {
  KnowledgeQuery,
  KnowledgeRetrievalResult,
  RetrievalContext
} from "../contracts/query.js";
import type { ProviderLifecycleSupervisor } from "./provider-lifecycle.js";

export class ManagedKnowledgeProvider implements KnowledgeProvider {
  readonly id: string;
  readonly kind: string;

  constructor(
    private readonly inner: KnowledgeProvider,
    private readonly lifecycle: ProviderLifecycleSupervisor
  ) {
    this.id = inner.id;
    this.kind = inner.kind;
  }

  health(): Promise<ProviderHealth> {
    return this.inner.health();
  }

  retrieve(
    query: KnowledgeQuery,
    context: RetrievalContext
  ): Promise<KnowledgeRetrievalResult> {
    return this.lifecycle.withReady(() => this.inner.retrieve(query, context));
  }
}
