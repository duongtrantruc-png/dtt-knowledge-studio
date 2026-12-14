import { createHash } from "node:crypto";
import { rankSkillCandidates } from "./auto-skill-resolver.js";

export type SkillLifecycle = "DISCOVERED" | "SCANNED" | "VERIFIED" | "FOUNDER_APPROVED" | "ACTIVE";
export type SkillRisk = "LOW" | "MEDIUM" | "HIGH";
export type SkillTarget = "CD" | "CE" | "PI" | "DA" | "TT" | "PH" | "LA";
export type SkillReview = { reviewer: "AI"; findings: string[]; authoritative: false };
export type SkillRuntimeBinding = { target: SkillTarget; runtime: string; capabilities: string[] };
export interface SkillRoutingMetadata {summary:string;keywords:string[];aliases:string[]}
export interface SkillManifest { id:string; name:string; version:string; description:string; lifecycle:SkillLifecycle; provenance:{source:string;version:string;hash:string}; permissions:string[]; risk:SkillRisk; capabilities?:string[]; triggers:string[]; routing:SkillTarget[]; runtimeBindings?:SkillRuntimeBinding[]; groups?:string[]; enabled?:boolean; routingMetadata?:SkillRoutingMetadata }
export interface SkillProfile { id:string; groups:string[]; targets?:SkillTarget[] }
export interface SkillAuditEvent { id:string; action:string; at:string; detail?:string }
export interface SkillRouteRequest { target:SkillTarget; task:string; capability?:string; profile?:string; permissions?:string[]; maxRisk?:SkillRisk }
export interface SkillCompatibility { skillId:string; target:SkillTarget; compatible:boolean; permissions:string[]; risk:SkillRisk; capabilities:string[]; runtime?:string; reasons:string[] }
export interface SkillRouteDecision { selected:SkillManifest[]; rejected:Array<{id:string;reasons:string[]}> }
export interface LoadedSkill { manifest:SkillManifest; implementation:unknown }
export interface SkillAdapter { load(manifest:SkillManifest,binding:SkillRuntimeBinding):Promise<unknown>; availability?(manifest:SkillManifest,binding:SkillRuntimeBinding):string[]; projection?<T>(read:()=>T):T; invalidateProjection?():void }

/** The host's authenticated Founder control path must supply the verifier. Evidence alone is not identity proof. */
export interface FounderApprovalEvidence {
  authority:"FOUNDER"; actor:string; skillId:string; decision:"APPROVE"; at:string;
  version:string; provenance:{source:string;version:string;hash:string}; manifestDigest:string; referenceId?:string;
  /** External signed grant; never accepted from an HTTP request. */
  authorityProof?:string;
}
export type FounderEvidenceVerifier = (evidence:FounderApprovalEvidence)=>boolean;
export interface FounderReviewSnapshot {
  manifest:SkillManifest; manifestDigest:string; approval:FounderApprovalEvidence|null;
  profiles:SkillProfile[]; compatibility:SkillCompatibility[];
  runtimeAvailability:Array<{target:SkillTarget; runtime?:string; available:boolean|null; reasons:string[]}>;
}
export interface SkillGovernanceState {
  skills:Array<{id:string;digest:string;lifecycle:SkillLifecycle;enabled:boolean;approval:FounderApprovalEvidence|null;invalidation:"REVOKED"|"INVALIDATED"|null}>;
  audit:SkillAuditEvent[];
  retiredAuditEvents:number;
  usedApprovalReferences:string[];
}

const targets:SkillTarget[]=["CD","CE","PI","DA","TT","PH","LA"];
const risks:SkillRisk[]=["LOW","MEDIUM","HIGH"];
const riskRank:Record<SkillRisk,number>={LOW:0,MEDIUM:1,HIGH:2};
const provenanceHash=/^sha256:[a-f0-9]{8,}$/i;

