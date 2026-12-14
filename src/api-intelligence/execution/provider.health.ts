import type { FailureClass } from "./execution.types.js";
export type RuntimeHealthState = "UNKNOWN" | "HEALTHY" | "DEGRADED" | "UNHEALTHY" | "COOLDOWN";
export interface RuntimeProviderHealth {
  providerId:string; state:RuntimeHealthState; lastSuccess:number|null; lastFailure:number|null;
  consecutiveFailures:number; lastFailureClass:FailureClass|null; cooldownUntil:number|null; latencyMs:number|null;
}
export class ProviderHealthStore {
  private readonly records=new Map<string,RuntimeProviderHealth>();
  private readonly probes=new Map<string,object>();
  private readonly now:()=>number;
  readonly threshold:number; readonly cooldownMs:number;
  constructor(options:{threshold?:number;cooldownMs?:number;now?:()=>number}={}) {
    this.threshold=options.threshold ?? 3; this.cooldownMs=options.cooldownMs ?? 30_000; this.now=options.now ?? Date.now;
    if(!Number.isInteger(this.threshold) || this.threshold<1 || this.threshold>100 || !Number.isFinite(this.cooldownMs) || this.cooldownMs<1 || this.cooldownMs>3_600_000) throw new Error("API_HEALTH_POLICY_INVALID");
  }
  get(providerId:string):RuntimeProviderHealth {
    const r:RuntimeProviderHealth=structuredClone(this.records.get(providerId) ?? {providerId,state:"UNKNOWN" as const,lastSuccess:null,lastFailure:null,consecutiveFailures:0,lastFailureClass:null,cooldownUntil:null,latencyMs:null});
    if(r.state==="COOLDOWN" && r.cooldownUntil!==null && this.now()>=r.cooldownUntil) r.state="UNHEALTHY";
    return r;
  }
  list():RuntimeProviderHealth[] {return [...this.records.keys()].sort().map(id=>this.get(id));}
  /** Expired circuits admit one on-demand probe; explicit override still allows only one probe. */
  acquire(providerId:string,allowCooldownProbe=false,lease:object={}):"READY"|"COOLDOWN"|"PROBE_IN_FLIGHT" {
    const r=this.get(providerId);
    if(this.probes.has(providerId)) return "PROBE_IN_FLIGHT";
    if(r.state==="COOLDOWN" && !allowCooldownProbe) return "COOLDOWN";
    if(r.state==="UNHEALTHY" || r.state==="COOLDOWN") this.probes.set(providerId,lease);
    return "READY";
  }
  release(providerId:string,lease:object):void {if(this.probes.get(providerId)===lease)this.probes.delete(providerId);}
  success(providerId:string,latencyMs:number):void {
    const r=this.get(providerId); r.state="HEALTHY"; r.lastSuccess=this.now(); r.consecutiveFailures=0; r.cooldownUntil=null; r.latencyMs=latencyMs;
    this.records.set(providerId,r);
  }
  failure(providerId:string,failureClass:FailureClass,latencyMs:number,lease?:object):void {
    if(failureClass==="INPUT_ERROR" || failureClass==="POLICY_BLOCK") return;
    const r=this.get(providerId); r.lastFailure=this.now(); r.lastFailureClass=failureClass; r.consecutiveFailures++; r.latencyMs=latencyMs;
    if((lease && this.probes.get(providerId)===lease) || r.consecutiveFailures>=this.threshold) {r.state="COOLDOWN";r.cooldownUntil=this.now()+this.cooldownMs;} else r.state="DEGRADED";
    this.records.set(providerId,r);
  }
}
