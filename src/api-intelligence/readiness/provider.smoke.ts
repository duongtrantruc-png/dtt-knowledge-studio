import {ApiRegistry} from '../registry/api.registry.js';
import {LazyAdapterLoader} from '../adapters/adapter.loader.js';
import type {NormalizingApiAdapter} from '../adapters/adapter.contract.js';
import {validateCapabilityInput,validateCapabilityData} from '../execution/capability.contracts.js';
import {providerProfile} from './provider.catalog.js';
import type {CredentialReadiness} from './capability.readiness.js';
import {ProviderExecutionError,FAILURE_CLASSES} from '../execution/execution.types.js';
export interface ProviderSmokeResult {providerId:string|null;capability:string|null;status:'PASS'|'FAIL'|'TIMEOUT'|'NOT_RUN_POLICY';reason:string;at:string;timeoutMs:number}
/** One foreground provider probe through the existing governance-bound loader. No retries or P1 health mutation. */
export class ControlledProviderSmoke {
  #registry:ApiRegistry;#loader:LazyAdapterLoader;
  constructor(registry:ApiRegistry,loader:LazyAdapterLoader) {if(!loader.usesRegistry(registry))throw new Error('SMOKE_REGISTRY_MISMATCH');this.#registry=registry;this.#loader=loader;}
  async verify(providerId:string,capability:string,credentialState:CredentialReadiness,timeoutMs=5000):Promise<ProviderSmokeResult> {
    if(!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>10000)throw new Error('SMOKE_TIMEOUT_INVALID');
    const profile=providerProfile(providerId),at=new Date().toISOString();
    const result=(status:ProviderSmokeResult['status'],reason:string):ProviderSmokeResult=>({providerId:profile?.id??null,capability:profile?.capabilities.includes(capability as never)?capability:null,status,reason,at,timeoutMs});
    if(!profile?.adapter||!profile.capabilities.includes(capability as never)||profile.exclusion)return result('NOT_RUN_POLICY','NO_SAFE_MAPPING');
    let entry;try{entry=this.#registry.get(providerId);}catch{return result('NOT_RUN_POLICY','PROVIDER_NOT_REGISTERED');}
    if(!['APPROVED','ACTIVE'].includes(entry.status)||entry.endpoint!==profile.endpoint||entry.docsUrl!==profile.docsUrl||entry.adapter!==profile.adapter||entry.auth!==profile.auth||entry.provider!==new URL(profile.endpoint).hostname||!entry.https||entry.privacyRisk==='high')return result('NOT_RUN_POLICY','PROVIDER_NOT_APPROVED_OR_ELIGIBLE');
    if(entry.auth!=='none'&&credentialState!=='CREDENTIAL_AVAILABLE_VIA_APPROVED_DTT_MECHANISM')return result('NOT_RUN_POLICY','CREDENTIAL_NOT_APPROVED_AVAILABLE');
    // Fixed public, non-personal samples; never accept arbitrary URLs, location/IP or sensitive user inputs.
    const input=validateCapabilityInput(capability,capability==='weather.forecast'?{latitude:0,longitude:0,days:1}:capability==='weather.current'||capability==='geo.reverse_geocode'?{latitude:0,longitude:0}:capability==='utility.country_data'?{countryCode:'CA'}:{query:capability==='geo.geocode'?'Bangkok':'Example company'});
    const controller=new AbortController();let timer:ReturnType<typeof setTimeout>|undefined;
    try {
      const operation=this.#loader.withAuthorizedAdapter({capability,requirements:{requiresHttps:true,privacyLevel:'medium'}},providerId,controller.signal,async(adapter,context)=>{
        const normalizer=adapter as NormalizingApiAdapter;if(typeof normalizer.normalize!=='function')throw new ProviderExecutionError('NORMALIZATION_ERROR');
        const raw=await adapter.execute(capability,input,{...context,timeoutMs});
        const data=validateCapabilityData(capability,await normalizer.normalize(raw,capability));
        if(context.credential&&JSON.stringify(data).includes(context.credential))throw new ProviderExecutionError('NORMALIZATION_ERROR');
      });
      await Promise.race([operation,new Promise<never>((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(new ProviderExecutionError('TIMEOUT'));},timeoutMs);})]);
      return result('PASS','NORMALIZED_REAL_PROVIDER_RESPONSE');
    } catch(error) {const code=error instanceof ProviderExecutionError&&FAILURE_CLASSES.includes(error.failureClass)?error.failureClass:'SAFE_VERIFICATION_FAILURE';return result(code==='TIMEOUT'?'TIMEOUT':'FAIL',code);}
    finally{if(timer)clearTimeout(timer);controller.abort();}
  }
}
