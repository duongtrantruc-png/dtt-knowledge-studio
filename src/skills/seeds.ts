import type { SkillManifest } from "./skill-hub.js";

/**
 * Metadata-only external catalog seeds.
 * Intentionally empty until an audited shortlist is recovered with exact provenance.
 * Never execute or auto-activate upstream content from this catalog.
 */
export const CLAUDE_SKILLS_AUDITED_SEEDS: readonly SkillManifest[] = Object.freeze([]);
