/**
 * DTT Brand Studio logo candidate for the shared Skill Hub.
 * IMPORTANT: NOT auto-registered during Knowledge Gateway startup.
 * SkillHub.restoreGovernance currently requires exact candidate-set equality; an
 * add-only durable migration must be approved and implemented separately.
 * Never edit DTT Brand Studio's approved corporate logo or any Agent config.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { SkillAdapter, SkillManifest, SkillRuntimeBinding } from "./skill-hub.js";

export const BRAND_LOGO_SKILL_ID = "dtt.brand.logo-design.draft.v1";
export const BRAND_LOGO_UPSTREAM = "https://github.com/kaankiziltug/logo-design-skill";
export const BRAND_LOGO_UPSTREAM_COMMIT = "0ecf52e9a4b3ac92b714f7cc6e3148ab8c774134";
export const BRAND_LOGO_SOURCE_SHA256 = "3358b6dc1409931bfdaccc6dc411cbae5b14ad5d2b5aa64493783346a73d8a58";
export const BRAND_LOGO_RUNTIME_SHA256 = "5f2dae04a6f85bfc32ac5630c326a877711cb0b674ba73867fbce711502df811";
const sourceRel = "DTT_BRAND_STUDIO/src/intelligence/logoDesignWorkflow.ts";
const runtimeRel = "DTT_BRAND_STUDIO/.skill-candidate/dtt-logo-design.mjs";
const runtimeBinding = "dtt:brand-logo-vector-draft-v1";
const capability = "design.logo.draft";
const appsRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

const digest = (path: string): string =>
  createHash("sha256").update(readFileSync(path)).digest("hex");
function isOwnHash(file: string, pinned: string): boolean {
  try { return digest(file) === pinned; } catch { return false; }
}
export function createBrandLogoDraftManifest(): SkillManifest {
  return {
    id: BRAND_LOGO_SKILL_ID,
    name: "DTT Brand Studio Logo Design — Unapproved Draft",
    version: "1.0.0-candidate.1",
    description: "On-demand, provider-neutral brand logo concept and SVG draft generation. Not an approved trademark or DTT corporate logo.",
    lifecycle: "DISCOVERED",
    enabled: false,
    provenance: {
      source: sourceRel,
      version: BRAND_LOGO_UPSTREAM_COMMIT,
      hash: "sha256:" + BRAND_LOGO_SOURCE_SHA256
    },
    permissions: [capability],
    risk: "MEDIUM",
    capabilities: [capability],
    triggers: ["logo design", "thiết kế logo", "brand identity", "design.logo.draft"],
    routing: ["CD", "CE"],
    runtimeBindings: [
      { target: "CD", runtime: runtimeBinding, capabilities: [capability] },
      { target: "CE", runtime: runtimeBinding, capabilities: [capability] }
    ],
    groups: ["design", "branding"],
    routingMetadata: {
      summary: "Draft three original vector logo directions for a new brand. Founder approval separate.",
      keywords: ["logo", "brand", "symbol", "vector", "svg"],
      aliases: ["dtt.logo.draft"]
    }
  };
}
type DraftParams = {
  action: "concepts" | "svg";
  brandName: string;
  tagline?: string;
  designIntent?: string;
  color?: string;
  conceptId?: "A" | "B" | "C";
};
type LogoModule = {
  normalizeLogoBrief:(input:unknown)=>{brandName:string;tagline:string;designIntent:string;color:string};
  conceptDirections:(brief:unknown)=>{id:string;title:string;rationale:string}[];
  renderLogoConceptSvg:(brief:unknown,id:string)=>string;
  inspectLogoCandidateSvg:(svg:string)=>{valid:boolean;checks:string[];blockers:string[]};
};

/**
 * Strict source+binary integrity, single lazy import. No prompt library in agents.
 * All runtime calls are draft-only; never perform Founder approvals or write files.
 */
export class BrandLogoDraftSkillAdapter implements SkillAdapter {
  constructor(private readonly root: string = appsRoot) {}
  private source() { return resolve(this.root, sourceRel); }
  private runtime() { return resolve(this.root, runtimeRel); }

