import { createHash } from "node:crypto";

export interface SkillSourceEvidence { project:string; path:string; version:string; content:string }
export function sha256SkillSource(content:string):string { return "sha256:"+createHash("sha256").update(content,"utf8").digest("hex"); }
export function verifySkillSourceEvidence(e:SkillSourceEvidence,expectedHash:string):boolean { return /^sha256:[a-f0-9]{64}$/i.test(expectedHash)&&sha256SkillSource(e.content)===expectedHash; }
