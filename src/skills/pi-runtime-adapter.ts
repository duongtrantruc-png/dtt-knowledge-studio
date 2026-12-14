import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { SkillHub } from "./skill-hub.js";
import type { FounderEvidenceVerifier, SkillAdapter, SkillManifest, SkillRuntimeBinding } from "./skill-hub.js";

export const PI_READ_ID = "dtt.pi.builtin.read";
// Reconciled from the locked P5 source after unchanged PI acceptance passed.
// Old -> new provenance and bounded-contract evidence: docs/pi-provenance-reconciliation.md.
export const PI_READ_REVISION = "e62c0978f1efd0575ed8e66b114bd6840381aa1d";
export const PI_READ_SOURCE_HASH = "sha256:c446a6b762f00ff28b07ee1699a805f35f49441b7463356a0818975c313cb586";
export const PI_RUNTIME_SOURCE = resolve(dirname(fileURLToPath(import.meta.url)), "../../../DTT_PI_RUNTIME/src/plugins/capability-registry.js");
// The new registry import extends its static dependency closure. Pin those bytes
// too; a primary-module hash alone would leave the added policy import mutable.
const piPolicyDependencies = Object.freeze([
  Object.freeze({path:"../worker/codemode-policy.js",hash:"ad92390847975da0b8988227d1788c86e6e4be33c75711bf4441dc91fbcb04ce"}),
  Object.freeze({path:"../governance.js",hash:"35e5897ed6667b7617731e618c7c6d477d08ad87449204f55dd34a3a01c5a9c4"}),
  Object.freeze({path:"../worker/tools/file-tools.js",hash:"1f4b02df0a74662eeccdc04a6a70d177b7ac02b3677ff89241d12b80c7718b04"})
]);

export interface PiCapabilityInvoker {
  getCapability(id:string):{id:string;name:string;version:string;description:string;kind:string;status:string}|null;
  executeCapability(id:string, toolName:string, params?:Record<string,unknown>, context?:Record<string,unknown>):Promise<unknown>;
}

/** An evidence-backed candidate. Registration starts at DISCOVERED; Founder approval is never inferred. */
export function createPiReadManifest(sourcePath=PI_RUNTIME_SOURCE):SkillManifest {
  return {
    id:PI_READ_ID,name:"PI Read Capability Metadata",version:"0.85.1",
    description:"PI built-in read capability. The current PI registry execution returns capability metadata; it does not return file contents.",
    lifecycle:"DISCOVERED",provenance:{source:resolve(sourcePath),version:PI_READ_REVISION,hash:PI_READ_SOURCE_HASH},
    permissions:[],risk:"LOW",capabilities:[PI_READ_ID],triggers:["read"],routing:["PI"],
    runtimeBindings:[{target:"PI",runtime:"dtt-pi-runtime:CapabilityRegistry",capabilities:[PI_READ_ID]}],enabled:true
  };
}

export function createPiReadSkillHub(workspace=process.cwd(),verifyFounderEvidence?:FounderEvidenceVerifier):SkillHub {
  const hub=new SkillHub(new PiSkillRuntimeAdapter(PI_RUNTIME_SOURCE,workspace),verifyFounderEvidence);
  hub.register(createPiReadManifest());
  return hub;
}

export class PiSkillRuntimeAdapter implements SkillAdapter {
  constructor(private readonly sourcePath=PI_RUNTIME_SOURCE, private readonly workspace=process.cwd(), private readonly loadPiRegistry?:()=>Promise<PiCapabilityInvoker>) {}

  availability(manifest:SkillManifest,binding:SkillRuntimeBinding):string[] {
    if(binding.target!=="PI"||binding.runtime!=="dtt-pi-runtime:CapabilityRegistry"||
       manifest.id!==PI_READ_ID||!binding.capabilities.includes(PI_READ_ID)||
       !manifest.capabilities?.includes(PI_READ_ID)) return ["SKILL_RUNTIME_BINDING_UNSUPPORTED"];
    if(resolve(manifest.provenance.source)!==resolve(this.sourcePath)||
       manifest.provenance.version!==PI_READ_REVISION||
       manifest.provenance.hash!==PI_READ_SOURCE_HASH||manifest.version!=="0.85.1") return ["SKILL_PROVENANCE_INVALID"];
    try {
      const actual="sha256:"+createHash("sha256").update(readFileSync(this.sourcePath)).digest("hex");
      if(actual!==manifest.provenance.hash) return ["SKILL_PROVENANCE_MISMATCH"];
      for(const dependency of piPolicyDependencies){
        const actualDependency=createHash("sha256").update(readFileSync(resolve(dirname(this.sourcePath),dependency.path))).digest("hex");
        if(actualDependency!==dependency.hash)return ["SKILL_PROVENANCE_MISMATCH"];
      }
      readFileSync(resolve(dirname(this.sourcePath),"capability-contract.js"));
      readFileSync(resolve(dirname(this.sourcePath),"pi-plugin-adapter.js"));
    } catch { return ["SKILL_PI_RUNTIME_UNAVAILABLE"]; }
    return [];
  }

  async load(manifest:SkillManifest,binding:SkillRuntimeBinding) {
    const reasons=this.availability(manifest,binding);
    if(reasons.length) throw new Error(reasons[0]);
    let registry:PiCapabilityInvoker;
    try {
      if(this.loadPiRegistry) registry=await this.loadPiRegistry();
      else {
        const module=await import(pathToFileURL(this.sourcePath).href) as {CapabilityRegistry?:new(options:{workspace:string})=>PiCapabilityInvoker};
        if(!module.CapabilityRegistry) throw new Error("CapabilityRegistry missing");
        registry=new module.CapabilityRegistry({workspace:this.workspace});
      }
    } catch { throw new Error("SKILL_PI_RUNTIME_UNAVAILABLE"); }
    const capability=registry?.getCapability?.(PI_READ_ID);
    if(!capability||capability.id!==PI_READ_ID||capability.kind!=="BUILT-IN"||
       capability.status!=="LOADED"||capability.name!=="Pi Read Tool"||
       capability.version!==manifest.version||capability.description!=="Read workspace files and project manifests safely"||
       typeof registry.executeCapability!=="function") throw new Error("SKILL_PI_CAPABILITY_MISMATCH");
    return Object.freeze({
      capabilityId:PI_READ_ID,
      execute:async()=>{
        if(this.availability(manifest,binding).length) throw new Error("SKILL_PROVENANCE_MISMATCH");
        return registry.executeCapability(PI_READ_ID,"default",{},{});
      }
    });
  }
}
