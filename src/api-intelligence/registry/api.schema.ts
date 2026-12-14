export const API_STATUSES = ["DISCOVERED", "NORMALIZED", "AUDITED", "TESTED", "APPROVED", "ACTIVE", "DEPRECATED", "BLOCKED"] as const;
export type ApiStatus = typeof API_STATUSES[number];
export type PrivacyRisk = "low" | "medium" | "high" | "unknown";
export interface ApiEntry {
  id: string; name: string; provider: string; capabilities: string[]; domains: string[];
  source: string; sourceUrl: string; docsUrl: string; endpoint: string;
  auth: "none" | "apiKey" | "oauth" | "unknown"; https: boolean; cors: "yes" | "no" | "unknown";
  license: { name: string; commercial: "allowed" | "restricted" | "unknown" };
  pricing: "free" | "free-tier" | "paid" | "unknown"; freeTier: boolean | null;
  rateLimit: string | null; privacyRisk: PrivacyRisk; health: "unknown" | "healthy" | "unavailable";
  lastVerified: string | null; adapter: string | null; status: ApiStatus;
  regions: string[]; metadata: Record<string, string>;
}

/** Reject private/literal hosts, credentials and query strings before network use.
 * Production transports must additionally pin validated public DNS addresses. */
export function safePublicUrl(value: unknown): boolean {
  if (typeof value !== "string" || value.length > 2048) return false;
  try {
    const u = new URL(value);
    return ["https:", "http:"].includes(u.protocol) && !u.username && !u.password && !u.search &&
      (!u.port || u.port === "443" || u.port === "80") &&
      /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(u.hostname) &&
      !/^\d+(?:\.\d+)+$/.test(u.hostname) &&
      !/(?:^|\.)(localhost|local|internal|test|invalid)$/.test(u.hostname);
  } catch { return false; }
}
export function validateApiEntry(input: unknown): ApiEntry {
  const fail = (): never => { throw new Error("API_ENTRY_INVALID"); };
  if (!input || typeof input !== "object" || Array.isArray(input)) return fail();
  const e = input as ApiEntry;
  const fields = ["id","name","provider","capabilities","domains","source","sourceUrl","docsUrl","endpoint","auth","https","cors","license","pricing","freeTier","rateLimit","privacyRisk","health","lastVerified","adapter","status","regions","metadata"];
  if (Object.keys(e).some(k=>!fields.includes(k))) return fail();
  const text = (v: unknown) => typeof v === "string" && v.length > 0 && v.length <= 512 && !/[<>\x00-\x1f]/.test(v);
  const strings = (v: unknown) => Array.isArray(v) && v.length <= 50 && v.every(text);
  if (![e.id, e.name, e.provider, e.source].every(text) || !/^[a-z0-9][a-z0-9._-]*$/.test(e.id)) return fail();
  if (!strings(e.capabilities) || !e.capabilities.length || e.capabilities.some(c => !/^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/.test(c)) || !strings(e.domains) || !e.domains.length || !strings(e.regions)) return fail();
  if (![e.sourceUrl,e.docsUrl,e.endpoint].every(safePublicUrl) || typeof e.https !== "boolean" || e.https !== e.endpoint.startsWith("https:")) return fail();
  if (!["none","apiKey","oauth","unknown"].includes(e.auth) || !["yes","no","unknown"].includes(e.cors) || !API_STATUSES.includes(e.status)) return fail();
  if (!e.license || !text(e.license.name) || !["allowed","restricted","unknown"].includes(e.license.commercial)) return fail();
  if (Object.keys(e.license).some(k=>!["name","commercial"].includes(k))) return fail();
  if (!["free","free-tier","paid","unknown"].includes(e.pricing) || ![true,false,null].includes(e.freeTier) || !(e.rateLimit === null || text(e.rateLimit))) return fail();
  if (!["low","medium","high","unknown"].includes(e.privacyRisk) || !["unknown","healthy","unavailable"].includes(e.health)) return fail();
  if (!(e.lastVerified === null || (typeof e.lastVerified === "string" && Number.isFinite(Date.parse(e.lastVerified)))) || !(e.adapter === null || (text(e.adapter) && /^[a-z0-9._-]+$/.test(e.adapter)))) return fail();
  if (!e.metadata || Object.getPrototypeOf(e.metadata) !== Object.prototype || Object.keys(e.metadata).length > 30 || Object.entries(e.metadata).some(([k,v]) => !text(k) || !text(v) || /secret|token|password|api.?key|__proto__|constructor/i.test(k))) return fail();
  if ((e.status === "ACTIVE" || e.status === "APPROVED") && !e.https) return fail();
  return structuredClone(e);
}
