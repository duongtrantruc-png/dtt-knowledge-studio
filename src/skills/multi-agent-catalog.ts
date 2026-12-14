import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { SkillHub } from "./skill-hub.js";
import type { FounderEvidenceVerifier, SkillAdapter, SkillManifest, SkillRuntimeBinding, SkillRisk, SkillTarget } from "./skill-hub.js";
import { PiSkillRuntimeAdapter, PI_READ_ID, createPiReadManifest } from "./pi-runtime-adapter.js";
import { SkillConsumer } from "./skill-consumer.js";
import { AntigravitySkillAdapter, antigravitySourceRoot, readAntigravityExternalCatalog, createExternalSkillManifest } from "./external-antigravity-catalog.js";
import type { ExternalSkillCatalogEntry } from "./external-antigravity-catalog.js";
import { AgencySkillAdapter, AGENCY_BATCH1_SPECS, createAgencySpecialistManifest } from "./agency-specialists-catalog.js";
import { BRAND_LOGO_SKILL_ID, BrandLogoDraftSkillAdapter, createBrandLogoDraftManifest } from "./brand-logo-draft-candidate.js";

const runFile=promisify(execFile);
const appsRoot=resolve(dirname(fileURLToPath(import.meta.url)),"../../..");
const source=(relative:string)=>resolve(appsRoot,relative);

interface SourceFile { path:string; hash:string }
interface CandidateSpec {
  id:string; target:SkillTarget; name:string; version:string; description:string; revision:string;
  source:SourceFile; runtimeFile?:SourceFile; evidenceFiles:SourceFile[];
  runtime:string; risk:SkillRisk; permissions:string[]; triggers:string[];
}
const file=(relative:string,hash:string):SourceFile=>({path:source(relative),hash:`sha256:${hash}`});

