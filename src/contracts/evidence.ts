export interface EvidenceReference {
  readonly sourceId: string;
  readonly providerId: string;
  readonly locator?: string;
  readonly contentHash?: string;
  readonly retrievedAt: string;
}

export interface ProvenanceEnvelope {
  readonly evidence: readonly EvidenceReference[];
  readonly generatedAt: string;
  readonly providerId: string;
}
