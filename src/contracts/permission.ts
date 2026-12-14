import type { KnowledgeQuery, RetrievalContext } from "./query.js";

export interface PermissionDecision {
  readonly allowed: boolean;
  readonly reason?: string;
}

export interface KnowledgePermissionPolicy {
  authorizeRetrieval(
    providerId: string,
    query: KnowledgeQuery,
    context: RetrievalContext
  ): Promise<PermissionDecision>;
}

export class ReadOnlyKnowledgePermissionPolicy implements KnowledgePermissionPolicy {
  async authorizeRetrieval(
    _providerId: string,
    query: KnowledgeQuery,
    context: RetrievalContext
  ): Promise<PermissionDecision> {
    if (!context.actorId.trim()) {
      return { allowed: false, reason: "actorId is required" };
    }
    if (!query.text.trim()) {
      return { allowed: false, reason: "query text is required" };
    }
    return { allowed: true };
  }
}
