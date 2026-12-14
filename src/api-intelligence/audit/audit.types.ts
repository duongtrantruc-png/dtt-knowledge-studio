import type { ApiEntry } from "../registry/api.schema.js";
export interface AuditFinding { category: "security" | "license" | "availability" | "commercial" | "privacy"; verdict: "pass" | "review" | "fail"; reason: string; evidence: string }
export interface AuditReport { entryId: string; at: string; findings: AuditFinding[] }
export type AuditCheck = (entry: ApiEntry) => AuditFinding[] | Promise<AuditFinding[]>;
