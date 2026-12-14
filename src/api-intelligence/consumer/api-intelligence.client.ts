import { isNativeExecutionSignal, executionAborted, addExecutionAbort, removeExecutionAbort } from "../execution/execution.control.js";
import { randomUUID } from "node:crypto";
import { supportsExecutionCapability, validateCapabilityData, validateCapabilityInput } from "../execution/capability.contracts.js";
import type { CapabilityExecutionRequest, ExecutionResult } from "../execution/execution.types.js";
import { API_CONSUMER_CONTRACT_VERSION, type CapabilityConsumerClient, type CapabilityExecutionPort, type ConsumerCapabilityRequest, type ConsumerCapabilityResult, type ConsumerErrorCode, type ConsumerExecution, type ExecutionCapability } from "./consumer.contract.js";

const plain=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==="object"&&Object.getPrototypeOf(value)===Object.prototype&&Object.getOwnPropertySymbols(value).length===0&&Object.values(Object.getOwnPropertyDescriptors(value)).every(d=>Object.hasOwn(d,"value"));
const identifier=(value:unknown):value is string=>typeof value==="string"&&/^[a-zA-Z0-9._:-]{1,128}$/.test(value);
const sensitive=/(?:Bearer\s+\S+|\b(?:sk-|ghp_|github_pat_)[a-z0-9_-]{8,}|\bAKIA[A-Z0-9]{16}\b|\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b|(?:api[_ -]?key|password|secret|access[_ -]?token|authorization)\s*[:=]\s*\S+|-----BEGIN [A-Z ]*PRIVATE KEY-----)/i;
class BoundaryError extends Error {constructor(readonly code:ConsumerErrorCode){super(code);}}
function safeCopy(value:unknown,depth=0):unknown {
  if(depth>8) throw new BoundaryError("INVALID_INPUT");
  if(typeof value==="string" && (value.length>512 || sensitive.test(value))) throw new BoundaryError("INVALID_INPUT");
  if(value===null || typeof value!=="object") return value;
  if(Array.isArray(value)) {
    if(value.length>100 || Object.keys(value).length!==value.length || Object.getOwnPropertySymbols(value).length || !Object.values(Object.getOwnPropertyDescriptors(value)).every(d=>Object.hasOwn(d,"value"))) throw new BoundaryError("INVALID_INPUT");
    return value.map(v=>safeCopy(v,depth+1));
  }
  if(!plain(value)||Object.keys(value).length>20) throw new BoundaryError("INVALID_INPUT");
  return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,safeCopy(v,depth+1)]));
}
function validateBoundary(value:unknown):{request:CapabilityExecutionRequest;signal?:AbortSignal;budget:number;correlationId:string} {
  if(!plain(value)||Object.keys(value).some(k=>!["capability","input","domain","requirements","context"].includes(k)) || typeof value.capability!=="string" || !Object.hasOwn(value,"input")) throw new BoundaryError("INVALID_INPUT");
  if(!supportsExecutionCapability(value.capability)) throw new BoundaryError("UNSUPPORTED_CAPABILITY");
  if(value.domain!==undefined&&!identifier(value.domain)) throw new BoundaryError("INVALID_INPUT");
  const context=value.context===undefined?{}:value.context;
  if(!plain(context)||Object.keys(context).some(k=>!["correlationId","deadlineMs","signal"].includes(k))) throw new BoundaryError("INVALID_INPUT");
  if(context.correlationId!==undefined&&(!identifier(context.correlationId)||sensitive.test(context.correlationId))) throw new BoundaryError("INVALID_INPUT");
  if(context.deadlineMs!==undefined&&(!Number.isInteger(context.deadlineMs)||(context.deadlineMs as number)<1||(context.deadlineMs as number)>120_000)) throw new BoundaryError("INVALID_INPUT");
  if(context.signal!==undefined&&!isNativeExecutionSignal(context.signal)) throw new BoundaryError("INVALID_INPUT");
  const requirements=value.requirements;
  if(requirements!==undefined) {
    if(!plain(requirements)||Object.keys(requirements).some(k=>!["requiresHttps","requiresFreeTier","requiresNoAuth","region","privacyLevel","preferredProvider"].includes(k))) throw new BoundaryError("INVALID_INPUT");
    for(const key of ["requiresHttps","requiresFreeTier","requiresNoAuth"]) if(requirements[key]!==undefined&&typeof requirements[key]!=="boolean") throw new BoundaryError("INVALID_INPUT");
    for(const key of ["region","preferredProvider"]) if(requirements[key]!==undefined&&(!identifier(requirements[key])||sensitive.test(requirements[key]))) throw new BoundaryError("INVALID_INPUT");
    if(requirements.privacyLevel!==undefined&&!["low","medium","high","unknown"].includes(requirements.privacyLevel as string)) throw new BoundaryError("INVALID_INPUT");
  }
  const input=validateCapabilityInput(value.capability,safeCopy(value.input));
  const correlationId=(context.correlationId as string|undefined)??randomUUID();
  const budget=(context.deadlineMs as number|undefined)??10_000;
  return {request:{capability:value.capability,input,domain:value.domain as string|undefined,requirements:requirements===undefined?undefined:structuredClone(requirements),requestId:correlationId,executionPolicy:{totalTimeoutMs:budget,timeoutMs:Math.min(3000,budget)}},signal:context.signal as AbortSignal|undefined,budget,correlationId};
}
function consumerError(result:Extract<ExecutionResult,{ok:false}>):ConsumerErrorCode {
  if(result.error.code==="CONSUMER_CANCELLED") return "CANCELLED";
  if(result.error.code==="NO_APPROVED_PROVIDER") return "NO_ELIGIBLE_PROVIDER";
  if(result.error.code==="NO_HEALTHY_PROVIDER"||result.error.code==="ADAPTER_UNAVAILABLE") return "UNAVAILABLE";
  switch(result.error.class) {
    case "INPUT_ERROR":return result.error.code==="UNSUPPORTED_CAPABILITY"?"UNSUPPORTED_CAPABILITY":"INVALID_INPUT";
    case "TIMEOUT":return "TIMEOUT";
    case "AUTH":return "CREDENTIAL_UNAVAILABLE";
    case "POLICY_BLOCK":return "POLICY_BLOCK";
    case "NORMALIZATION_ERROR":case "INVALID_RESPONSE":return "NORMALIZATION_FAILED";
    default:return "PROVIDER_FAILURE";
  }
}
function executionSummary(result:ExecutionResult,correlationId:string):ConsumerExecution {
  const e=result.execution;
  if(!plain(e)||!Number.isInteger(e.attemptCount)||e.attemptCount<0||e.attemptCount>10||typeof e.fallbackUsed!=="boolean"||!Number.isFinite(e.latencyMs)||e.latencyMs<0||e.requestId!==correlationId) throw new BoundaryError("UNAVAILABLE");
  return {correlationId,attemptCount:e.attemptCount,fallbackUsed:e.fallbackUsed,latencyMs:e.latencyMs};
}
/** Optional, lightweight facade. No startup execution, provider catalogues, governance methods or I/O. */
export class ApiIntelligenceClient implements CapabilityConsumerClient {
  #runtime:CapabilityExecutionPort|undefined;
  constructor(runtime?:CapabilityExecutionPort|null) {this.#runtime=runtime??undefined;}
  async requestCapability<K extends ExecutionCapability>(input:ConsumerCapabilityRequest<K>):Promise<ConsumerCapabilityResult<K>> {
    let capability:K|null=null,correlationId=randomUUID() as string;
    const failure=(code:ConsumerErrorCode,execution?:ConsumerExecution):ConsumerCapabilityResult<K>=>({contractVersion:API_CONSUMER_CONTRACT_VERSION,ok:false,capability,correlationId,error:{code},...(execution?{execution}:{})});
    let boundary:ReturnType<typeof validateBoundary>;
    try {boundary=validateBoundary(input);capability=boundary.request.capability as K;correlationId=boundary.correlationId;}
    catch(error) {return failure(error instanceof BoundaryError?error.code:"INVALID_INPUT");}
    if(executionAborted(boundary.signal)) return failure("CANCELLED");
    if(!this.#runtime) return failure("UNAVAILABLE");
    const controller=new AbortController();
    let timer:ReturnType<typeof setTimeout>|undefined,cancel:()=>void=()=>{};
    let timedOut=false;
    const expiresAt=Date.now()+boundary.budget;
    try {
      const interrupted=new Promise<never>((_,reject)=>{
        cancel=()=>{controller.abort();reject(new BoundaryError("CANCELLED"));};
        addExecutionAbort(boundary.signal,cancel);
        if(executionAborted(boundary.signal)) cancel();
        timer=setTimeout(()=>{timedOut=true;controller.abort();reject(new BoundaryError("TIMEOUT"));},boundary.budget);
      });
      const operation=Promise.resolve().then(()=>{
        if(controller.signal.aborted) throw new BoundaryError(timedOut?"TIMEOUT":"CANCELLED");
        return this.#runtime!.execute(boundary.request,{signal:controller.signal});
      });
      const result=await Promise.race([operation,interrupted]);
      if(timedOut||Date.now()>=expiresAt) return failure("TIMEOUT");
      if(executionAborted(boundary.signal)) return failure("CANCELLED");
      if(!plain(result)||typeof result.ok!=="boolean"||result.capability!==capability) return failure("UNAVAILABLE");
      const execution=executionSummary(result,correlationId);
      if(!result.ok) {
        if(!plain(result.error)) return failure("UNAVAILABLE");
        return failure(consumerError(result),execution);
      }
      let data:unknown;
      try {data=validateCapabilityData(capability!,safeCopy(result.data));}
      catch {return failure("NORMALIZATION_FAILED",execution);}
      const p=result.provenance;
      if(!plain(p)||!identifier(p.providerId)||sensitive.test(p.providerId)||p.capability!==capability||p.requestId!==correlationId||typeof p.executedAt!=="string"||p.executedAt.length>40||!Number.isFinite(Date.parse(p.executedAt))||p.attemptCount!==execution.attemptCount||p.fallbackUsed!==execution.fallbackUsed||!Number.isFinite(p.latencyMs)||p.latencyMs<0) return failure("UNAVAILABLE",execution);
      // Projection deliberately omits provider URLs, source, adapter and internal trace/request objects.
      return {contractVersion:API_CONSUMER_CONTRACT_VERSION,ok:true,capability:capability!,correlationId,data,provenance:{...execution,providerId:p.providerId,capability:capability!,executedAt:p.executedAt,latencyMs:p.latencyMs},execution} as ConsumerCapabilityResult<K>;
    } catch(error) {return failure(timedOut?"TIMEOUT":executionAborted(boundary.signal)?"CANCELLED":error instanceof BoundaryError?error.code:"UNAVAILABLE");}
    finally {if(timer)clearTimeout(timer);removeExecutionAbort(boundary.signal,cancel);controller.abort();}
  }
}
