import { isNativeExecutionSignal, executionAborted, addExecutionAbort, removeExecutionAbort } from "./execution.control.js";
import { AdapterAccessError, type NormalizingApiAdapter } from "../adapters/adapter.contract.js";
import { LazyAdapterLoader } from "../adapters/adapter.loader.js";
import { ApiRegistry } from "../registry/api.registry.js";
import { CapabilityResolver } from "../resolver/capability.resolver.js";
import { supportsExecutionCapability, validateCapabilityInput, validateCapabilityData } from "./capability.contracts.js";
import { ProviderHealthStore } from "./provider.health.js";
import { FAILURE_CLASSES, ProviderExecutionError, type CapabilityExecutionRequest, type ExecutionControl, type ExecutionPolicy, type ExecutionResult, type ExecutionTraceEvent, type FailureClass } from "./execution.types.js";

const defaultFallback:FailureClass[]=["TIMEOUT","NETWORK","AUTH","RATE_LIMIT","SERVER_ERROR","INVALID_RESPONSE","NORMALIZATION_ERROR","UNKNOWN"];
const plain=(v:unknown):v is Record<string,unknown> => !!v && typeof v==="object" && Object.getPrototypeOf(v)===Object.prototype && Object.getOwnPropertySymbols(v).length===0 && Object.values(Object.getOwnPropertyDescriptors(v)).every(d=>Object.hasOwn(d,"value"));
const identifier=(v:unknown):v is string => typeof v==="string" && /^[a-zA-Z0-9._:-]{1,128}$/.test(v);
const bounded=(v:unknown,max:number) => Number.isInteger(v) && (v as number)>=1 && (v as number)<=max;
type Policy=Required<ExecutionPolicy>;
class RequestValidationError extends ProviderExecutionError {
  constructor(readonly code:"UNSUPPORTED_CAPABILITY") {super("INPUT_ERROR");}
}
export interface ExecutionMetrics { executionCount:number; successCount:number; failureCount:number; fallbackCount:number; timeoutCount:number; providerAttempts:number; providerFailures:number }

export function classifyProviderFailure(error:unknown):{class:FailureClass;code:string} {
  if(error instanceof AdapterAccessError) {
    if(!["MISSING_CREDENTIAL","PROVIDER_REVOKED","ADAPTER_UNAVAILABLE","ADAPTER_INCOMPATIBLE"].includes(error.code)) return {class:"UNKNOWN",code:"PROVIDER_FAILURE"};
    if(error.code==="MISSING_CREDENTIAL") return {class:"AUTH",code:error.code};
    if(error.code==="ADAPTER_INCOMPATIBLE") return {class:"INVALID_RESPONSE",code:error.code};
    if(error.code==="ADAPTER_UNAVAILABLE") return {class:"UNKNOWN",code:error.code};
    return {class:"POLICY_BLOCK",code:error.code};
  }
  if(error instanceof ProviderExecutionError && FAILURE_CLASSES.includes(error.failureClass)) return {class:error.failureClass,code:error.failureClass};
  return {class:"UNKNOWN",code:"PROVIDER_FAILURE"};
}

/** Capability runtime over the sole P0 resolver/registry/loader. Host-owned service, no polling. */
export class CapabilityExecutor {
  private readonly resolver:CapabilityResolver;
  private readonly counters:ExecutionMetrics={executionCount:0,successCount:0,failureCount:0,fallbackCount:0,timeoutCount:0,providerAttempts:0,providerFailures:0};
  constructor(private readonly registry:ApiRegistry,private readonly loader:LazyAdapterLoader,
    readonly health:ProviderHealthStore=new ProviderHealthStore(),private readonly hardCeiling=3) {
    if(!bounded(hardCeiling,10)) throw new Error("API_ATTEMPT_CEILING_INVALID");
    if(!loader.usesRegistry(registry)) throw new Error("API_REGISTRY_BINDING_MISMATCH");
    this.resolver=new CapabilityResolver(registry);
  }
  metrics():ExecutionMetrics {return {...this.counters};}

