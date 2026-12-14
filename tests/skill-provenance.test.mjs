import test from "node:test";
import assert from "node:assert/strict";
import { sha256SkillSource, verifySkillSourceEvidence } from "../dist/skills/provenance.js";

test("skill source provenance detects source drift", () => {
  const content = "DTT owned source v1";
  const hash = sha256SkillSource(content);
  assert.equal(hash.length, 71);
  assert.equal(verifySkillSourceEvidence({ project: "cc-new", path: "built-in-skills.ts", version: "workspace", content }, hash), true);
  assert.equal(verifySkillSourceEvidence({ project: "cc-new", path: "built-in-skills.ts", version: "workspace", content: content + " changed" }, hash), false);
});
