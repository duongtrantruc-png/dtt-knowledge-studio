export interface KnowledgeQuery {
  readonly text: string;
  readonly topK?: number;
  readonly filters?: Readonly<Record<string, string | number | boolean>>;
}

export interface RetrievalContext {
  readonly actorId: string;
  readonly purpose?: string;
  readonly allowedSourceIds?: readonly string[];
}

export interface KnowledgeRetrievalItem {
  readonly content: string;
  readonly score?: number;
  readonly evidence: readonly import("./evidence.js").EvidenceReference[];
}

export interface KnowledgeRetrievalResult {
  readonly providerId: string;
  readonly items: readonly KnowledgeRetrievalItem[];
}