export function scanSkill(m:SkillManifest):string[]{
  const f:string[]=[];
  if(!m.id||!m.name||!m.version||!m.description)f.push("SKILL_IDENTITY_INVALID");
  if(!m.provenance?.source||!m.provenance?.version||!provenanceHash.test(m.provenance?.hash??""))f.push("SKILL_PROVENANCE_INVALID");
  if(!risks.includes(m.risk))f.push("SKILL_RISK_INVALID");
  if(!m.routing?.length||m.routing.some(x=>!targets.includes(x)))f.push("SKILL_ROUTING_INVALID");
  if(!Array.isArray(m.permissions)||!Array.isArray(m.triggers)||!Array.isArray(m.capabilities??[]))f.push("SKILL_METADATA_INVALID");
  if(m.routingMetadata){const x=m.routingMetadata;
    if(typeof x.summary!=="string"||x.summary.length>1200||!Array.isArray(x.keywords)||x.keywords.length>48||x.keywords.some(t=>typeof t!=="string"||t.length>120)||
      !Array.isArray(x.aliases)||x.aliases.length>16||x.aliases.some(t=>typeof t!=="string"||t.length>120))f.push("SKILL_METADATA_INVALID");
  }
  if(!m.runtimeBindings?.length||m.runtimeBindings.some(b=>!targets.includes(b.target)||!b.runtime||!Array.isArray(b.capabilities)))f.push("SKILL_RUNTIME_BINDING_INVALID");
  if(m.runtimeBindings?.some(b=>!m.routing.includes(b.target)))f.push("SKILL_RUNTIME_TARGET_INVALID");
  return [...new Set(f)];
}

/** An integrity reference for a review snapshot, not a signature or an authentication credential. */
export function skillManifestDigest(m:SkillManifest):string {
  const material={id:m.id,name:m.name,version:m.version,description:m.description,provenance:m.provenance,
    permissions:m.permissions,risk:m.risk,capabilities:m.capabilities??[],triggers:m.triggers,
    routing:m.routing,runtimeBindings:m.runtimeBindings??[],groups:m.groups??[],...(m.routingMetadata?{routingMetadata:m.routingMetadata}:{})};
  return "sha256:"+createHash("sha256").update(JSON.stringify(material)).digest("hex");
}

export class SkillHub {
  private readonly manifests=new Map<string,SkillManifest>();
  private readonly loaded=new Map<string,Promise<LoadedSkill>>();
  private readonly profiles=new Map<string,SkillProfile>();
  private readonly history:SkillAuditEvent[]=[];
  private readonly aiReviews=new Map<string,SkillReview>();
  private readonly approvals=new Map<string,FounderApprovalEvidence>();
  private readonly epochs=new Map<string,number>();
  private persist?: (state:SkillGovernanceState)=>void;
  private storageDenied=false;
  private retiredAuditEvents=0;
  private readonly usedApprovalReferences=new Set<string>();
  private readonly invalidations=new Map<string,"REVOKED"|"INVALIDATED">();
  private restored=false;

  constructor(private readonly adapter:SkillAdapter, private readonly verifyFounderEvidence:FounderEvidenceVerifier=()=>false){}

