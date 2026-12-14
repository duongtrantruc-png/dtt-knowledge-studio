export type SourceAuthority =
  | "master-academic-sot"
  | "provider-managed"
  | "runtime-derived";

export interface SourceDescriptor {
  readonly id: string;
  readonly title: string;
  readonly uri?: string;
  readonly authority: SourceAuthority;
  readonly mutableByKnowledgeEngine: boolean;
}

export interface SourceRegistry {
  get(sourceId: string): SourceDescriptor | undefined;
  list(): readonly SourceDescriptor[];
}

export const DTT_LIBRARY_SOURCE: SourceDescriptor = Object.freeze({
  id: "dtt-library",
  title: "DTT_LIBRARY Master Academic Source of Truth",
  authority: "master-academic-sot",
  mutableByKnowledgeEngine: false
});