/** Exact physical source and runtime bytes audited for P5. Other consumers remain unregistered. */
export const DTT_P5_CANDIDATES:readonly CandidateSpec[]=[
  {
    id:"dtt.cd.capability-registry.list",target:"CD",name:"CD Read-Only Capability Discovery",version:"1.5.1",
    description:"Lists CD's registered app capability profiles; this does not grant workspace authority.",
    revision:"28a13bfbed7e40f8226e82c732d09b09008ec265",
    source:file("ChatDTT/src/registry/capabilityRegistry.ts","ec13b30c7423f7f449d3915b060954ea678a89458af39e987e5a57bf8b30dde5"),
    runtimeFile:file("ChatDTT/dist/registry/capabilityRegistry.js","507e5d14f4882e17b15e5e1e0ef854cdb7a854d42f0866d5a98bad234b78a905"),
    evidenceFiles:[file("ChatDTT/src/registry/systemRegistry.ts","973c62999548b08fed637291d792cb6c67af971bbe9cf99a973a6a4f29313fbc"),file("ChatDTT/dist/registry/systemRegistry.js","7f00647433365b428ac283f48b0644ce89852159b553e5ea646f90c84133798e")],
    runtime:"chatdtt:CapabilityRegistry.list",risk:"MEDIUM",permissions:["registry.read"],triggers:["capability discovery"]
  },
  {
    id:"dtt.ce.skill-registry.resolve",target:"CE",name:"CE Built-In Skill Resolution",version:"1.0.0",
    description:"Resolves the real CE performance-analysis recipe metadata; it does not run performance analysis.",
    revision:"02fb22f3225bc4ee192480afad2e0e9e93db9d0d",
    source:file("CC_NEW/src/intelligence/skills/registry.ts","17efbdfe84927049bb0fd01b184d357e52efe22e1983d26e6de6dafcd70280e9"),
    evidenceFiles:[file("CC_NEW/src/intelligence/skills/built-in-skills.ts","885afa95345deadf03cdbebd921a5db1c8a81ea30a7ee07c4419c74c26cf21cd"),file("CC_NEW/node_modules/tsx/dist/loader.mjs","7e3dba3b9b862a5fa1c741d54fc921ee8b17fc7a4d0087fa64e42a32142cf03d")],
    runtime:"cc-new:SkillRegistry.resolveSkill",risk:"LOW",permissions:[],triggers:["skill resolution"]
  },
  {
    id:"dtt.da.governance.validateWorkspaceBinding",target:"DA",name:"DA Workspace Binding Assessment",version:"1.0.0",
    description:"Reports DA's current workspace binding assessment; the result is diagnostic and grants no authority.",
    revision:"4262a836aff076e4266c524ffc5a72e19cd2735e",
    source:file("DTT_DA_RUNTIME/src/governance.js","33c828cfe4e0202eaaccb1c3d920ca2915f0851f82df3b927b03a3f678c03263"),
    evidenceFiles:[],runtime:"dtt-da-runtime:validateWorkspaceBinding",risk:"LOW",permissions:["workspace.binding.read"],triggers:["workspace binding"]
  },
  {
    id:"dtt.tt.executive-registry.getActor",target:"TT",name:"TT Executive Actor Metadata",version:"0.2.0",
    description:"Reads TT's own actor descriptor from its ExecutiveCapabilityRegistry; it does not invoke an actor.",
    revision:"22320cbb584757ef668024b28637933134292da8+worktree",
    source:file("TT/src/capability-registry.ts","65a03469e9f04fd560bb322c9f976d5c269f028dc4e0361e5970e13e3a54c62c"),
    runtimeFile:file("TT/dist/src/capability-registry.js","89c01effad86761e1d26cd63e5a18e9b6013026fa9d84b628ffb19fcad3aefe2"),
    evidenceFiles:[],runtime:"tt:ExecutiveCapabilityRegistry.getActor",risk:"LOW",permissions:[],triggers:["actor metadata"]
  },
  {
    id:"dtt.ph.skill-router.route",target:"PH",name:"PH Local Skill Route Metadata",version:"0.1.0",
    description:"Resolves the PH life.second-thought route; it does not perform the personal-life skill.",
    revision:"6a76fe24c8db0e1f222382cb5534066547c4103c",
    source:file("PH/src/core/skillRouter.ts","c1a1bd0481eaf1a7398e7c1741a42037d10c5cf65fa9697b8ecba02c5d61d47a"),
    runtimeFile:file("PH/dist/core/skillRouter.js","6061a19ea8841233dbf502d6159bb65363f81f99a313dd78f45bcc712e580f7a"),
    evidenceFiles:[file("PH/src/skills/catalog.ts","080494e296e7719d6cd5ab4e1079360f0deb6a8bbdd149d970d18ac38724ef38"),file("PH/dist/skills/catalog.js","828d96befa6d23a977c49297521228656674d373554e51027ac217d9870579b4")],
    runtime:"ph:PHSkillRouter.route",risk:"LOW",permissions:[],triggers:["skill route"]
  },
  {
    id:"dtt.la.legal-source.verdict",target:"LA",name:"LA Legal Evidence Verdict",version:"1.0.0",
    description:"Assesses supplied legal-source evidence and temporal applicability; it does not retrieve law or give legal advice.",
    revision:"b27c13e1cc35fc8d728d82965de6b506dc594f0d",
    source:file("DTT_LA_RUNTIME/src/core/legal-source.mjs","f386e3abe0ed02e3479a92b51bb4793631801ba46bc7b8006502b6af6cfa9ef3"),
    evidenceFiles:[],runtime:"dtt-la-runtime:legalSourceVerdict",risk:"MEDIUM",permissions:["legal.evidence.read"],triggers:["legal evidence"]
  }
];

// The exported audit catalog must not let callers rewrite the adapter's trust anchors.
for (const spec of DTT_P5_CANDIDATES) {
  Object.freeze(spec.source);
  if (spec.runtimeFile) Object.freeze(spec.runtimeFile);
  spec.evidenceFiles.forEach(Object.freeze);
  Object.freeze(spec.evidenceFiles);
  Object.freeze(spec.permissions);
  Object.freeze(spec.triggers);
  Object.freeze(spec);
}
Object.freeze(DTT_P5_CANDIDATES);

const piEvidence = [
  file("DTT_PI_RUNTIME/src/plugins/capability-contract.js", "dfcf58d743b59244b490d98b8e96c8a7db26f63cc043e57d5effdd25d56184f0"),
  file("DTT_PI_RUNTIME/src/plugins/pi-plugin-adapter.js", "b745b8f849f886bd44ec70d9825373013ba2ab9fe391307c25ebe684b5a9a01a")
];

