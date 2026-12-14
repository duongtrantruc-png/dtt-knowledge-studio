import type { CapabilityDataMap, CapabilityInputMap, ExecutionCapability } from "../execution/capability.models.js";
import type { CapabilityRequest } from "../resolver/capability.resolver.js";
import type { CapabilityExecutionRequest, ExecutionControl, ExecutionResult } from "../execution/execution.types.js";
export const API_CONSUMER_CONTRACT_VERSION = 1 as const;
export type { CapabilityDataMap, CapabilityInputMap, ExecutionCapability };
export interface ConsumerContext { correlationId?:string; deadlineMs?:number; signal?:AbortSignal }
export interface ConsumerCapabilityRequest<K extends ExecutionCapability=ExecutionCapability> {
  capability:K; input:NoInfer<CapabilityInputMap[K]>; domain?:string;
  requirements?:CapabilityRequest["requirements"]; context?:ConsumerContext;
}
export type ConsumerErrorCode = "INVALID_INPUT" | "UNSUPPORTED_CAPABILITY" | "UNAVAILABLE" | "NO_ELIGIBLE_PROVIDER" | "TIMEOUT" | "CANCELLED" | "CREDENTIAL_UNAVAILABLE" | "POLICY_BLOCK" | "NORMALIZATION_FAILED" | "PROVIDER_FAILURE";
export interface ConsumerExecution { correlationId:string; attemptCount:number; fallbackUsed:boolean; latencyMs:number }
export interface ConsumerProvenance<K extends ExecutionCapability=ExecutionCapability> extends ConsumerExecution {
  providerId:string; capability:K; executedAt:string;
}
export type ConsumerCapabilityResult<K extends ExecutionCapability=ExecutionCapability> =
  | {contractVersion:1;ok:true;capability:K;correlationId:string;data:CapabilityDataMap[K];provenance:ConsumerProvenance<K>;execution:ConsumerExecution}
  | {contractVersion:1;ok:false;capability:K|null;correlationId:string;error:{code:ConsumerErrorCode};execution?:ConsumerExecution};
/** Host composition injects the sole existing runtime. Consumers receive the client, not this port. */
export interface CapabilityExecutionPort { execute(request:CapabilityExecutionRequest,control?:ExecutionControl):Promise<ExecutionResult> }
export interface CapabilityConsumerClient {
  requestCapability<K extends ExecutionCapability>(request:ConsumerCapabilityRequest<K>):Promise<ConsumerCapabilityResult<K>>;
}
