import { validateApiEntry, type ApiEntry, type ApiStatus } from "./api.schema.js";
import { AuditGate } from "../audit/audit.gate.js";
import type { AuditReport } from "../audit/audit.types.js";
export interface ApiApproval { entryId: string; actor: string; reference: string; at: string; reviewReasons: string[] }
export type ApiApprovalVerifier = (approval: ApiApproval, entry: ApiEntry, audit: AuditReport) => boolean;
const next: Partial<Record<ApiStatus,ApiStatus>> = {DISCOVERED:"NORMALIZED",NORMALIZED:"AUDITED",AUDITED:"TESTED",TESTED:"APPROVED",APPROVED:"ACTIVE"};
/** Host-owned governance service. Never expose its mutation methods directly to untrusted consumers. */
export class ApiRegistry {
  private entries = new Map<string,ApiEntry>();
  private audits = new Map<string,AuditReport>();
  private revisions = new Map<string,number>();
  // Discovery overlays never enter execution eligibility or DTT audit/approval evidence.
  private discovery = new Map<string,Record<string,string>>();
  discoveryMetadata(id: string): Record<string,string> { this.get(id); return structuredClone(this.discovery.get(id) ?? {}); }
  commitDiscovery(candidates: ApiEntry[], overlays: {id:string; metadata:Record<string,string>}[]): void {
    const staged = new Map(this.entries), metadata = new Map(this.discovery), revisions = new Map(this.revisions);
    for (const input of candidates) {
      const entry = validateApiEntry(input);
      if (entry.status !== "DISCOVERED" || entry.adapter !== null || entry.health !== "unknown" || entry.lastVerified !== null || staged.has(entry.id)) throw new Error("API_DISCOVERY_CONFLICT");
      staged.set(entry.id,entry); revisions.set(entry.id,0);
    }
    for (const overlay of overlays) {
      const entry = staged.get(overlay.id);
      if (!entry) throw new Error("API_DISCOVERY_CONFLICT");
      // Validate source data in isolation; never merge with DTT-owned entry.metadata.
      const checked = validateApiEntry({...entry,metadata:overlay.metadata});
      metadata.set(overlay.id,checked.metadata);
    }
    this.entries=staged; this.discovery=metadata; this.revisions=revisions;
  }
  constructor(private readonly verifyApproval: ApiApprovalVerifier = () => false) {}
  register(input: unknown): void {
    const e = validateApiEntry(input);
    if (e.status !== "DISCOVERED" || this.entries.has(e.id)) throw new Error("API_REGISTRATION_REJECTED");
    this.entries.set(e.id,e); this.revisions.set(e.id,0);
  }
  get(id: string): ApiEntry { const e=this.entries.get(id); if (!e) throw new Error("API_NOT_FOUND"); return structuredClone(e); }
  list(): ApiEntry[] { return [...this.entries.keys()].map(id=>this.get(id)); }
  revision(id: string): number { this.get(id); return this.revisions.get(id)!; }
  auditReport(id: string): AuditReport | undefined { const report=this.audits.get(id); return report && structuredClone(report); }
  private move(id: string, status: ApiStatus): void {
    const e=this.get(id);
    if (e.status === "BLOCKED" || e.status === "DEPRECATED" || (status !== "BLOCKED" && status !== "DEPRECATED" && next[e.status] !== status)) throw new Error("API_TRANSITION_REJECTED");
    e.status=status; this.entries.set(id,validateApiEntry(e)); this.revisions.set(id,this.revision(id)+1);
  }
  normalize(id: string): void { this.move(id,"NORMALIZED"); }
  async audit(id: string, gate: AuditGate): Promise<AuditReport> {
    const e=this.get(id), rev=this.revision(id);
    if (e.status !== "NORMALIZED") throw new Error("API_TRANSITION_REJECTED");
    const report=await gate.audit(e);
    if (this.revision(id)!==rev) throw new Error("API_STALE_REVIEW");
    this.move(id,"AUDITED"); this.audits.set(id,structuredClone(report)); return report;
  }
  async test(id: string, probe: (entry: ApiEntry) => Promise<boolean>): Promise<void> {
    const e=this.get(id), rev=this.revision(id);
    if (e.status !== "AUDITED" || this.audits.get(id)?.findings.some(f=>f.verdict === "fail")) throw new Error("API_TEST_REJECTED");
    if (!await probe(e)) throw new Error("API_TEST_FAILED");
    if (this.revision(id)!==rev) throw new Error("API_STALE_REVIEW");
    this.move(id,"TESTED"); const updated=this.get(id); updated.health="healthy"; updated.lastVerified=new Date().toISOString(); this.entries.set(id,updated);
  }
  approve(id: string, approval: ApiApproval): void {
    const e=this.get(id), report=this.auditReport(id);
    if (e.status !== "TESTED" || !report || report.findings.some(f=>f.verdict==="fail") || approval.entryId!==id || !approval.actor?.trim() || !approval.reference?.trim() || !Number.isFinite(Date.parse(approval.at)) || !Array.isArray(approval.reviewReasons) || approval.reviewReasons.some(r=>typeof r!=="string" || !r.trim()) || (report.findings.some(f=>f.verdict==="review") && !approval.reviewReasons.length) || !this.verifyApproval(structuredClone(approval),e,report)) throw new Error("API_APPROVAL_REJECTED");
    this.move(id,"APPROVED");
  }
  activate(id: string): void { const e=this.get(id); if (!e.adapter || !e.https || e.auth==="unknown" || e.health!=="healthy") throw new Error("API_ACTIVATION_REJECTED"); this.move(id,"ACTIVE"); }
  block(id: string): void { this.move(id,"BLOCKED"); }
  deprecate(id: string): void { this.move(id,"DEPRECATED"); }
}