function actualHash(path:string):string { return "sha256:"+createHash("sha256").update(readFileSync(path)).digest("hex"); }
function checkFiles(spec:CandidateSpec):string[] {
  try {for(const item of [spec.source,...(spec.runtimeFile?[spec.runtimeFile]:[]),...spec.evidenceFiles])if(actualHash(item.path)!==item.hash)return ["SKILL_PROVENANCE_MISMATCH"]}
  catch {return ["SKILL_RUNTIME_UNAVAILABLE"]}
  return [];
}

export function createP5Manifest(spec:CandidateSpec):SkillManifest {
  return {id:spec.id,name:spec.name,version:spec.version,description:spec.description,lifecycle:"DISCOVERED",
    provenance:{source:spec.source.path,version:spec.revision,hash:spec.source.hash},permissions:[...spec.permissions],
    risk:spec.risk,capabilities:[spec.id],triggers:[...spec.triggers],routing:[spec.target],
    runtimeBindings:[{target:spec.target,runtime:spec.runtime,capabilities:[spec.id]}],enabled:true};
}

export class DttModuleSkillAdapter implements SkillAdapter {
  private readonly specs=new Map(DTT_P5_CANDIDATES.map(s=>[s.id,s]));
  availability(manifest:SkillManifest,binding:SkillRuntimeBinding):string[] {
    const spec=this.specs.get(manifest.id);
    if(!spec||binding.target!==spec.target||binding.runtime!==spec.runtime||
      binding.capabilities.length!==1||binding.capabilities[0]!==spec.id||
      manifest.capabilities?.length!==1||manifest.capabilities[0]!==spec.id||manifest.routing.length!==1||manifest.routing[0]!==spec.target||
      manifest.runtimeBindings?.length!==1)
      return ["SKILL_RUNTIME_BINDING_UNSUPPORTED"];
    if(manifest.version!==spec.version||manifest.provenance.source!==spec.source.path||
      manifest.provenance.version!==spec.revision||manifest.provenance.hash!==spec.source.hash||
      manifest.name!==spec.name||manifest.description!==spec.description||manifest.risk!==spec.risk||
      JSON.stringify(manifest.permissions)!==JSON.stringify(spec.permissions)||JSON.stringify(manifest.triggers)!==JSON.stringify(spec.triggers))
      return ["SKILL_PROVENANCE_INVALID"];
    return checkFiles(spec);
  }
  async load(manifest:SkillManifest,binding:SkillRuntimeBinding):Promise<unknown> {
    const issues=this.availability(manifest,binding);if(issues.length)throw new Error(issues[0]);
    const spec=this.specs.get(manifest.id)!;
    if(spec.target==="CE")return Object.freeze({capabilityId:spec.id,execute:async()=>{
      const drift=this.availability(manifest,binding);if(drift.length)throw new Error(drift[0]);
      const loader=source("CC_NEW/node_modules/tsx/dist/loader.mjs");
      try {readFileSync(loader)} catch {throw new Error("SKILL_RUNTIME_UNAVAILABLE")}
      const code="const m=await import(process.argv[1]);const r=new m.SkillRegistry().resolveSkill('performance-analysis');process.stdout.write(JSON.stringify({status:r.status,id:r.skill?.id,name:r.skill?.name,safetyLevel:r.skill?.safetyLevel}));";
      const {stdout}=await runFile(process.execPath,["--import",pathToFileURL(loader).href,"--input-type=module","-e",code,pathToFileURL(spec.source.path).href],
        {cwd:source("CC_NEW"),timeout:15000,maxBuffer:1024*1024});
      const result=JSON.parse(stdout) as {status:string;id?:string;safetyLevel?:string};
      if(result.status!=="resolved"||result.id!=="performance-analysis"||result.safetyLevel!=="read_only")throw new Error("SKILL_RUNTIME_RESULT_INVALID");
      return result;
    }});
    let module:Record<string,unknown>;
    try {module=await import(pathToFileURL((spec.runtimeFile??spec.source).path).href) as Record<string,unknown>}
    catch {throw new Error("SKILL_RUNTIME_UNAVAILABLE")}
    const execute=(params:Record<string,unknown>={})=>{
      const drift=this.availability(manifest,binding);if(drift.length)throw new Error(drift[0]);
      if(spec.target==="CD"){
        const registry=module.CapabilityRegistry as {list?:()=>unknown}|undefined;
        if(typeof registry?.list!=="function")throw new Error("SKILL_RUNTIME_CAPABILITY_MISSING");
        const result=registry.list() as {mode?:string;apps?:unknown[]};
        if(result?.mode!=="READ_ONLY_DISCOVERY"||!Array.isArray(result.apps))throw new Error("SKILL_RUNTIME_RESULT_INVALID");
        return result;
      }
      if(spec.target==="DA"){
        if(typeof params.workspace!=="string"||!isAbsolute(params.workspace))throw new Error("SKILL_INPUT_INVALID");
        const fn=module.validateWorkspaceBinding as ((workspace:string)=>unknown)|undefined;
        if(typeof fn!=="function")throw new Error("SKILL_RUNTIME_CAPABILITY_MISSING");
        const result=fn(params.workspace) as {authorized?:boolean};
        if(typeof result?.authorized!=="boolean")throw new Error("SKILL_RUNTIME_RESULT_INVALID");
        return result;
      }
      if(spec.target==="TT"){
        const Registry=module.ExecutiveCapabilityRegistry as (new()=>{getActor:(id:string)=>unknown})|undefined;
        if(typeof Registry!=="function")throw new Error("SKILL_RUNTIME_CAPABILITY_MISSING");
        const result=new Registry().getActor("TT") as {identity?:string}|undefined;
        if(result?.identity!=="TT")throw new Error("SKILL_RUNTIME_RESULT_INVALID");
        return result;
      }
      if(spec.target==="PH"){
        const Router=module.PHSkillRouter as (new()=>{route:(id:string)=>unknown})|undefined;
        if(typeof Router!=="function")throw new Error("SKILL_RUNTIME_CAPABILITY_MISSING");
        const result=new Router().route("life.second-thought") as {executor?:string;skill?:{id?:string}}|null;
        if(result?.executor!=="PH"||result.skill?.id!=="life.second-thought")throw new Error("SKILL_RUNTIME_RESULT_INVALID");
        return result;
      }
      if(spec.target==="LA"){
        if(!params.record||typeof params.record!=="object"||Array.isArray(params.record))throw new Error("SKILL_INPUT_INVALID");
        const normalize=module.normalizeLegalSource as ((x:unknown)=>unknown)|undefined;
        const verdict=module.legalSourceVerdict as ((record:unknown,asOf?:unknown)=>unknown)|undefined;
        if(typeof normalize!=="function"||typeof verdict!=="function")throw new Error("SKILL_RUNTIME_CAPABILITY_MISSING");
        const result=verdict(normalize(params.record),params.asOfDate) as {status?:string};
        if(!["UNKNOWN","NOT_APPLICABLE","SUPPORTED"].includes(result?.status??""))throw new Error("SKILL_RUNTIME_RESULT_INVALID");
        return result;
      }
      throw new Error("SKILL_RUNTIME_BINDING_UNSUPPORTED");
    };
    return Object.freeze({capabilityId:spec.id,execute});
  }
}