  private validate(input:unknown):{request:CapabilityExecutionRequest;policy:Policy} {
    if(!plain(input) || Object.keys(input).some(k=>!["capability","input","domain","requirements","executionPolicy","requestId"].includes(k)) || !Object.hasOwn(input,"input") || typeof input.capability!=="string") throw new ProviderExecutionError("INPUT_ERROR");
    if(!supportsExecutionCapability(input.capability)) throw new RequestValidationError("UNSUPPORTED_CAPABILITY");
    if(input.domain!==undefined && !identifier(input.domain) || input.requestId!==undefined && !identifier(input.requestId)) throw new ProviderExecutionError("INPUT_ERROR");
    if(input.requirements!==undefined) {
      const r=input.requirements;
      if(!plain(r) || Object.keys(r).some(k=>!["requiresFreeTier","requiresNoAuth","requiresHttps","region","privacyLevel","preferredProvider"].includes(k))) throw new ProviderExecutionError("INPUT_ERROR");
      for(const key of ["requiresFreeTier","requiresNoAuth","requiresHttps"]) if(r[key]!==undefined && typeof r[key]!=="boolean") throw new ProviderExecutionError("INPUT_ERROR");
      for(const key of ["region","preferredProvider"]) if(r[key]!==undefined && !identifier(r[key])) throw new ProviderExecutionError("INPUT_ERROR");
      if(r.privacyLevel!==undefined && !["low","medium","high","unknown"].includes(r.privacyLevel as string)) throw new ProviderExecutionError("INPUT_ERROR");
    }
    const p=input.executionPolicy===undefined ? {} : input.executionPolicy;
    if(!plain(p) || Object.keys(p).some(k=>!["timeoutMs","totalTimeoutMs","maxAttempts","fallback","fallbackOn","allowCooldownProbe"].includes(k))) throw new ProviderExecutionError("INPUT_ERROR");
    const policy:Policy={timeoutMs:3000,totalTimeoutMs:10_000,maxAttempts:this.hardCeiling,fallback:true,fallbackOn:[...defaultFallback],allowCooldownProbe:false,...p} as Policy;
    if(!bounded(policy.timeoutMs,30_000) || !bounded(policy.totalTimeoutMs,120_000) || !bounded(policy.maxAttempts,this.hardCeiling) || typeof policy.fallback!=="boolean" || typeof policy.allowCooldownProbe!=="boolean" || !Array.isArray(policy.fallbackOn) || policy.fallbackOn.length>10 || Object.keys(policy.fallbackOn).length!==policy.fallbackOn.length || !Object.keys(policy.fallbackOn).every((k,i)=>k===String(i)) || !Object.values(Object.getOwnPropertyDescriptors(policy.fallbackOn)).every(d=>Object.hasOwn(d,"value")) || policy.fallbackOn.some(f=>!FAILURE_CLASSES.includes(f))) throw new ProviderExecutionError("INPUT_ERROR");
    const validatedInput=validateCapabilityInput(input.capability,input.input);
    const request=structuredClone({...input,input:validatedInput}) as unknown as CapabilityExecutionRequest;
    return {request,policy:structuredClone(policy)};
  }

