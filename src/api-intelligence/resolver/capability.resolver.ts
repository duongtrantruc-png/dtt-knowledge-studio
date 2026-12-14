import type { ApiEntry, PrivacyRisk } from "../registry/api.schema.js";
import { ApiRegistry } from "../registry/api.registry.js";
export interface CapabilityRequest { capability: string; domain?: string; requirements?: { requiresFreeTier?: boolean; requiresNoAuth?: boolean; requiresHttps?: boolean; region?: string; privacyLevel?: PrivacyRisk; preferredProvider?: string } }
const risk: Record<PrivacyRisk,number> = {low:0,medium:1,high:2,unknown:3};
export class CapabilityResolver {
  constructor(private readonly registry: ApiRegistry) {}
  resolve(request: CapabilityRequest): { selected: ApiEntry | null; candidates: ApiEntry[] } {
    const r=request.requirements ?? {};
    const candidates=this.registry.list().filter(e => ["APPROVED","ACTIVE"].includes(e.status) && e.https && e.auth!=="unknown" && !!e.adapter && e.health!=="unavailable" && e.capabilities.includes(request.capability) && (!request.domain || e.domains.includes(request.domain)) && (!r.requiresFreeTier || e.freeTier===true) && (!r.requiresNoAuth || e.auth==="none") && (!r.requiresHttps || e.https) && (!r.region || e.regions.includes(r.region)) && (!r.privacyLevel || risk[e.privacyRisk]<=risk[r.privacyLevel]));
    candidates.sort((a,b) => Number(b.provider===r.preferredProvider)-Number(a.provider===r.preferredProvider) || Number(b.status==="ACTIVE")-Number(a.status==="ACTIVE") || risk[a.privacyRisk]-risk[b.privacyRisk] || (a.id<b.id ? -1 : a.id>b.id ? 1 : 0));
    return {selected:candidates[0] ?? null,candidates};
  }
}
