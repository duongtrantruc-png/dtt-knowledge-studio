import type { CapabilityRequest } from "../resolver/capability.resolver.js";
import type { NormalizedCapabilityData } from "./capability.models.js";
export const FAILURE_CLASSES = ["TIMEOUT","NETWORK","AUTH","RATE_LIMIT","SERVER_ERROR","INVALID_RESPONSE","NORMALIZATION_ERROR","POLICY_BLOCK","INPUT_ERROR","UNKNOWN"] as const;
export type FailureClass = typeof FAILURE_CLASSES[number];
/** Adapters map protocol failures to fixed classes; messages and raw responses are never traced. */
export class ProviderExecutionError extends Error {
  constructor(readonly failureClass: FailureClass) { super(failureClass); }
}
export interface ExecutionPolicy {
  timeoutMs?: number; totalTimeoutMs?: number; maxAttempts?: number; fallback?: boolean;
  fallbackOn?: FailureClass[]; allowCooldownProbe?: boolean;
}
export interface CapabilityExecutionRequest extends CapabilityRequest { input: unknown; requestId?: string; executionPolicy?: ExecutionPolicy }
/** Out-of-band host control; signals are never cloned into requests, traces or provider data. */
export interface ExecutionControl { signal?:AbortSignal }
export interface ExecutionTraceEvent { providerId?: string; stage: "CONSIDERED" | "SKIPPED" | "ATTEMPT" | "FAILURE" | "FALLBACK" | "SUCCESS"; reason?: string; failureClass?: FailureClass }
export interface ExecutionDetails { requestId?: string; attemptCount: number; fallbackUsed: boolean; latencyMs: number; trace: ExecutionTraceEvent[] }
export interface CapabilityProvenance {
  providerId: string; provider: string; source: string; capability: string; executedAt: string;
  adapterId: string; adapterVersion?: string; normalizerVersion?: string;
  fallbackUsed: boolean; attemptCount: number; requestId?: string; latencyMs: number;
}
export type ExecutionResult =
  | {ok:true; capability:string; data:NormalizedCapabilityData; provenance:CapabilityProvenance; execution:ExecutionDetails}
  | {ok:false; capability:string; error:{class:FailureClass;code:string}; execution:ExecutionDetails};