export class DttSharedCatalogAdapter implements SkillAdapter {
  constructor(private readonly external?:AntigravitySkillAdapter, private readonly agency?:AgencySkillAdapter, private readonly brandLogo:SkillAdapter=new BrandLogoDraftSkillAdapter()){}
  projection<T>(read:()=>T):T {return this.external?this.external.projection(read):read()}
  invalidateProjection(){this.external?.invalidateProjection()}
  private readonly pi=new PiSkillRuntimeAdapter();
  private readonly modules=new DttModuleSkillAdapter();
  availability(m:SkillManifest,b:SkillRuntimeBinding){
    if(m.id===BRAND_LOGO_SKILL_ID)return this.brandLogo.availability?this.brandLogo.availability(m,b):[];
    if(m.id.startsWith("agency:"))return this.agency?.availability(m,b)??["AGENCY_SKILL_NOT_FOUND"];
    if(m.id.startsWith("antigravity:"))return this.external?.availability(m,b)??["EXTERNAL_SKILL_NOT_FOUND"];
    if(m.id!==PI_READ_ID)return this.modules.availability(m,b);
    const reasons=this.pi.availability(m,b);
    try {if(piEvidence.some(item=>actualHash(item.path)!==item.hash))reasons.push("SKILL_PROVENANCE_MISMATCH")}
    catch {reasons.push("SKILL_RUNTIME_UNAVAILABLE")}
    return [...new Set(reasons)];
  }
  load(m:SkillManifest,b:SkillRuntimeBinding){
    if(m.id===BRAND_LOGO_SKILL_ID)return this.brandLogo.load(m,b);
    if(m.id.startsWith("agency:"))return this.agency?.load(m,b)??Promise.reject(new Error("AGENCY_SKILL_NOT_FOUND"));
    if(m.id.startsWith("antigravity:"))return this.external?.load(m,b)??Promise.reject(new Error("EXTERNAL_SKILL_NOT_FOUND"));
    const reasons=this.availability(m,b);
    if(reasons.length)return Promise.reject(new Error(reasons[0]));
    return m.id===PI_READ_ID?this.pi.load(m,b):this.modules.load(m,b);
  }
}