  private audit(id:string,action:string,detail?:string){
    this.history.push({id,action,detail,at:new Date().toISOString()});
    if(this.persist){
      while(this.history.length>1000){this.history.shift();this.retiredAuditEvents++}
      try {this.persist(this.governanceState())} catch {this.denyDurableState();throw new Error("SKILL_DURABLE_COMMIT_FAILED")}
    }
  }
  governanceState():SkillGovernanceState {
    return structuredClone({skills:this.list().map(m=>({id:m.id,digest:skillManifestDigest(m),lifecycle:m.lifecycle,enabled:m.enabled!==false,approval:this.approvals.get(m.id)??null,invalidation:this.invalidations.get(m.id)??null})),
      audit:this.history,retiredAuditEvents:this.retiredAuditEvents,usedApprovalReferences:[...this.usedApprovalReferences]});
  }
  /** Host startup only. Restore metadata against freshly registered code; never restore runtime objects. */
  restoreGovernance(state:SkillGovernanceState,verifyRecovered:(e:FounderApprovalEvidence)=>boolean){
    if(this.persist||this.loaded.size||this.restored||this.storageDenied)throw new Error("SKILL_RECOVERY_ORDER_INVALID");
    const ids=new Set(this.manifests.keys());
    if(!state||!Array.isArray(state.skills)||state.skills.length>ids.size||!Array.isArray(state.audit)||state.audit.length>1000||
      !Number.isSafeInteger(state.retiredAuditEvents)||state.retiredAuditEvents<0||!Array.isArray(state.usedApprovalReferences)||state.usedApprovalReferences.length>10000||
      state.usedApprovalReferences.some(x=>typeof x!=="string"||!x||x.length>200)||new Set(state.usedApprovalReferences).size!==state.usedApprovalReferences.length||
      state.audit.some(e=>!e||typeof e.id!=="string"||typeof e.action!=="string"||typeof e.at!=="string"||!Number.isFinite(Date.parse(e.at))||(e.detail!==undefined&&typeof e.detail!=="string")))throw new Error("SKILL_DURABLE_STATE_INVALID");
    const seen=new Set<string>();
    for(const row of state.skills){
      if(!row||!row.id||seen.has(row.id)||!ids.delete(row.id)||typeof row.enabled!=="boolean"||typeof row.digest!=="string"||
        !["DISCOVERED","SCANNED","VERIFIED","FOUNDER_APPROVED","ACTIVE"].includes(row.lifecycle)||![null,"REVOKED","INVALIDATED"].includes(row.invalidation)||
        ((row.lifecycle==="ACTIVE"||row.lifecycle==="FOUNDER_APPROVED")&&(!row.approval||row.invalidation!==null)))throw new Error("SKILL_DURABLE_STATE_INVALID");
      seen.add(row.id);
    }
    this.restored=true;
    this.history.splice(0,this.history.length,...structuredClone(state.audit).map(e=>({...e,detail:e.detail})));this.retiredAuditEvents=state.retiredAuditEvents;
    for(const ref of state.usedApprovalReferences)this.usedApprovalReferences.add(ref);
    for(const row of state.skills){
      const current=this.raw(row.id),approval=row.approval;
      const approved=row.lifecycle==="ACTIVE"||row.lifecycle==="FOUNDER_APPROVED";
      const exact=row.digest===skillManifestDigest(current)&&(!approved||(!!approval&&approval.skillId===row.id&&approval.version===current.version&&
        approval.manifestDigest===row.digest&&approval.provenance?.source===current.provenance.source&&approval.provenance.version===current.provenance.version&&
        approval.provenance.hash===current.provenance.hash&&!!approval.referenceId&&this.usedApprovalReferences.has(approval.referenceId)&&verifyRecovered(approval)));
      const runtime=["VERIFIED","FOUNDER_APPROVED","ACTIVE"].includes(row.lifecycle)?this.runtimeReasons(current).length===0:true;
      if(!exact||!runtime){
        this.manifests.set(row.id,{...current,lifecycle:"DISCOVERED",enabled:false});this.approvals.delete(row.id);
        this.invalidations.set(row.id,"INVALIDATED");
        this.audit(row.id,"RECOVERY_INVALIDATE",!exact?"Current manifest or trusted approval does not match":"Current runtime/provenance unavailable");
      }else{
        this.manifests.set(row.id,{...current,lifecycle:row.lifecycle,enabled:row.enabled});
        if(row.invalidation)this.invalidations.set(row.id,row.invalidation);
        if(approved)this.approvals.set(row.id,structuredClone(approval!));
      }
    }
  }
  attachGovernancePersistence(commit:(state:SkillGovernanceState)=>void){
    if(this.persist||this.storageDenied)throw new Error("SKILL_DURABLE_STATE_UNAVAILABLE");
    this.persist=commit;
    while(this.history.length>1000){this.history.shift();this.retiredAuditEvents++}
    try{commit(this.governanceState())}catch{this.denyDurableState();throw new Error("SKILL_DURABLE_COMMIT_FAILED")}
  }
  denyDurableState(){this.storageDenied=true;for(const id of this.manifests.keys())this.invalidate(id)}
  durableStateUsable(){return !this.storageDenied}
  governanceInvalidation(id:string){return this.invalidations.get(id)??null}
  private writable(){if(this.storageDenied)throw new Error("SKILL_DURABLE_STATE_UNAVAILABLE")}
  private raw(id:string){const x=this.manifests.get(id);if(!x)throw new Error("SKILL_NOT_FOUND");return x}
  private binding(s:SkillManifest,t:SkillTarget){return s.runtimeBindings?.find(b=>b.target===t)}
  private invalidate(id:string){this.epochs.set(id,(this.epochs.get(id)??0)+1);for(const k of this.loaded.keys())if(k.startsWith(id+"@"))this.loaded.delete(k)}
  private approvalCurrent(s:SkillManifest){const a=this.approvals.get(s.id);return !!a&&a.manifestDigest===skillManifestDigest(s)&&a.version===s.version&&
    a.provenance.source===s.provenance.source&&a.provenance.version===s.provenance.version&&a.provenance.hash===s.provenance.hash}
  private runtimeReasons(s:SkillManifest){this.adapter.invalidateProjection?.();const reasons:string[]=[];for(const target of s.routing){const b=this.binding(s,target);if(!b)reasons.push("SKILL_RUNTIME_BINDING_MISSING");else if(this.adapter.availability)reasons.push(...this.adapter.availability(s,b))}return [...new Set(reasons)]}

