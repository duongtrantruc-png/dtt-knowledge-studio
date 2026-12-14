import type { KnowledgePermissionPolicy } from "../contracts/permission.js";
import type {
  KnowledgeQuery,
  KnowledgeRetrievalResult,
  RetrievalContext
} from "../contracts/query.js";
import type { ProviderRegistry } from "../registry/provider-registry.js";

export class KnowledgeEngine {
  constructor(
    private readonly providers: ProviderRegistry,
    private readonly permissions: KnowledgePermissionPolicy
  ) {}

  async retrieve(
    providerId: string,
    query: KnowledgeQuery,
    context: RetrievalContext
  ): Promise<KnowledgeRetrievalResult> {
    const decision = await this.permissions.authorizeRetrieval(
      providerId,
      query,
      context
    );

    if (!decision.allowed) {
      throw new Error(
        `KNOWLEDGE_PERMISSION_DENIED:${decision.reason ?? "unspecified"}`
      );
    }

    return this.providers.get(providerId).retrieve(query, context);
  }
}