export interface SharedExternalCatalogOptions { root?:string; indexPath?:string; entries?:ExternalSkillCatalogEntry[] }
export function createDttSharedSkillHub(verifyFounderEvidence?:FounderEvidenceVerifier,external?:SharedExternalCatalogOptions,agencyOptions?:{root?:string},brandLogoAdapter?:SkillAdapter):SkillHub {
  const root=external?.root??antigravitySourceRoot();
  // External source configuration opts the existing Hub into the shared index.
  // Hosts without that library keep their existing durable candidate set.
  const entries=external?.entries??(external||process.env.DTT_ANTIGRAVITY_SKILLS_ROOT?readAntigravityExternalCatalog(external?.indexPath):[]);
  const agencyAdapter = new AgencySkillAdapter(agencyOptions?.root);
  const logoAdapter = brandLogoAdapter ?? new BrandLogoDraftSkillAdapter();
  const hub=new SkillHub(new DttSharedCatalogAdapter(new AntigravitySkillAdapter(entries,root), agencyAdapter, logoAdapter),verifyFounderEvidence);
  hub.register(createPiReadManifest());
  for(const spec of DTT_P5_CANDIDATES)hub.register(createP5Manifest(spec));
  for(const entry of entries)hub.register(createExternalSkillManifest(entry,root));
  for(const spec of AGENCY_BATCH1_SPECS) {
    hub.register(createAgencySpecialistManifest(spec, agencyOptions?.root));
  }
  hub.register(createBrandLogoDraftManifest());
  return hub;
}

export interface ConsumerReadinessRow {
  target:SkillTarget; readiness:"INTEGRATED"|"NOT_READY"; candidate:string|null;
  provenance:"VERIFIED"|"MISMATCH"|"UNASSESSED"; runtimeBinding:"AVAILABLE"|"UNAVAILABLE"|"UNKNOWN";
  governance:string; advertisementEligible:boolean; e2e:"PASS"|"NOT_RUN";
  reason?:string;
}
const consumerOrder:SkillTarget[]=["CD","CE","PI","DA","TT","PH","LA"];
/** PASS is supplied only after a caller has actually run the real integration path. */
export function buildConsumerReadinessMatrix(hub:SkillHub,proven:Partial<Record<SkillTarget,boolean>>={}):ConsumerReadinessRow[] {
  return consumerOrder.map(target=>{
    const spec=DTT_P5_CANDIDATES.find(s=>s.target===target);
    const id=target==="PI"?PI_READ_ID:spec?.id;
    if(!id)return {target,readiness:"NOT_READY",candidate:null,provenance:"UNASSESSED",runtimeBinding:"UNKNOWN",governance:"NONE",advertisementEligible:false,e2e:"NOT_RUN",reason:"No candidate registered for DTT consumer"};
    const manifest=hub.get(id),review=manifest?hub.review(id):null;
    const state=review?.runtimeAvailability.find(x=>x.target===target);
    const advertised=manifest?new SkillConsumer(hub,target).advertise({capability:id,permissions:manifest.permissions,maxRisk:manifest.risk}).some(x=>x.id===id):false;
    const ready=state?.available===true;
    const provenance=ready?"VERIFIED":state?.reasons.some(x=>x.includes("PROVENANCE"))?"MISMATCH":"UNASSESSED";
    return {target,readiness:ready?"INTEGRATED":"NOT_READY",candidate:id,
      provenance,
      runtimeBinding:state?.available===true?"AVAILABLE":state?.available===false?"UNAVAILABLE":"UNKNOWN",
      governance:manifest?.lifecycle??"MISSING",advertisementEligible:advertised,e2e:ready&&proven[target]?"PASS":"NOT_RUN",
      reason:ready?undefined:state?.reasons.join(",")??"Manifest missing"};
  });
}