  register(m:SkillManifest){
    const f=scanSkill(m);if(f.length)throw new Error(f[0]);
    if(m.lifecycle!=="DISCOVERED")throw new Error("SKILL_LIFECYCLE_TRANSITION_INVALID");
    if(this.manifests.has(m.id))throw new Error("SKILL_ALREADY_REGISTERED");
    this.manifests.set(m.id,structuredClone({...m,capabilities:m.capabilities??[],enabled:m.enabled??true}));
    this.audit(m.id,"REGISTER");
  }
  list(){return [...this.manifests.values()].map(x=>structuredClone(x))}
  get(id:string){const x=this.manifests.get(id);return x?structuredClone(x):undefined}
  auditHistory(id?:string){return structuredClone(id?this.history.filter(x=>x.id===id):this.history)}

  review(id:string):FounderReviewSnapshot {
    return this.withProjection(()=>this.reviewSnapshot(id));
  }
  /** Synchronous read projection only; adapter observations never survive this call. */
  withProjection<T>(read:()=>T):T {return this.adapter.projection?this.adapter.projection(read):read()}
  private reviewSnapshot(id:string):FounderReviewSnapshot {
    const m=this.raw(id);
    const profiles=[...this.profiles.values()].filter(p=>m.groups?.some(g=>p.groups.includes(g))).map(p=>structuredClone(p));
    const compatibility=targets.map(target=>this.compatibility(m,{target,task:"",permissions:m.permissions}));
    const runtimeAvailability=targets.map(target=>{
      const b=this.binding(m,target);
      if(!b)return {target,runtime:undefined,available:false,reasons:["SKILL_RUNTIME_BINDING_MISSING"]};
      if(!this.adapter.availability)return {target,runtime:b.runtime,available:null,reasons:["SKILL_RUNTIME_AVAILABILITY_UNKNOWN"]};
      const reasons=this.adapter.availability(m,b);
      return {target,runtime:b.runtime,available:reasons.length===0,reasons};
    });
    return structuredClone({manifest:m,manifestDigest:skillManifestDigest(m),approval:this.approvals.get(id)??null,profiles,compatibility,runtimeAvailability});
  }

  /** Only discovery review steps are public transitions. Approval and activation have separate gates. */
  transition(id:string,next:SkillLifecycle){
    this.writable();
    const c=this.raw(id);
    if(!((c.lifecycle==="DISCOVERED"&&next==="SCANNED")||(c.lifecycle==="SCANNED"&&next==="VERIFIED")))throw new Error("SKILL_LIFECYCLE_TRANSITION_INVALID");
    const issues=scanSkill(c);if(issues.length)throw new Error(issues[0]);
    if(next==="VERIFIED"){const runtime=this.runtimeReasons(c);if(runtime.length)throw new Error(runtime[0])}
    const u={...c,lifecycle:next};this.manifests.set(id,u);this.audit(id,next==="SCANNED"?"SCAN":"VERIFY",skillManifestDigest(u));
    return structuredClone(u);
  }

  approve(id:string,evidence:FounderApprovalEvidence){
    this.writable();
    const c=this.raw(id);
    if(c.lifecycle!=="VERIFIED")throw new Error("SKILL_LIFECYCLE_TRANSITION_INVALID");
    if(!evidence||evidence.authority!=="FOUNDER"||evidence.decision!=="APPROVE"||!evidence.actor||
      !Number.isFinite(Date.parse(evidence.at))||evidence.skillId!==id||evidence.version!==c.version||
      evidence.provenance?.source!==c.provenance.source||evidence.provenance.version!==c.provenance.version||
      evidence.provenance.hash!==c.provenance.hash||evidence.manifestDigest!==skillManifestDigest(c))throw new Error("SKILL_FOUNDER_EVIDENCE_INVALID");
    if(evidence.authorityProof&&evidence.referenceId&&this.usedApprovalReferences.has(evidence.referenceId))throw new Error("SKILL_FOUNDER_EVIDENCE_REPLAYED");
    if(!this.verifyFounderEvidence(evidence))throw new Error("SKILL_FOUNDER_AUTHORITY_DENIED");
    if(this.usedApprovalReferences.size>=10000)throw new Error("SKILL_APPROVAL_REFERENCE_LIMIT");
    const issues=[...scanSkill(c),...this.runtimeReasons(c)];if(issues.length)throw new Error(issues[0]);
    this.approvals.set(id,structuredClone(evidence));
    this.invalidations.delete(id);
    if(evidence.authorityProof&&evidence.referenceId)this.usedApprovalReferences.add(evidence.referenceId);
    const u={...c,lifecycle:"FOUNDER_APPROVED" as const};this.manifests.set(id,u);
    this.audit(id,"FOUNDER_APPROVE",JSON.stringify({actor:evidence.actor,version:evidence.version,
      provenance:evidence.provenance,manifestDigest:evidence.manifestDigest,referenceId:evidence.referenceId??null}));
    return structuredClone(u);
  }

