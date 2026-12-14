import { safePublicUrl, type ApiEntry } from "../registry/api.schema.js";
import type { AuditCheck, AuditFinding, AuditReport } from "./audit.types.js";
export const securityAudit: AuditCheck = e => [{ category: "security", verdict: e.https && safePublicUrl(e.endpoint) && e.auth !== "unknown" ? "pass" : "fail", reason: "HTTPS, public endpoint and explicit authentication required", evidence: `${e.endpoint}; auth=${e.auth}` }];
export const licenseAudit: AuditCheck = e => [{ category: "license", verdict: e.license.name !== "unknown" && e.license.commercial === "allowed" ? "pass" : "review", reason: "Directory license does not license provider service; unknown/restricted terms require review", evidence: `${e.license.name}; commercial=${e.license.commercial}` }];
export const commercialAudit: AuditCheck = e => [{ category: "commercial", verdict: e.pricing === "unknown" || e.rateLimit === null ? "review" : "pass", reason: "Confirm pricing, limits and runtime credentials independently", evidence: `pricing=${e.pricing}; limits=${e.rateLimit ?? "unknown"}; auth=${e.auth}` }];
export const privacyAudit: AuditCheck = e => [{ category: "privacy", verdict: e.privacyRisk === "low" ? "pass" : "review", reason: "Person, lead, location and unknown data need explicit privacy review", evidence: `risk=${e.privacyRisk}; capabilities=${e.capabilities.join(",")}` }];
export type ReachabilityProbe = (url: string, signal: AbortSignal) => Promise<boolean>;
/** Transport is host-injected, read-only, redirect-disabled and DNS/egress constrained. No network at startup. */
export function availabilityAudit(probe: ReachabilityProbe, timeoutMs = 2000): AuditCheck {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new Error("API_TIMEOUT_INVALID");
  return async e => {
    const results: AuditFinding[] = [];
    for (const url of [e.docsUrl,e.endpoint]) {
      if (!safePublicUrl(url) || !url.startsWith("https:")) { results.push({category:"availability",verdict:"fail",reason:"Unsafe probe URL",evidence:url}); continue; }
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const reachable = await Promise.race([probe(url,controller.signal), new Promise<boolean>(resolve => { timer = setTimeout(() => { controller.abort(); resolve(false); },timeoutMs); })]);
        results.push({category:"availability",verdict:reachable ? "pass":"fail",reason:reachable ? "Read-only probe reachable":"Probe failed or timed out",evidence:url});
      } catch { results.push({category:"availability",verdict:"fail",reason:"Probe failed (details suppressed)",evidence:url}); }
      finally { if (timer) clearTimeout(timer); controller.abort(); }
    }
    return results;
  };
}
export class AuditGate {
  constructor(private readonly checks: AuditCheck[] = []) {}
  async audit(e: ApiEntry): Promise<AuditReport> {
    const findings: AuditFinding[] = [];
    for (const check of [securityAudit,licenseAudit,commercialAudit,privacyAudit,...this.checks]) findings.push(...await check(structuredClone(e)));
    if (!findings.some(f=>f.category==="availability")) findings.push({category:"availability",verdict:"review",reason:"No live reachability evidence; host must supply appropriate probe before production approval",evidence:"Not probed"});
    return {entryId:e.id,at:new Date().toISOString(),findings};
  }
}
