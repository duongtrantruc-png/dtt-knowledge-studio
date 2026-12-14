import { createHash } from "node:crypto";
import { ApiRegistry } from "../registry/api.registry.js";
import { safePublicUrl, validateApiEntry, type ApiEntry } from "../registry/api.schema.js";
import type { ApiDiscoverySource } from "../sources/source.contract.js";

export type ChangeType = "ADDED" | "REMOVED" | "CHANGED" | "UNCHANGED";
export type ChangeRisk = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
export type ReviewState = "PENDING" | "ACCEPTED" | "REJECTED" | "QUARANTINED";
export type SourceFailure = "SOURCE_TIMEOUT" | "SOURCE_NETWORK" | "SOURCE_PARSE_ERROR" | "SOURCE_SCHEMA_ERROR" | "SOURCE_TOO_LARGE" | "SOURCE_POLICY_BLOCK" | "SOURCE_UNKNOWN";
const sourceFailures: readonly SourceFailure[] = ["SOURCE_TIMEOUT","SOURCE_NETWORK","SOURCE_PARSE_ERROR","SOURCE_SCHEMA_ERROR","SOURCE_TOO_LARGE","SOURCE_POLICY_BLOCK","SOURCE_UNKNOWN"];
function failureCode(error: SourceRefreshError): SourceFailure { return sourceFailures.includes(error.code) ? error.code : "SOURCE_UNKNOWN"; }
export class SourceRefreshError extends Error {
  constructor(readonly code: SourceFailure) { super(code); this.name="SourceRefreshError"; }
}
export interface RefreshLimits { maxBytes:number; maxEntries:number; maxFieldLength:number; maxDiff:number; maxHistory:number; maxSnapshots:number; timeoutMs:number }
export interface SourceFetchResult { metadata:string; version?:string }
/** Host-owned bounded transport; honor abort and cap bytes while streaming, before buffering. */
export type SourceFetcher = (source: {id:string;url:string}, signal:AbortSignal, maxBytes:number) => Promise<SourceFetchResult>;
export interface DiscoverySnapshot {
  sourceId:string; snapshotId:string; contentHash:string; createdAt:string; fetchedAt:string;
  sourceReference:string; version:string|null; entries:ApiEntry[];
  itemCounts:{parsed:number;valid:number;quarantined:number}; validation:"PASS"|"QUARANTINED";
}
export interface SourceChange { id:string; type:ChangeType; fields:string[]; risk:ChangeRisk; reasons:string[]; oldHash:string|null; newHash:string|null }
export interface ReviewItem extends SourceChange { reviewId:string; sourceId:string; snapshotId:string; oldSnapshotId:string|null; detectedAt:string; state:ReviewState; reviewDecision?:{actor:string;reference:string;decidedAt:string} }
export interface RefreshSummary { source:string; snapshot:string; added:number; removed:number; changed:number; unchanged:number; quarantined:number; reviewRequired:number; safeUpdates:number; dryRun:boolean }
export interface RefreshResult { summary:RefreshSummary; snapshot:DiscoverySnapshot; changes:SourceChange[]; proposedReviews:ReviewItem[] }
const defaults:RefreshLimits={maxBytes:100_000,maxEntries:100,maxFieldLength:512,maxDiff:200,maxHistory:200,maxSnapshots:5,timeoutMs:10_000};
const ranks:Record<ChangeRisk,number>={LOW:0,MEDIUM:1,HIGH:2,CRITICAL:3};
function canonical(value:unknown):string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value==="object") return `{${Object.keys(value).sort().map(k=>`${JSON.stringify(k)}:${canonical((value as Record<string,unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(value);
}
function digest(value:unknown):string { return createHash("sha256").update(canonical(value)).digest("hex"); }
function leaves(value:unknown,prefix=""):Record<string,unknown> {
  if(value && typeof value==="object" && !Array.isArray(value)) return Object.fromEntries(Object.entries(value).flatMap(([k,v])=>Object.entries(leaves(v,prefix?`${prefix}.${k}`:k))));
  return {[prefix]:value};
}
// Only source-owned discovery values contribute to diff identity, never runtime authority.
function projection(e:ApiEntry):unknown { const {status,adapter,health,lastVerified,...discovery}=e; return discovery; }
export function classifySourceChange(fields:string[], before?:ApiEntry, after?:ApiEntry):{risk:ChangeRisk;reasons:string[]} {
  let risk:ChangeRisk="LOW"; const reasons:string[]=[];
  for(const field of fields) {
    let current:ChangeRisk="LOW";
    if(field==="provider" || field==="id" || (field==="https" && before?.https && !after?.https)) current="CRITICAL";
    else if(/^(auth|endpoint|https|license|privacyRisk|capabilities|domains|regions)(\.|$)/.test(field)) current="HIGH";
    else if(/^(docsUrl|pricing|freeTier|rateLimit|cors|source|sourceUrl|name)(\.|$)/.test(field) || (field.startsWith("metadata.") && field!=="metadata.description")) current="MEDIUM";
    if(ranks[current]>ranks[risk]) risk=current;
    reasons.push(`${current}:${field}`);
  }
  return {risk,reasons};
}
export function diffSourceSnapshots(before:DiscoverySnapshot|undefined,after:DiscoverySnapshot):SourceChange[] {
  const old=new Map(before?.entries.map(e=>[e.id,e]) ?? []), fresh=new Map(after.entries.map(e=>[e.id,e]));
  return [...new Set([...old.keys(),...fresh.keys()])].sort().map(id=>{
    const a=old.get(id), b=fresh.get(id), oldHash=a?digest(projection(a)):null, newHash=b?digest(projection(b)):null;
    if(!a) return {id,type:"ADDED",fields:[],risk:b?.https?"MEDIUM":"CRITICAL",reasons:[b?.https?"NEW_DISCOVERY_REQUIRES_DTT_LIFECYCLE":"INSECURE_DISCOVERY_TRANSPORT"],oldHash,newHash};
    if(!b) return {id,type:"REMOVED",fields:[],risk:"HIGH",reasons:["SOURCE_REMOVED"],oldHash,newHash};
    const left=leaves(projection(a)), right=leaves(projection(b));
    const fields=[...new Set([...Object.keys(left),...Object.keys(right)])].sort().filter(k=>canonical(left[k])!==canonical(right[k]));
    return {id,type:fields.length?"CHANGED":"UNCHANGED",fields,...classifySourceChange(fields,a,b),oldHash,newHash};
  });
}
const forbiddenKey=/(?:approval|activation|audit|credential|executionPolicy|manualOverride|blockDecision|securityClassification|__proto__|constructor|prototype)/i;
const secretValue=/(?:Bearer\s+\S+|\bAKIA[A-Z0-9]{16}\b|\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b|\b(?:sk-|ghp_|github_pat_)[a-z0-9_-]{8,}|(?:api[_ -]?key|password|secret|access[_ -]?token|authorization)\s*[:=]\s*\S+|-----BEGIN [A-Z ]*PRIVATE KEY-----)/i;
const scriptValue=/<\/?(?:script|iframe)|javascript:|\beval\s*\(|\b(?:ignore|override)\s+(?:all\s+)?(?:previous|governance|approval)\b/i;
function inspectData(value:unknown,limit:number,depth=0):void {
  if(depth>12) throw new SourceRefreshError("SOURCE_TOO_LARGE");
  if(typeof value==="string") {
    if(value.length>limit) throw new SourceRefreshError("SOURCE_TOO_LARGE");
    if(secretValue.test(value)||scriptValue.test(value)) throw new SourceRefreshError("SOURCE_POLICY_BLOCK");
  } else if(value && typeof value==="object") {
    if(!Array.isArray(value) && Object.getPrototypeOf(value)!==Object.prototype) throw new SourceRefreshError("SOURCE_SCHEMA_ERROR");
    for(const key of Object.keys(value)) {
      const desc=Object.getOwnPropertyDescriptor(value,key);
      if(!desc || !("value" in desc)) throw new SourceRefreshError("SOURCE_SCHEMA_ERROR");
      if(key.length>64 || !/^[a-zA-Z0-9._-]+$/.test(key) || (depth>0 && /(?:^|[._-])(status|adapter|health|lastVerified|approved|active|blocked|deprecated)(?:$|[._-])/i.test(key)) || forbiddenKey.test(key) || /secret|password|token|api.?key|authorization/i.test(key)) throw new SourceRefreshError("SOURCE_POLICY_BLOCK");
      inspectData(desc.value,limit,depth+1);
    }
  }
}
function validateDiscovery(input:unknown,source:ApiDiscoverySource,limits:RefreshLimits):ApiEntry {
  inspectData(input,limits.maxFieldLength);
  const e=validateApiEntry(input);
  if([e.endpoint,e.docsUrl,e.sourceUrl].some(url=>new URL(url).hash)) throw new SourceRefreshError("SOURCE_POLICY_BLOCK");
  if(e.source!==source.id || e.sourceUrl!==source.sourceUrl || e.status!=="DISCOVERED" || e.adapter!==null || e.health!=="unknown" || e.lastVerified!==null) throw new SourceRefreshError("SOURCE_POLICY_BLOCK");
  return e;
}
/** Explicit, session-local bounded maintenance. No constructor I/O, scheduled work or provider health calls. */
export class ControlledSourceRefresh {
  private sources=new Map<string,ApiDiscoverySource>();
  private busy=new Set<string>();
  private accepted=new Map<string,DiscoverySnapshot>();
  private snapshots=new Map<string,DiscoverySnapshot[]>();
  private queue:ReviewItem[]=[];
  private history:ReviewItem[]=[];
  private limits:RefreshLimits;
  constructor(private readonly registry:ApiRegistry, sources:ApiDiscoverySource[],private readonly fetcher:SourceFetcher, limits:Partial<RefreshLimits>={},private readonly now:()=>string=()=>new Date().toISOString()) {
    this.limits={...defaults,...limits};
    for(const [key,value] of Object.entries(this.limits)) if(!Number.isSafeInteger(value)||value<1||value>({maxBytes:1_000_000,maxEntries:100,maxFieldLength:2048,maxDiff:1000,maxHistory:1000,maxSnapshots:20,timeoutMs:60_000} as Record<string,number>)[key]) throw new SourceRefreshError("SOURCE_POLICY_BLOCK");
    if(Object.keys(limits).some(k=>!(k in defaults)) || sources.length>20) throw new SourceRefreshError("SOURCE_POLICY_BLOCK");
    for(const source of sources) {
      if(!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(source.id)||!safePublicUrl(source.sourceUrl)||!source.sourceUrl.startsWith("https:")||!!new URL(source.sourceUrl).hash||this.sources.has(source.id)) throw new SourceRefreshError("SOURCE_POLICY_BLOCK");
      this.sources.set(source.id,source);
    }
  }
  acceptedSnapshot(sourceId:string):DiscoverySnapshot|undefined { const s=this.accepted.get(sourceId); return s && structuredClone(s); }
  sourceSnapshots(sourceId:string):DiscoverySnapshot[] { return structuredClone(this.snapshots.get(sourceId) ?? []); }
  reviewQueue():ReviewItem[] { return structuredClone(this.queue); }
  provenanceHistory():ReviewItem[] { return structuredClone(this.history); }
  /** Host review decision only; deliberately does not promote source fields or provider lifecycle. */
  review(reviewId:string,state:"ACCEPTED"|"REJECTED",decision:{actor:string;reference:string}):void {
    const item=this.queue.find(q=>q.reviewId===reviewId);
    if(!item || !["PENDING","QUARANTINED"].includes(item.state) || !["ACCEPTED","REJECTED"].includes(state) || !decision || Object.keys(decision).some(k=>!["actor","reference"].includes(k)) || !decision.actor?.trim() || !decision.reference?.trim()) throw new SourceRefreshError("SOURCE_POLICY_BLOCK");
    inspectData(decision,this.limits.maxFieldLength);
    const decidedAt=this.now(); if(!Number.isFinite(Date.parse(decidedAt))) throw new SourceRefreshError("SOURCE_UNKNOWN");
    const changed={...item,state,reviewDecision:{actor:decision.actor,reference:decision.reference,decidedAt}};
    this.queue=this.queue.map(q=>q.reviewId===reviewId?changed:q);
    this.history=[...this.history,changed].slice(-this.limits.maxHistory);
  }
  async refreshSource(request:{sourceId:string;policy?:{safeMetadata?:boolean;registerCandidates?:boolean};dryRun?:boolean}):Promise<RefreshResult> {
    const source=this.sources.get(request.sourceId);
    if(!source || this.busy.has(request.sourceId) || Object.keys(request).some(k=>!["sourceId","policy","dryRun"].includes(k)) || (request.dryRun!==undefined && typeof request.dryRun!=="boolean") || (request.policy && (Object.keys(request.policy).some(k=>!["safeMetadata","registerCandidates"].includes(k)) || Object.values(request.policy).some(v=>typeof v!=="boolean")))) throw new SourceRefreshError("SOURCE_POLICY_BLOCK");
    this.busy.add(source.id);
    const controller=new AbortController(); let timer:ReturnType<typeof setTimeout>|undefined;
    try {
      let fetched:SourceFetchResult;
      try {
        fetched=await Promise.race([Promise.resolve().then(()=>this.fetcher({id:source.id,url:source.sourceUrl},controller.signal,this.limits.maxBytes)),new Promise<never>((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(new SourceRefreshError("SOURCE_TIMEOUT"));},this.limits.timeoutMs);})]);
      } catch(error) { if(error instanceof SourceRefreshError) throw new SourceRefreshError(failureCode(error)); throw new SourceRefreshError("SOURCE_NETWORK"); }
      if(timer) { clearTimeout(timer); timer=undefined; }
      if(!fetched || typeof fetched.metadata!=="string") throw new SourceRefreshError("SOURCE_SCHEMA_ERROR");
      if(Buffer.byteLength(fetched.metadata,"utf8")>this.limits.maxBytes) throw new SourceRefreshError("SOURCE_TOO_LARGE");
      if(secretValue.test(fetched.metadata)||scriptValue.test(fetched.metadata)) throw new SourceRefreshError("SOURCE_POLICY_BLOCK");
      if(fetched.version!==undefined) { if(typeof fetched.version!=="string" || !/^[a-zA-Z0-9._/-]{1,128}$/.test(fetched.version)) throw new SourceRefreshError("SOURCE_POLICY_BLOCK"); }
      let records:ReturnType<ApiDiscoverySource["discover"]>;
      try { records=source.discover(fetched.metadata); } catch(error) { if(error instanceof Error && error.message==="API_SOURCE_SELECTION_REQUIRED") throw new SourceRefreshError("SOURCE_TOO_LARGE"); throw new SourceRefreshError("SOURCE_PARSE_ERROR"); }
      if(!Array.isArray(records)) throw new SourceRefreshError("SOURCE_SCHEMA_ERROR");
      if(records.length>this.limits.maxEntries) throw new SourceRefreshError("SOURCE_TOO_LARGE");
      const entries:ApiEntry[]=[], quarantines:SourceChange[]=[], ids=new Set<string>();
      for(let index=0;index<records.length;index++) {
        try {
          inspectData({record:records[index]},this.limits.maxFieldLength);
          const e=validateDiscovery(source.normalize(records[index]),source,this.limits);
          if(ids.has(e.id)) throw new SourceRefreshError("SOURCE_SCHEMA_ERROR");
          ids.add(e.id); entries.push(e);
        } catch(error) {
          if(error instanceof SourceRefreshError && (error.code==="SOURCE_TOO_LARGE" || error.code==="SOURCE_SCHEMA_ERROR")) throw error;
          // No rejected raw values, URLs, names or credentials are retained as evidence.
          quarantines.push({id:`@quarantined:${index}`,type:"CHANGED",fields:[],risk:"CRITICAL",reasons:[error instanceof SourceRefreshError?failureCode(error):"SOURCE_SCHEMA_ERROR"],oldHash:null,newHash:null});
        }
      }
      entries.sort((a,b)=>a.id.localeCompare(b.id,"en"));
      const timestamp=this.now(); if(!Number.isFinite(Date.parse(timestamp))) throw new SourceRefreshError("SOURCE_UNKNOWN");
      const contentHash=digest({sourceId:source.id,entries:entries.map(projection),quarantines});
      const snapshot:DiscoverySnapshot={sourceId:source.id,snapshotId:`${source.id}:${contentHash}`,contentHash,createdAt:timestamp,fetchedAt:timestamp,sourceReference:source.sourceUrl,version:fetched.version??null,entries,itemCounts:{parsed:records.length,valid:entries.length,quarantined:quarantines.length},validation:quarantines.length?"QUARANTINED":"PASS"};
      const before=this.accepted.get(source.id);
      const changes=[...diffSourceSnapshots(before,snapshot),...quarantines];
      if(changes.length>this.limits.maxDiff) throw new SourceRefreshError("SOURCE_TOO_LARGE");
      // An invalid replacement must not manufacture a deletion signal for the accepted item.
      if(quarantines.length) for(const change of changes) if(change.type==="REMOVED") change.reasons.push("SOURCE_PARTIALLY_INVALID");
      const existing=new Map(this.registry.list().map(e=>[e.id,e]));
      for(const change of changes) if(change.type==="ADDED" && existing.has(change.id)) { const current=existing.get(change.id)!; const incoming=entries.find(e=>e.id===change.id)!; if(current.source!==source.id || current.provider!==incoming.provider) {change.risk="CRITICAL";change.reasons=["REGISTRY_IDENTITY_CONFLICT"]; } }
      const proposedReviews=changes.filter(c=>c.type!=="UNCHANGED" && (c.risk!=="LOW" || !request.policy?.safeMetadata)).map(c=>({...c,reviewId:digest({source:source.id,id:c.id,oldHash:c.oldHash,newHash:c.newHash,type:c.type,reasons:c.reasons}),sourceId:source.id,snapshotId:snapshot.snapshotId,oldSnapshotId:before?.snapshotId??null,detectedAt:timestamp,state:ranks[c.risk]>=2?"QUARANTINED":"PENDING"} satisfies ReviewItem));
      const candidates:ApiEntry[]=[], overlays:{id:string;metadata:Record<string,string>}[]=[], acceptedEntries=new Map(before?.entries.map(e=>[e.id,e])??[]);
      let safeUpdates=0;
      for(const c of changes) {
        const incoming=entries.find(e=>e.id===c.id);
        if(!incoming || ranks[c.risk]>=2) continue;
        if(c.type==="ADDED") {
          // Accept a discovery baseline, never a DTT approval. Registration is explicit opt-in.
          acceptedEntries.set(c.id,incoming);
          if(request.policy?.registerCandidates && !existing.has(c.id)) candidates.push(incoming);
        } else if(c.type==="UNCHANGED" && request.policy?.registerCandidates && !existing.has(c.id)) { candidates.push(incoming); } else if(c.type==="CHANGED" && c.risk==="LOW" && request.policy?.safeMetadata) {
          acceptedEntries.set(c.id,incoming);
          if(existing.has(c.id)) {overlays.push({id:c.id,metadata:incoming.metadata});safeUpdates++;}
        }
      }
      const acceptedValues=[...acceptedEntries.values()].sort((a,b)=>a.id.localeCompare(b.id,"en"));
      if(acceptedValues.length>this.limits.maxEntries) throw new SourceRefreshError("SOURCE_TOO_LARGE");
      const acceptedHash=digest({sourceId:source.id,entries:acceptedValues.map(projection),quarantines:[]});
      const nextAccepted:DiscoverySnapshot={...snapshot,snapshotId:`${source.id}:${acceptedHash}`,contentHash:acceptedHash,entries:acceptedValues,itemCounts:{parsed:acceptedValues.length,valid:acceptedValues.length,quarantined:0},validation:"PASS"};
      const summary:RefreshSummary={source:source.id,snapshot:snapshot.snapshotId,added:changes.filter(c=>c.type==="ADDED").length,removed:changes.filter(c=>c.type==="REMOVED").length,changed:changes.filter(c=>c.type==="CHANGED").length,unchanged:changes.filter(c=>c.type==="UNCHANGED").length,quarantined:changes.filter(c=>ranks[c.risk]>=2).length,reviewRequired:proposedReviews.length,safeUpdates,dryRun:request.dryRun??false};
      const result:RefreshResult=structuredClone({summary,snapshot,changes,proposedReviews});
      const nextQueue=[...this.queue]; for(const item of proposedReviews) if(!nextQueue.some(q=>q.reviewId===item.reviewId)) nextQueue.push(item);
      // Never silently discard unresolved review decisions to make room.
      if(nextQueue.filter(q=>q.state==="PENDING"||q.state==="QUARANTINED").length>this.limits.maxHistory) throw new SourceRefreshError("SOURCE_TOO_LARGE");
      const nextSnapshots=[...(this.snapshots.get(source.id)??[]),snapshot].slice(-this.limits.maxSnapshots);
      const events=changes.filter(c=>c.type!=="UNCHANGED").map(c=>proposedReviews.find(q=>q.id===c.id)??({...c,reviewId:digest({source:source.id,snapshot:snapshot.snapshotId,id:c.id}),sourceId:source.id,snapshotId:snapshot.snapshotId,oldSnapshotId:before?.snapshotId??null,detectedAt:timestamp,state:"ACCEPTED"} satisfies ReviewItem));
      const nextHistory=[...this.history,...events].slice(-this.limits.maxHistory);
      const unresolved=nextQueue.filter(q=>q.state==="PENDING"||q.state==="QUARANTINED");
      const closed=nextQueue.filter(q=>q.state==="ACCEPTED"||q.state==="REJECTED");
      const available=this.limits.maxHistory-unresolved.length;
      const retainedQueue=[...unresolved,...(available?closed.slice(-available):[])];
      if(!request.dryRun) {
        // Fully prepared synchronous commit: registry validates the whole batch before assigning maps.
        this.registry.commitDiscovery(candidates,overlays);
        this.accepted.set(source.id,nextAccepted); this.snapshots.set(source.id,nextSnapshots);
        this.queue=retainedQueue; this.history=nextHistory;
      }
      return result;
    } catch(error) { if(error instanceof SourceRefreshError) throw new SourceRefreshError(failureCode(error)); throw new SourceRefreshError("SOURCE_UNKNOWN"); }
    finally {if(timer) clearTimeout(timer);controller.abort();this.busy.delete(source.id);}
  }
}
