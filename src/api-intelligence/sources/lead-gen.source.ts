import { PublicApisSource } from "./public-apis.source.js";
import type { DiscoveryRecord } from "./source.contract.js";
import type { ApiEntry } from "../registry/api.schema.js";
export class LeadGenSource extends PublicApisSource {
  override readonly id = "lead-gen-api-stack";
  override readonly sourceUrl = "https://github.com/cporter202/lead-gen-api-stack";
  override discover(metadata: unknown): DiscoveryRecord[] {
    if (typeof metadata!=="string" || metadata.length>100_000) throw new Error("API_SOURCE_INVALID");
    const records: DiscoveryRecord[]=[]; const seen=new Set<string>();
    for (const line of metadata.split(/\r?\n/)) {
      if (!line.startsWith("|")) continue;
      const cells=line.split("|").slice(1,-1).map(c=>c.trim());
      const linkedName=cells[0]?.match(/\[([^\]]+)\]\(([^)]+)\)/);
      const link=linkedName ?? cells.at(-1)?.match(/\[([^\]]+)\]\(([^)]+)\)/);
      if (!link) continue;
      const url=new URL(link[2]);
      if (!safeLeadUrl(url)) throw new Error("API_SOURCE_INVALID");
      url.search=""; url.hash="";
      if (seen.has(url.href)) continue; seen.add(url.href);
      const name=(linkedName?linkedName[1]:cells[1]).replace(/[^a-zA-Z0-9 ._-]/g,"").trim();
      records.push(this.record({name,url:url.href,category:"lead",auth:"unknown",https:"Yes",cors:"Unknown"}));
      if (records.length>100) throw new Error("API_SOURCE_SELECTION_REQUIRED");
    }
    return records;
  }
  override normalize(record: DiscoveryRecord): ApiEntry {
    const entry=super.normalize(record);
    entry.capabilities=["business.lead_enrichment"]; entry.privacyRisk="high";
    entry.metadata.claimPolicy="Marketing and production claims unverified; affiliate recommendations are not approval";
    entry.metadata.affiliatePolicy="Source contains affiliate recommendations; tracking query removed from service links";
    return entry;
  }
}
function safeLeadUrl(url: URL): boolean {
  return url.protocol==="https:" && !url.username && !url.password && [...url.searchParams.keys()].every(k=>["fpr","utm_source","utm_medium","utm_campaign"].includes(k));
}
