import { safePublicUrl, validateApiEntry, type ApiEntry } from "../registry/api.schema.js";
import type { ApiDiscoverySource, DiscoveryRecord } from "./source.contract.js";
export class PublicApisSource implements ApiDiscoverySource {
  readonly id: string = "public-apis";
  readonly sourceUrl: string = "https://github.com/public-apis/public-apis";
  discover(metadata: unknown): DiscoveryRecord[] {
    if (typeof metadata !== "string" || metadata.length > 1_000_000) throw new Error("API_SOURCE_INVALID");
    const records: DiscoveryRecord[]=[]; let category="general";
    for (const line of metadata.split(/\r?\n/)) {
      if (/^###? /.test(line)) category=line.replace(/^#+\s*/,"").trim();
      if (!line.startsWith("|")) continue;
      const cells=line.split("|").slice(1,-1).map(c=>c.trim());
      const link=cells[0]?.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (!link || cells.length!==5) continue;
      if (records.length>=100) throw new Error("API_SOURCE_SELECTION_REQUIRED");
      records.push(this.record({name:link[1],url:link[2],category,auth:cells[2].replace(/`/g,""),https:cells[3],cors:cells[4],...(cells[1]?{description:cells[1]}:{})}));
    }
    return records;
  }
  protected record(input: unknown): DiscoveryRecord {
    if (!input || typeof input!=="object") throw new Error("API_SOURCE_INVALID");
    const r=input as DiscoveryRecord;
    if ([r.name,r.category,r.auth,r.https,r.cors].some(v=>typeof v!=="string" || !v.trim() || v.length>512 || /[<>\x00-\x1f]/.test(v)) || !safePublicUrl(r.url)) throw new Error("API_SOURCE_INVALID");
    if (r.description !== undefined && (typeof r.description!=="string" || r.description.length>512 || /[<>\x00-\x1f]/.test(r.description))) throw new Error("API_SOURCE_INVALID");
    return {name:r.name.trim(),url:r.url,category:r.category,auth:r.auth,https:r.https,cors:r.cors,...(r.description?{description:r.description}:{})};
  }
  normalize(input: DiscoveryRecord): ApiEntry {
    const r=this.record(input), category=r.category.toLowerCase();
    const domain=/weather/.test(category)?"weather":/geocod/.test(category)?"geo":/business|lead/.test(category)?"business":"utility";
    const capability=domain==="weather"?"weather.forecast":domain==="geo"?"geo.geocode":domain==="business"?"business.company_lookup":"utility.public_data";
    const id=r.name.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");
    return validateApiEntry({id,name:r.name,provider:new URL(r.url).hostname,capabilities:[capability],domains:[domain],source:this.id,sourceUrl:this.sourceUrl,docsUrl:r.url,endpoint:r.url,auth:r.auth==="No"?"none":r.auth==="apiKey"?"apiKey":r.auth==="OAuth"?"oauth":"unknown",https:r.url.startsWith("https:"),cors:r.cors==="Yes"?"yes":r.cors==="No"?"no":"unknown",license:{name:"unknown",commercial:"unknown"},pricing:"unknown",freeTier:null,rateLimit:null,privacyRisk:domain==="business"?"high":domain==="geo"?"medium":"unknown",health:"unknown",lastVerified:null,adapter:null,status:"DISCOVERED",regions:[],metadata:{category:r.category,endpointEvidence:"Discovery link only; independently verify service endpoint",transportClaim:r.https,...(r.description?{description:r.description}:{})}});
  }
  refresh(metadata: unknown): ApiEntry[] { return this.discover(metadata).map(r=>this.normalize(r)); }
}