  availability(manifest:SkillManifest,binding:SkillRuntimeBinding):string[] {
    const expected=createBrandLogoDraftManifest();
    if(manifest.id!==expected.id || manifest.version!==expected.version ||
      manifest.provenance.source!==expected.provenance.source ||
      manifest.provenance.version!==expected.provenance.version ||
      manifest.provenance.hash!==expected.provenance.hash ||
      JSON.stringify(manifest.permissions)!==JSON.stringify(expected.permissions) ||
      JSON.stringify(manifest.routing)!==JSON.stringify(expected.routing) ||
      JSON.stringify(manifest.runtimeBindings)!==JSON.stringify(expected.runtimeBindings) ||
      !expected.runtimeBindings?.some(b=>b.target===binding.target&&b.runtime===binding.runtime&&
        JSON.stringify(b.capabilities)===JSON.stringify(binding.capabilities))) {
      return ["LOGO_SKILL_MANIFEST_MISMATCH"];
    }
    if(!isOwnHash(this.source(),BRAND_LOGO_SOURCE_SHA256))return ["LOGO_SKILL_SOURCE_UNAVAILABLE_OR_CHANGED"];
    if(!isOwnHash(this.runtime(),BRAND_LOGO_RUNTIME_SHA256))return ["LOGO_SKILL_RUNTIME_UNAVAILABLE_OR_CHANGED"];
    return [];
  }
  async load(manifest:SkillManifest,binding:SkillRuntimeBinding):Promise<unknown> {
    const reasons=this.availability(manifest,binding);
    if(reasons.length)throw new Error(reasons[0]);
    // Lazy import occurs only after the trusted Skill Hub's activation gate.
    const module=await import(pathToFileURL(this.runtime()).href) as LogoModule;
    if(typeof module.normalizeLogoBrief!=="function" ||
      typeof module.conceptDirections!=="function" ||
      typeof module.renderLogoConceptSvg!=="function" ||
      typeof module.inspectLogoCandidateSvg!=="function")throw Error("LOGO_SKILL_RUNTIME_EXPORT_INVALID");
    let released=false;
    const execute=async(input:DraftParams) => {
      if(released)throw Error("LOGO_SKILL_RELEASED");
      const integrity=this.availability(manifest,binding);
      if(integrity.length)throw Error(integrity[0]);
      if(!input || typeof input!=="object" || !["concepts","svg"].includes(input.action) ||
        typeof input.brandName!=="string" || input.brandName.length>100 ||
        (input.tagline!==undefined&&(typeof input.tagline!=="string"||input.tagline.length>90)) ||
        (input.designIntent!==undefined&&(typeof input.designIntent!=="string"||input.designIntent.length>600)) ||
        (input.color!==undefined&&(typeof input.color!=="string"||input.color.length>7)))throw Error("LOGO_SKILL_INPUT_INVALID");
      const brief=module.normalizeLogoBrief({
        brandName:input.brandName,tagline:input.tagline||"",
        designIntent:input.designIntent||"",color:input.color||"#0F766E"
      });
      if(input.action==="concepts")return Object.freeze({
        status:"UNAPPROVED_DRAFT",concepts:module.conceptDirections(brief),
        founderApproved:false,trademarkReviewed:false
      });
      if(!["A","B","C"].includes(input.conceptId??""))throw Error("LOGO_SKILL_CONCEPT_REQUIRED");
      const svg=module.renderLogoConceptSvg(brief,input.conceptId!);
      const qa=module.inspectLogoCandidateSvg(svg);
      if(!qa.valid)throw Error("LOGO_SKILL_VECTOR_QA_FAILED");
      return Object.freeze({
        status:"UNAPPROVED_DRAFT",svg,qa,
        founderApproved:false,trademarkReviewed:false
      });
    };
    return Object.freeze({skillId:BRAND_LOGO_SKILL_ID,execute,release:()=>{released=true}});
  }
}
