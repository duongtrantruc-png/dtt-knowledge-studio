import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildConsumerReadinessMatrix } from "./multi-agent-catalog.js";
import type { SkillHub, FounderReviewSnapshot, FounderApprovalEvidence } from "./skill-hub.js";
import type { DurableGovernanceStatus } from "./skill-governance-store.js";

export type SkillControlAction = "scan" | "verify" | "approve" | "activate" | "disable" | "enable" | "revoke";

/** Host-only bridge to an authenticated Founder authority. Never constructed from an HTTP body. */
export type TrustedFounderApprovalPath = (review: FounderReviewSnapshot, authorityProof?: string) => Promise<FounderApprovalEvidence>;

const evidencePath = fileURLToPath(new URL("../../docs/evidence/p5-tests.txt", import.meta.url));
// Git stores the evidence as LF; Windows checkouts use CRLF. Verify the same recorded text.
const p5EvidenceHash = "ee23d14208d962feb9aad03d41e471f589af9fe41d33bbe343759dbab7b6cf84";

function recordedP5EvidenceAvailable(): boolean {
  try { return createHash("sha256").update(readFileSync(evidencePath, "utf8").replace(/\r\n/g, "\n")).digest("hex") === p5EvidenceHash; }
  catch { return false; }
}

export class SkillControlError extends Error {
  constructor(readonly code: string, readonly status = 409) { super(code); }
}

/** Projection and dispatch only: all governance, approval and execution gates remain in SkillHub. */
export class SkillControlPlane {
  constructor(readonly hub: SkillHub, private readonly founderApprovalPath?: TrustedFounderApprovalPath,
    private readonly durability?:()=>DurableGovernanceStatus) {}

  detail(id: string) {
    if (!this.hub.get(id)) throw new SkillControlError("SKILL_NOT_FOUND", 404);
    const review = this.hub.review(id);
    const history = this.hub.auditHistory(id);
    const runtimeReady = review.manifest.routing.every(target => review.runtimeAvailability.some(r => r.target === target && r.available === true));
    const approvalCurrent = !!review.approval && review.approval.manifestDigest === review.manifestDigest &&
      review.approval.version === review.manifest.version &&
      review.approval.provenance.source === review.manifest.provenance.source &&
      review.approval.provenance.version === review.manifest.provenance.version &&
      review.approval.provenance.hash === review.manifest.provenance.hash;
    const actions: SkillControlAction[] = [];
    const m = review.manifest;
    if (m.lifecycle === "DISCOVERED") actions.push("scan");
    if (m.lifecycle === "SCANNED" && runtimeReady) actions.push("verify");
    if (m.lifecycle === "VERIFIED" && runtimeReady && this.founderApprovalPath) actions.push("approve");
    if (m.lifecycle === "FOUNDER_APPROVED" && m.enabled !== false && runtimeReady && approvalCurrent) actions.push("activate");
    if (["ACTIVE", "FOUNDER_APPROVED"].includes(m.lifecycle)) {
      if (m.enabled !== false) actions.push("disable");
      else if (runtimeReady && approvalCurrent) actions.push("enable");
      actions.push("revoke");
    }
    if(!this.hub.durableStateUsable())actions.length=0;
    // A revoked/revised candidate can be re-reviewed while OFF. Only valid approval can enable it.
    const stateToken = "sha256:" + createHash("sha256").update(JSON.stringify({review, history})).digest("hex");
    const provenance = runtimeReady ? "VERIFIED" : review.runtimeAvailability.some(r => r.reasons.some(reason => reason.includes("PROVENANCE"))) ? "MISMATCH" : "UNASSESSED";
    return { review, actions, stateToken, history, approvalCurrent, runtimeReady,
      invalidation: this.hub.governanceInvalidation(id),
      advertisementEligible: review.compatibility.some(c => c.compatible),
      provenance,
      e2e: !m.id.startsWith("antigravity:") && runtimeReady && recordedP5EvidenceAvailable() ? "P5_RECORDED_PASS" : "NOT_RUN",
      evidenceReference: "docs/evidence/p5-tests.txt",
      founderVerifierConfigured: !!this.founderApprovalPath };
  }

  snapshot() {
    return this.hub.withProjection(()=>this.projectSnapshot());
  }
  private projectSnapshot() {
    const candidates = this.hub.list().map(m => this.detail(m.id));
    const summary: Record<string, number> = { TOTAL: candidates.length, DISCOVERED: 0, SCANNED: 0, VERIFIED: 0,
      FOUNDER_APPROVED: 0, ACTIVE: 0, DISABLED: 0, REVOKED: 0, INVALIDATED: 0, NOT_READY: 0 };
    for (const item of candidates) {
      summary[item.review.manifest.lifecycle]++;
      if (item.review.manifest.enabled === false) summary.DISABLED++;
      if (item.invalidation) summary[item.invalidation]++;
    }
    const consumers = buildConsumerReadinessMatrix(this.hub);
    summary.NOT_READY = consumers.filter(r => r.readiness === "NOT_READY").length;
    return { candidates, consumers, summary, audit: this.hub.auditHistory(),
      founderVerifierConfigured: !!this.founderApprovalPath,
      authorityStatus:this.founderApprovalPath?"READY":"NOT CONFIGURED",
      durability:this.durability?.()??{status:"NOT_CONFIGURED",generation:0,persistedAt:null,recovered:false,retiredAuditEvents:0},
      stateScope: this.durability?"DURABLE_LOCAL":"PROCESS_SESSION", fetchedAt: new Date().toISOString() };
  }

  async perform(id: string, action: SkillControlAction, expectedState: string, confirmed = false, authorityProof?: string) {
    if(!this.hub.durableStateUsable())throw new SkillControlError("SKILL_DURABLE_STATE_UNAVAILABLE",503);
    const before = this.detail(id);
    if (expectedState !== before.stateToken) throw new SkillControlError("SKILL_REVIEW_STALE");
    if (action === "approve" && !this.founderApprovalPath) throw new SkillControlError("FOUNDER_VERIFIER_NOT_CONFIGURED", 403);
    if (["approve", "activate", "revoke"].includes(action) && confirmed !== true) throw new SkillControlError("EXPLICIT_CONFIRMATION_REQUIRED", 400);
    if (!before.actions.includes(action)) throw new SkillControlError("SKILL_ACTION_NOT_ALLOWED");
    switch (action) {
      case "scan": this.hub.transition(id, "SCANNED"); break;
      case "verify": this.hub.transition(id, "VERIFIED"); break;
      case "approve": {
        const evidence = await this.founderApprovalPath!(structuredClone(before.review), authorityProof);
        if (this.detail(id).stateToken !== expectedState) throw new SkillControlError("SKILL_REVIEW_STALE");
        this.hub.approve(id, evidence); break;
      }
      case "activate": this.hub.activate(id); break;
      case "disable": this.hub.setEnabled(id, false); break;
      case "enable": this.hub.setEnabled(id, true); break;
      case "revoke": this.hub.revoke(id); break;
    }
    return this.snapshot();
  }
}
