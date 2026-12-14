import { ApiRegistry } from "../registry/api.registry.js";
import { CapabilityResolver, type CapabilityRequest } from "../resolver/capability.resolver.js";
import { AdapterAccessError, type ApiAdapter, type ApiAdapterFactory, type CredentialResolver, type CapabilityResult } from "./adapter.contract.js";
/** Factories are host-registered closures (e.g. dynamic import); metadata never becomes executable paths. */
export class LazyAdapterLoader {
  private factories = new Map<string,ApiAdapterFactory>();
  private loaded = new Map<string,Promise<ApiAdapter>>();
  constructor(private readonly registry: ApiRegistry, private readonly credentials: CredentialResolver = async()=>undefined, private readonly timeoutMs=3000) {
    if (!Number.isFinite(timeoutMs) || timeoutMs<=0) throw new Error("API_TIMEOUT_INVALID");
  }
  register(key: string, factory: ApiAdapterFactory): void { if (this.factories.has(key)) throw new Error("API_ADAPTER_DUPLICATE"); this.factories.set(key,factory); }
  usesRegistry(registry:ApiRegistry):boolean { return this.registry===registry; }
  /** P1 single-candidate access uses the existing resolver, credential resolver and lazy cache.
   * The host must bound this entire operation, including loading and normalization. */
  async withAuthorizedAdapter<T>(request: CapabilityRequest, providerId: string, signal: AbortSignal,
    operation: (adapter: ApiAdapter, context: {credential?: string; signal: AbortSignal}) => Promise<T>): Promise<T> {
    const revision=this.registry.revision(providerId);
    const guard=()=> {
      if (signal.aborted || this.registry.revision(providerId)!==revision || !new CapabilityResolver(this.registry).resolve(request).candidates.some(e=>e.id===providerId)) throw new AdapterAccessError("PROVIDER_REVOKED");
    };
    guard();
    const entry=this.registry.get(providerId);
    const credential=entry.auth==="none" ? undefined : await this.credentials(providerId);
    guard();
    if (entry.auth!=="none" && (typeof credential!=="string" || !credential.trim())) throw new AdapterAccessError("MISSING_CREDENTIAL");
    const factory=this.factories.get(entry.adapter!);
    if (!factory) throw new AdapterAccessError("ADAPTER_UNAVAILABLE");
    const key=`${providerId}:${revision}`;
    let pending=this.loaded.get(key);
    if (!pending) {
      pending=Promise.resolve().then(()=> { guard(); return factory(entry); });
      this.loaded.set(key,pending);
      const current=pending;
      pending.catch(()=> { if(this.loaded.get(key)===current) this.loaded.delete(key); });
    }
    const current=pending;
    const aborted=()=> { if(this.loaded.get(key)===current) this.loaded.delete(key); };
    signal.addEventListener("abort",aborted,{once:true});
    try {
      const adapter=await pending; guard();
      if (!adapter.supports(request.capability)) throw new AdapterAccessError("ADAPTER_INCOMPATIBLE");
      guard();
      const result=await operation(adapter,{credential,signal}); guard(); return result;
    } finally { signal.removeEventListener("abort",aborted); }
  }
  async execute(request: CapabilityRequest, input: unknown): Promise<CapabilityResult> {
    const candidates=new CapabilityResolver(this.registry).resolve(request).candidates;
    if (!candidates.length) return {ok:false,code:"NO_APPROVED_PROVIDER",attempts:[]};
    const attempts: Array<{providerId:string;code:string}>=[];
    for (const candidate of candidates) {
      const revision=this.registry.revision(candidate.id), controller=new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const allowed=()=>this.registry.revision(candidate.id)===revision && new CapabilityResolver(this.registry).resolve(request).candidates.some(e=>e.id===candidate.id);
      try {
        const operation=async()=> {
          const credential=candidate.auth==="none" ? undefined : await this.credentials(candidate.id);
          if (candidate.auth!=="none" && !credential?.trim()) return {code:"MISSING_CREDENTIAL"} as const;
          if (!allowed() || controller.signal.aborted) return {code:"PROVIDER_REVOKED"} as const;
          const factory=this.factories.get(candidate.adapter!);
          if (!factory) return {code:"ADAPTER_UNAVAILABLE"} as const;
          const key=`${candidate.id}:${revision}`;
          let adapter=this.loaded.get(key);
          if (!adapter) { adapter=Promise.resolve().then(()=>factory(candidate)); this.loaded.set(key,adapter); adapter.catch(()=>this.loaded.delete(key)); }
          const loaded=await adapter;
          if (!allowed() || controller.signal.aborted) return {code:"PROVIDER_REVOKED"} as const;
          if (!loaded.supports(request.capability)) return {code:"ADAPTER_INCOMPATIBLE"} as const;
          const value=await loaded.execute(request.capability,input,{credential,signal:controller.signal});
          if (!allowed() || controller.signal.aborted) return {code:"PROVIDER_REVOKED"} as const;
          return {value} as const;
        };
        const result=await Promise.race([operation(),new Promise<{code:string}>(resolve=> { timer=setTimeout(()=> { controller.abort(); resolve({code:"PROVIDER_TIMEOUT"}); },this.timeoutMs); })]);
        if ("value" in result) return {ok:true,providerId:candidate.id,value:result.value};
        attempts.push({providerId:candidate.id,code:result.code});
      } catch { attempts.push({providerId:candidate.id,code:"PROVIDER_UNAVAILABLE"}); }
      finally { if(timer) clearTimeout(timer); controller.abort(); }
    }
    return {ok:false,code:"PROVIDERS_UNAVAILABLE",attempts};
  }
}
