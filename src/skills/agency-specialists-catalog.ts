import { createHash } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import type { SkillAdapter, SkillManifest, SkillRuntimeBinding, SkillRisk, SkillTarget } from "./skill-hub.js";

export const AGENCY_SOURCE_COMMIT = "652b2692f8d8ec2b1f1a38e559073e287dfdc469";

export interface AgencySpecialistSpec {
  id: string;
  name: string;
  slug: string;
  version: string;
  description: string;
  sourcePath: string;
  sha256: string;
  permissions: string[];
  risk: SkillRisk;
  capabilities: string[];
  triggers: string[];
  routing: SkillTarget[];
}

export const AGENCY_BATCH1_SPECS: readonly AgencySpecialistSpec[] = Object.freeze([
  {
    id: "agency:security:security-ai-generated-code-auditor",
    name: "AI-Generated Code Security Auditor",
    slug: "security-ai-generated-code-auditor",
    version: "1.0.0",
    description: "Audits AI-generated code for secret leakage, SQL injection, and path traversal in authentication service.",
    sourcePath: "security/security-ai-generated-code-auditor.md",
    sha256: "ac2196a914bfb00dddfef93edb9eef1860f924f9582d814cd303ab45e4fc71bc",
    permissions: ["external.skill.read"],
    risk: "MEDIUM",
    capabilities: [
      "agency:security:security-ai-generated-code-auditor",
      "security-ai-generated-code-auditor"
    ],
    triggers: [
      "security",
      "ai generated code auditor",
      "audit",
      "secret",
      "security audit",
      "code auditor",
      "security reviewer"
    ],
    routing: ["CE"]
  },
  {
    id: "agency:design:design-ui-finish-gate-reviewer",
    name: "UI Finish-Gate Reviewer",
    slug: "design-ui-finish-gate-reviewer",
    version: "1.0.0",
    description: "Audits frontend design against finish-gate checklist: contrast ratios, typography scale, spacing alignment, WCAG 2.1 AA.",
    sourcePath: "design/design-ui-finish-gate-reviewer.md",
    sha256: "cc2cc803782a791797b63530bfd46ee676148f05bc1db7c614c8860f9798bc86",
    permissions: ["external.skill.read"],
    risk: "LOW",
    capabilities: [
      "agency:design:design-ui-finish-gate-reviewer",
      "design-ui-finish-gate-reviewer"
    ],
    triggers: [
      "design ui finish gate reviewer",
      "ui finish gate",
      "ui review",
      "finish gate review",
      "contrast",
      "alignment",
      "typography"
    ],
    routing: ["CE"]
  },
  {
    id: "agency:engineering:engineering-frontend-developer",
    name: "Frontend Developer",
    slug: "engineering-frontend-developer",
    version: "1.0.0",
    description: "Frontend developer: implement responsive React TypeScript component with accessible design.",
    sourcePath: "engineering/engineering-frontend-developer.md",
    sha256: "35961da50f408e00eb6189c87825ac5e62e6b1bf9de3dee198a95536c6d2619e",
    permissions: ["external.skill.read"],
    risk: "MEDIUM",
    capabilities: [
      "agency:engineering:engineering-frontend-developer",
      "engineering-frontend-developer"
    ],
    triggers: [
      "engineering frontend developer",
      "frontend developer",
      "react",
      "typescript",
      "frontend engineering",
      "component"
    ],
    routing: ["CE"]
  }
]);

export function defaultAgencyRoot(): string {
  const localRuntime = resolve(process.cwd(), "runtime", "agency-agents");
  if (existsSync(localRuntime)) return localRuntime;
  const persistentScratch = resolve(
    "C:/Users/TRAN THUC/.gemini/antigravity-ide/brain/418dca4e-5be9-4dcf-88f7-eb67255baa0c/scratch/agency-agents"
  );
  if (existsSync(persistentScratch)) return persistentScratch;
  return localRuntime;
}

export function createAgencySpecialistManifest(
  spec: AgencySpecialistSpec,
  root = defaultAgencyRoot()
): SkillManifest {
  return {
    id: spec.id,
    name: spec.name,
    version: spec.version,
    description: spec.description,
    lifecycle: "DISCOVERED",
    enabled: false,
    provenance: {
      source: spec.sourcePath,
      version: AGENCY_SOURCE_COMMIT,
      hash: "sha256:" + spec.sha256
    },
    permissions: [...spec.permissions],
    risk: spec.risk,
    capabilities: [...spec.capabilities],
    triggers: [...spec.triggers],
    routing: [...spec.routing],
    runtimeBindings: [
      {
        target: "CE",
        runtime: "agency:markdown-agent",
        capabilities: [spec.id]
      }
    ],
    groups: ["agency", spec.id.split(":")[1] || "general"]
  };
}

export class AgencySkillAdapter implements SkillAdapter {
  private readonly specs = new Map(AGENCY_BATCH1_SPECS.map(s => [s.id, s]));

  constructor(private readonly root: string = defaultAgencyRoot()) {}

  availability(manifest: SkillManifest, binding: SkillRuntimeBinding): string[] {
    const spec = this.specs.get(manifest.id);
    if (
      !spec ||
      binding.target !== "CE" ||
      binding.runtime !== "agency:markdown-agent" ||
      !manifest.routing.includes("CE")
    ) {
      return ["AGENCY_SKILL_RUNTIME_UNSUPPORTED"];
    }

    if (
      manifest.version !== spec.version ||
      manifest.provenance.source !== spec.sourcePath ||
      manifest.provenance.version !== AGENCY_SOURCE_COMMIT ||
      manifest.provenance.hash !== "sha256:" + spec.sha256
    ) {
      return ["AGENCY_SKILL_PROVENANCE_MISMATCH"];
    }

    const filePath = resolve(this.root, spec.sourcePath);
    if (!existsSync(filePath)) return ["AGENCY_SKILL_SOURCE_MISSING"];

    try {
      const content = readFileSync(filePath);
      const hash = createHash("sha256").update(content).digest("hex");
      if (hash !== spec.sha256) return ["AGENCY_SKILL_HASH_MISMATCH"];
    } catch {
      return ["AGENCY_SKILL_SOURCE_UNAVAILABLE"];
    }

    return [];
  }

  async load(manifest: SkillManifest, binding: SkillRuntimeBinding): Promise<unknown> {
    const issues = this.availability(manifest, binding);
    if (issues.length) throw new Error(issues[0]);

    const spec = this.specs.get(manifest.id)!;
    const filePath = resolve(this.root, spec.sourcePath);
    const content = readFileSync(filePath, "utf8");

    let revoked = false;
    return Object.freeze({
      id: manifest.id,
      slug: spec.slug,
      bodyBytes: Buffer.byteLength(content, "utf8"),
      readContent: () => {
        if (revoked) throw new Error("SKILL_EXECUTION_REVOKED");
        return content;
      },
      release: () => {
        revoked = true;
      }
    });
  }
}