  async execute(input:unknown,control:ExecutionControl={}):Promise<ExecutionResult> {
    this.counters.executionCount++;
    const started=Date.now(); const trace:ExecutionTraceEvent[]=[];
    let attemptCount=0,fallbackUsed=false,capability="",requestId:string|undefined;
    const execution=()=>({requestId,attemptCount,fallbackUsed,latencyMs:Math.max(0,Date.now()-started),trace:structuredClone(trace)});
    const fail=(error:{class:FailureClass;code:string}):ExecutionResult=> {this.counters.failureCount++;return {ok:false,capability,error,execution:execution()};};
    let request:CapabilityExecutionRequest,policy:Policy;
    try {
      if(!plain(control) || Object.keys(control).some(k=>k!=="signal") || (control.signal!==undefined && !isNativeExecutionSignal(control.signal))) throw new ProviderExecutionError("INPUT_ERROR");
      ({request,policy}=this.validate(input));capability=request.capability;requestId=request.requestId;
    }
    catch(error) {return fail({class:"INPUT_ERROR",code:error instanceof RequestValidationError?error.code:"INVALID_REQUEST"});}
    const consumerSignal=control.signal as AbortSignal|undefined;
    if(executionAborted(consumerSignal)) return fail({class:"POLICY_BLOCK",code:"CONSUMER_CANCELLED"});
    const candidates=this.resolver.resolve(request).candidates;
    const eligible=new Set(candidates.map(e=>e.id));
    for(const e of this.registry.list().filter(e=>e.capabilities.includes(capability))) {
      if(!eligible.has(e.id)) trace.push({providerId:e.id,stage:"SKIPPED",reason:"GOVERNANCE_OR_REQUIREMENTS"});
    }
    for(const e of candidates) trace.push({providerId:e.id,stage:"CONSIDERED"});
    if(!candidates.length) return fail({class:"POLICY_BLOCK",code:"NO_APPROVED_PROVIDER"});
    const deadline=started+policy.totalTimeoutMs;
    let last:{class:FailureClass;code:string}={class:"NETWORK",code:"NO_HEALTHY_PROVIDER"};
    for(let index=0;index<candidates.length && attemptCount<policy.maxAttempts;index++) {
      if(executionAborted(consumerSignal)) return fail({class:"POLICY_BLOCK",code:"CONSUMER_CANCELLED"});
      if(index>0 && !policy.fallback) break;
      const candidate=candidates[index];
      // Governance and requirements can change while an earlier provider is awaited.
      if(!this.resolver.resolve(request).candidates.some(e=>e.id===candidate.id)) {trace.push({providerId:candidate.id,stage:"SKIPPED",reason:"GOVERNANCE_OR_REQUIREMENTS"});continue;}
      const remaining=deadline-Date.now();
      if(remaining<=0) {last={class:"TIMEOUT",code:"TOTAL_TIMEOUT"};break;}
      const lease={};
      const gate=this.health.acquire(candidate.id,policy.allowCooldownProbe,lease);
      if(gate!=="READY") {trace.push({providerId:candidate.id,stage:"SKIPPED",reason:gate});continue;}
      if(index>0 && !fallbackUsed) {fallbackUsed=true;this.counters.fallbackCount++;trace.push({providerId:candidate.id,stage:"FALLBACK",reason:attemptCount?last.class:"PRIMARY_HEALTH_GATE"});}
      attemptCount++;this.counters.providerAttempts++;
      trace.push({providerId:candidate.id,stage:"ATTEMPT"});
      const attemptStarted=Date.now(),controller=new AbortController();
      let timer:ReturnType<typeof setTimeout>|undefined;
      let cancel:()=>void=()=>{};
      try {
        const cancellation=new Promise<never>((_,reject)=> {
          cancel=()=>{controller.abort();reject(new ProviderExecutionError("POLICY_BLOCK"));};
          addExecutionAbort(consumerSignal,cancel);
          if(executionAborted(consumerSignal)) cancel();
        });
        const operation=this.loader.withAuthorizedAdapter(request,candidate.id,controller.signal,async (adapter,context)=> {
          const normalizing=adapter as NormalizingApiAdapter;
          if(typeof normalizing.normalize!=="function") throw new ProviderExecutionError("NORMALIZATION_ERROR");
          const raw=await adapter.execute(capability,structuredClone(request.input),{...context,timeoutMs:Math.min(policy.timeoutMs,remaining),requestId});
          if(context.signal.aborted) throw new ProviderExecutionError("TIMEOUT");
          let normalized:unknown;
          try {normalized=await normalizing.normalize(raw,capability);}
          catch(error) {
            if(error instanceof ProviderExecutionError && (error.failureClass==="POLICY_BLOCK" || error.failureClass==="INPUT_ERROR")) throw error;
            throw new ProviderExecutionError("NORMALIZATION_ERROR");
          }
          if(context.signal.aborted) throw new ProviderExecutionError("TIMEOUT");
          const data=validateCapabilityData(capability,normalized);
          const adapterVersion=identifier(normalizing.version)?normalizing.version:undefined;
          const normalizerVersion=identifier(normalizing.normalizerVersion)?normalizing.normalizerVersion:undefined;
          // Reject a trusted adapter's accidental credential reflection rather than exposing it.
          if(context.credential && JSON.stringify({data,providerId:candidate.id,adapterId:candidate.adapter,provider:candidate.provider,source:candidate.source,adapterVersion,normalizerVersion,requestId}).includes(context.credential)) throw new ProviderExecutionError("NORMALIZATION_ERROR");
          return {data,adapterVersion,normalizerVersion};
        });
        const value=await Promise.race([operation,cancellation,new Promise<never>((_,reject)=> {timer=setTimeout(()=> {controller.abort();reject(new ProviderExecutionError("TIMEOUT"));},Math.min(policy.timeoutMs,remaining));})]);
        if(executionAborted(consumerSignal)) return fail({class:"POLICY_BLOCK",code:"CONSUMER_CANCELLED"});
        const latencyMs=Math.max(0,Date.now()-attemptStarted);
        this.health.success(candidate.id,latencyMs);this.counters.successCount++;
        trace.push({providerId:candidate.id,stage:"SUCCESS"});
        return {ok:true,capability,data:value.data,provenance:{providerId:candidate.id,provider:candidate.provider,source:candidate.source,capability,executedAt:new Date().toISOString(),adapterId:candidate.adapter!,adapterVersion:value.adapterVersion,normalizerVersion:value.normalizerVersion,fallbackUsed,attemptCount,requestId,latencyMs},execution:execution()};
      } catch(error) {
        // Explicit consumer cancellation is not provider failure and never triggers fallback.
        if(executionAborted(consumerSignal)) {trace.push({providerId:candidate.id,stage:"FAILURE",reason:"CONSUMER_CANCELLED",failureClass:"POLICY_BLOCK"});return fail({class:"POLICY_BLOCK",code:"CONSUMER_CANCELLED"});}
        last=classifyProviderFailure(error);this.counters.providerFailures++;
        if(last.class==="TIMEOUT") this.counters.timeoutCount++;
        this.health.failure(candidate.id,last.class,Math.max(0,Date.now()-attemptStarted),lease);
        trace.push({providerId:candidate.id,stage:"FAILURE",reason:last.code,failureClass:last.class});
        if(last.class==="INPUT_ERROR" || last.class==="POLICY_BLOCK" || !policy.fallback || !policy.fallbackOn.includes(last.class)) return fail(last);
      } finally {if(timer)clearTimeout(timer);removeExecutionAbort(consumerSignal,cancel);controller.abort();this.health.release(candidate.id,lease);}
    }
    return fail(last);
  }
}
