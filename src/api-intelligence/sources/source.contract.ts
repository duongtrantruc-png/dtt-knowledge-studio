import type { ApiEntry } from "../registry/api.schema.js";
export interface DiscoveryRecord { name: string; url: string; category: string; auth: string; https: string; cors: string; description?: string }
export interface ApiDiscoverySource {
  readonly id: string; readonly sourceUrl: string;
  discover(metadata: unknown): DiscoveryRecord[];
  normalize(record: DiscoveryRecord): ApiEntry;
  refresh(metadata: unknown): ApiEntry[];
}