  activate(id:string){
    this.writable();
    const c=this.raw(id);
    if(c.lifecycle!=="FOUNDER_APPROVED")throw new Error("SKILL_LIFECYCLE_TRANSITION_INVALID");
    if(!this.approvalCurrent(c))throw new Error("SKILL_APPROVAL_STALE");
    if(c.enabled===false)throw new Error("SKILL_DISABLED");
    const issues=[...scanSkill(c),...this.runtimeReasons(c)];if(issues.length)throw new Error(issues[0]);
    const u={...c,lifecycle:"ACTIVE" as const};this.manifests.set(id,u);this.audit(id,"ACTIVATE",skillManifestDigest(u));
    return structuredClone(u);
  }

  setEnabled(id:string,enabled:boolean){
    this.writable();
    const c=this.raw(id);
    if(enabled&&!(c.lifecycle==="FOUNDER_APPROVED"||c.lifecycle==="ACTIVE"))throw new Error("SKILL_APPROVAL_REQUIRED");
    if(enabled&&!this.approvalCurrent(c))throw new Error("SKILL_APPROVAL_STALE");
    if(enabled){const issues=[...scanSkill(c),...this.runtimeReasons(c)];if(issues.length)throw new Error(issues[0])}
    const u={...c,enabled};this.manifests.set(id,u);this.invalidate(id);this.audit(id,enabled?"ENABLE":"DISABLE");
    return structuredClone(u);
  }

  /** Revoke resets governance to discovery; simple enable cannot restore authority. */
  revoke(id:string){
    this.writable();const c=this.raw(id);this.invalidations.set(id,"REVOKED");this.approvals.delete(id);this.invalidate(id);
    const u={...c,lifecycle:"DISCOVERED" as const,enabled:false};this.manifests.set(id,u);
    this.audit(id,"REVOKE",skillManifestDigest(c));return structuredClone(u);
  }

  /** Any material revision starts a new review and approval cycle. */
  revise(id:string,next:SkillManifest){
    this.writable();
    const c=this.raw(id);if(next.id!==id)throw new Error("SKILL_ID_MISMATCH");
    const issues=scanSkill(next);if(issues.length)throw new Error(issues[0]);
    this.approvals.delete(id);this.invalidate(id);
    this.invalidations.set(id,"INVALIDATED");
    const u=structuredClone({...next,lifecycle:"DISCOVERED" as const,enabled:false});this.manifests.set(id,u);
    this.audit(id,"REVISE",`${skillManifestDigest(c)}->${skillManifestDigest(u)}`);return structuredClone(u);
  }

  defineProfile(p:SkillProfile){if(!p.id||!p.groups.length)throw new Error("SKILL_PROFILE_INVALID");this.profiles.set(p.id,structuredClone(p))}
  recordAiReview(id:string,findings:string[]){this.raw(id);const r:SkillReview={reviewer:"AI",findings:[...findings],authoritative:false};this.aiReviews.set(id,r);this.audit(id,"AI_REVIEW",findings.join("|"));return structuredClone(r)}

