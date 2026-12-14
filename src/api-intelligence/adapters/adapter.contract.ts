import type { ApiEntry } from "../registry/api.schema.js";
export interface ApiAdapter { supports(capability: string): boolean; execute(capability: string, input: unknown, context: { credential?: string; signal: AbortSignal; timeoutMs?: number; requestId?: string }): Promise<unknown> }
export type ApiAdapterFactory = (entry: ApiEntry) => Promise<ApiAdapter>;
export type CredentialResolver = (providerId: string) => Promise<string | undefined>;
export type AdapterAccessCode = "MISSING_CREDENTIAL" | "PROVIDER_REVOKED" | "ADAPTER_UNAVAILABLE" | "ADAPTER_INCOMPATIBLE";
export class AdapterAccessError extends Error {
  constructor(readonly code: AdapterAccessCode) { super(code); }
}
export interface NormalizingApiAdapter extends ApiAdapter {
  readonly version?: string;
  readonly normalizerVersion?: string;
  normalize(response: unknown, capability: string): unknown | Promise<unknown>;
}
export type CapabilityResult = { ok: true; providerId: string; value: unknown } | { ok: false; code: "NO_APPROVED_PROVIDER" | "PROVIDERS_UNAVAILABLE"; attempts: Array<{providerId:string;code:string}> };