  compatibility(s:SkillManifest,r:SkillRouteRequest):SkillCompatibility{
    const z:string[]=[],b=this.binding(s,r.target),g=new Set(r.permissions??[]);
    if(this.storageDenied)z.push("SKILL_DURABLE_STATE_UNAVAILABLE");
    if(s.lifecycle!=="ACTIVE")z.push("SKILL_NOT_ACTIVE");
    if(s.enabled===false)z.push("SKILL_DISABLED");
    if(s.lifecycle==="ACTIVE"&&!this.approvalCurrent(s))z.push("SKILL_APPROVAL_STALE");
    if(!s.routing.includes(r.target))z.push("SKILL_TARGET_NOT_ALLOWED");
    if(!b)z.push("SKILL_RUNTIME_BINDING_MISSING");
    if(s.permissions.some(p=>!g.has(p)))z.push("SKILL_PERMISSION_DENIED");
    if(r.maxRisk&&riskRank[s.risk]>riskRank[r.maxRisk])z.push("SKILL_RISK_EXCEEDED");
    if(r.capability&&!(s.capabilities??[]).includes(r.capability))z.push("SKILL_CAPABILITY_MISMATCH");
    if(r.capability&&b&&!b.capabilities.includes(r.capability))z.push("SKILL_RUNTIME_CAPABILITY_MISSING");
    if(scanSkill(s).includes("SKILL_PROVENANCE_INVALID"))z.push("SKILL_PROVENANCE_INVALID");
    if(b&&this.adapter.availability)z.push(...this.adapter.availability(s,b));
    const p=r.profile?this.profiles.get(r.profile):undefined;
    if(r.profile&&!p)z.push("SKILL_PROFILE_NOT_FOUND");
    if(p&&(!s.groups?.some(x=>p.groups.includes(x))||(p.targets&&!p.targets.includes(r.target))))z.push("SKILL_PROFILE_MISMATCH");
    return {skillId:s.id,target:r.target,compatible:z.length===0,permissions:[...s.permissions],risk:s.risk,capabilities:[...(s.capabilities??[])],runtime:b?.runtime,reasons:z};
  }
  matrix():SkillCompatibility[]{return this.list().flatMap(s=>targets.map(t=>{const b=this.binding(s,t);return{skillId:s.id,target:t,compatible:s.routing.includes(t)&&!!b,permissions:[...s.permissions],risk:s.risk,capabilities:[...(s.capabilities??[])],runtime:b?.runtime,reasons:[]}}))}
  decide(r:SkillRouteRequest):SkillRouteDecision{
    const manifests=this.list(),ranked=rankSkillCandidates(manifests,r),selected:SkillManifest[]=[],rejected:Array<{id:string;reasons:string[]}>=[];
    const scores=new Map(ranked.map(row=>[row.manifest.id,row.score]));
    for(const s of manifests){
      if(!scores.has(s.id)){rejected.push({id:s.id,reasons:["SKILL_TRIGGER_MISMATCH"]});continue}
      const c=this.compatibility(s,r);
      if(!c.compatible){rejected.push({id:s.id,reasons:c.reasons});continue}
      selected.push(s);
    }
    selected.sort((a,b)=>(scores.get(b.id)!-scores.get(a.id)!)||riskRank[a.risk]-riskRank[b.risk]||a.permissions.length-b.permissions.length||a.id.localeCompare(b.id));
    const minimum=selected.slice(0,1);this.audit(r.target,"ROUTE",minimum.map(s=>s.id).join(",")||"NONE");
    return {selected:minimum,rejected};
  }
  route(r:SkillRouteRequest){return this.decide(r).selected}

  async load(id:string,target:SkillTarget,permissions:string[]=[]){
    this.adapter.invalidateProjection?.();
    const m=this.raw(id),c=this.compatibility(m,{target,task:"",permissions});if(!c.compatible)throw new Error(c.reasons[0]);
    const b=this.binding(m,target)!,key=id+"@"+target,epoch=this.epochs.get(id)??0;
    let p=this.loaded.get(key);
    if(!p){
      p=this.adapter.load(structuredClone(m),structuredClone(b)).then(implementation=>{
        this.adapter.invalidateProjection?.();
        if((this.epochs.get(id)??0)!==epoch||!this.compatibility(this.raw(id),{target,task:"",permissions}).compatible)throw new Error("SKILL_LOAD_INVALIDATED");
        const guarded=implementation&&typeof implementation==="object"?new Proxy({}, {
          get:(_object,property)=>{
            const value=Reflect.get(implementation,property);
            if(typeof value!=="function")return value;
            return (...args:unknown[])=>{
              this.adapter.invalidateProjection?.();
              if((this.epochs.get(id)??0)!==epoch||!this.compatibility(this.raw(id),{target,task:"",permissions}).compatible)throw new Error("SKILL_EXECUTION_REVOKED");
              return Reflect.apply(value,implementation,args);
            };
          }
        }):implementation;
        return {manifest:structuredClone(m),implementation:guarded};
      });
      this.loaded.set(key,p);this.audit(id,"LAZY_LOAD",target);
      const pending=p;p.catch(()=>{if(this.loaded.get(key)===pending)this.loaded.delete(key)});
    }
    return p;
  }
  async activateFor(r:SkillRouteRequest){const out:LoadedSkill[]=[];for(const s of this.route(r))out.push(await this.load(s.id,r.target,r.permissions??[]));return out}
}
