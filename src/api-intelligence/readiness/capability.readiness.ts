import {ApiRegistry} from '../registry/api.registry.js';
import {safePublicUrl,type ApiEntry} from '../registry/api.schema.js';
import {listExecutionCapabilities,supportsExecutionCapability} from '../execution/capability.contracts.js';
import {providerProfile,type ProviderProfile} from './provider.catalog.js';

export const READINESS_STATES=['READY','READY_WITH_LIMITATIONS','NEEDS_CREDENTIAL','NOT_AUDITED','NO_SAFE_PROVIDER','LIVE_UNVERIFIED','BLOCKED'] as const;
export type ReadinessState=typeof READINESS_STATES[number];
export const CREDENTIAL_STATES=['NO_CREDENTIAL_REQUIRED','CREDENTIAL_AVAILABLE_VIA_APPROVED_DTT_MECHANISM','CREDENTIAL_REQUIRED_BUT_MISSING','CREDENTIAL_CONFIGURATION_UNVERIFIED'] as const;
export type CredentialReadiness=typeof CREDENTIAL_STATES[number];
export type LiveVerification='NOT_RUN'|'PASS'|'FAIL'|'TIMEOUT';
/** Trusted host evidence only, tied to the current registry revision. Never consumer/source metadata. */
export interface ProviderReadinessEvidence {providerId:string;registryRevision:number;offlineCapabilities:string[];credentialState:CredentialReadiness;live:LiveVerification;liveAt:string|null;termsReviewed:boolean}
export interface FallbackEvidence {capability:string;providerIds:string[];registryRevisions:number[];verified:boolean}
export interface ProviderReadiness {
  providerId:string;governance:ApiEntry['status'];registryRevision:number;approved:boolean;adapterAvailable:boolean;
  identityVerified:boolean;officialDocs:string[];endpoint:string|null;authentication:ApiEntry['auth'];credentialState:CredentialReadiness;
  offline:'PASS'|'UNVERIFIED';live:LiveVerification;liveFresh:boolean;liveAt:string|null;privacy:ApiEntry['privacyRisk'];
  offlineAt:string|null;
  rateLimit:string|null;terms:string|null;limitations:string[];state:ReadinessState;reasonCodes:string[];
}
export interface CapabilityReadiness {
  capability:string|null;contract:'IMPLEMENTED'|'UNSUPPORTED';contractReference:string;
  inputContract:string;outputContract:string;
  consumers:string[];privacy:ApiEntry['privacyRisk'];providers:ProviderReadiness[];approvedProviders:string[];
  fallback:'NO_FALLBACK'|'SINGLE_PROVIDER'|'MULTI_PROVIDER_FALLBACK_READY';state:ReadinessState;reasonCodes:string[];lastVerified:string|null;
}
const plain=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&Object.getPrototypeOf(v)===Object.prototype&&Object.getOwnPropertySymbols(v).length===0&&Object.values(Object.getOwnPropertyDescriptors(v)).every(d=>Object.hasOwn(d,'value'));
const id=(v:unknown):v is string=>typeof v==='string'&&/^[a-z0-9][a-z0-9._-]{0,127}$/.test(v)&&!/^(sk-|ghp_|github_pat_)/.test(v);
const iso=(v:unknown):v is string=>typeof v==='string'&&v.length<=40&&/^\d{4}-\d\d-\d\dT/.test(v)&&Number.isFinite(Date.parse(v));
const privacy=(capability:string):ApiEntry['privacyRisk']=>capability==='utility.country_data'||capability==='utility.public_data'?'low':capability==='business.lead_enrichment'?'high':'medium';
function validateEvidence(e:ProviderReadinessEvidence):void {
  const keys=['providerId','registryRevision','offlineCapabilities','credentialState','live','liveAt','termsReviewed'];
  if(!plain(e)||Object.keys(e).some(k=>!keys.includes(k))||!id(e.providerId)||!Number.isSafeInteger(e.registryRevision)||e.registryRevision<0||!Array.isArray(e.offlineCapabilities)||e.offlineCapabilities.length>20||e.offlineCapabilities.some(c=>!supportsExecutionCapability(c))||!CREDENTIAL_STATES.includes(e.credentialState)||!['NOT_RUN','PASS','FAIL','TIMEOUT'].includes(e.live)||typeof e.termsReviewed!=='boolean'||(e.live==='NOT_RUN'?e.liveAt!==null:!iso(e.liveAt)))throw new Error('READINESS_EVIDENCE_INVALID');
}
/** Pure metadata projection from the authoritative central registry. No loader, transport or credential resolver. */
export class CapabilityReadinessInventory {
  #evidence:Map<string,ProviderReadinessEvidence>;#fallback:FallbackEvidence[];
  #registry:ApiRegistry;#now:()=>number;
  constructor(registry:ApiRegistry,evidence:ProviderReadinessEvidence[]=[],fallback:FallbackEvidence[]=[],now:()=>number=Date.now) {
    this.#registry=registry;this.#now=now;
    for(const e of evidence)validateEvidence(e);
    if(new Set(evidence.map(e=>e.providerId)).size!==evidence.length||evidence.length>100)throw new Error('READINESS_EVIDENCE_INVALID');
    for(const f of fallback)if(!plain(f)||Object.keys(f).some(k=>!['capability','providerIds','registryRevisions','verified'].includes(k))||!supportsExecutionCapability(f.capability)||!Array.isArray(f.providerIds)||f.providerIds.length<2||f.providerIds.length>10||new Set(f.providerIds).size!==f.providerIds.length||f.providerIds.some(p=>!id(p))||!Array.isArray(f.registryRevisions)||f.registryRevisions.length!==f.providerIds.length||f.registryRevisions.some(n=>!Number.isSafeInteger(n)||n<0)||typeof f.verified!=='boolean')throw new Error('READINESS_EVIDENCE_INVALID');
    this.#evidence=new Map(structuredClone(evidence).map(e=>[e.providerId,e]));this.#fallback=structuredClone(fallback);
  }
  #provider(entry:ApiEntry,capability:string):ProviderReadiness {
    const p:ProviderProfile|undefined=providerProfile(entry.id),revision=this.#registry.revision(entry.id),record=this.#evidence.get(entry.id),e=record?.registryRevision===revision?record:undefined;
    const identity=!!p&&entry.endpoint===p.endpoint&&entry.docsUrl===p.docsUrl&&entry.provider===new URL(p.endpoint).hostname&&entry.auth===p.auth;
    const mapped=!!p?.adapter&&entry.adapter===p.adapter&&p.capabilities.includes(capability as never);
    const safe=identity&&mapped&&entry.https&&safePublicUrl(entry.endpoint)&&entry.endpoint.startsWith('https:')&&entry.auth!=='unknown'&&!p?.exclusion&&entry.privacyRisk!=='high';
    const approved=['APPROVED','ACTIVE'].includes(entry.status),audit=this.#registry.auditReport(entry.id);
    const audited=!!audit&&!audit.findings.some(f=>f.verdict==='fail');
    const credentialState=entry.auth==='none'?'NO_CREDENTIAL_REQUIRED':e?.credentialState&&e.credentialState!=='NO_CREDENTIAL_REQUIRED'?e.credentialState:'CREDENTIAL_CONFIGURATION_UNVERIFIED';
    const credentialOk=entry.auth==='none'||credentialState==='CREDENTIAL_AVAILABLE_VIA_APPROVED_DTT_MECHANISM';
    const offline=e?.offlineCapabilities.includes(capability)?'PASS':'UNVERIFIED';
    const live=e?.live??'NOT_RUN',liveAt=e?.liveAt??null,age=liveAt?this.#now()-Date.parse(liveAt):Infinity,liveFresh=live==='PASS'&&age>=0&&age<=86400000;
    const limitations=(p?.limitations??[]).filter(c=>c!=='PLAN_AND_TERMS_REVIEW'||!e?.termsReviewed);
    let state:ReadinessState,reasonCodes:string[];
    if(entry.status==='BLOCKED'||entry.status==='DEPRECATED'){state='BLOCKED';reasonCodes=['REGISTRY_DISABLED'];}
    else if(!safe){state='NO_SAFE_PROVIDER';reasonCodes=[p?.exclusion?'PROVIDER_CONTRACT_OR_POLICY_EXCLUDED':'IDENTITY_PROTOCOL_OR_ADAPTER_UNVERIFIED'];}
    else if(!credentialOk){state='NEEDS_CREDENTIAL';reasonCodes=[credentialState, ...(approved?[]:['FOUNDER_APPROVAL_PENDING'])];}
    else if(!approved||!audited){state='NOT_AUDITED';reasonCodes=[!audited?'GOVERNANCE_AUDIT_PENDING':'FOUNDER_APPROVAL_PENDING'];}
    else if(offline!=='PASS'){state='NOT_AUDITED';reasonCodes=['OFFLINE_CONTRACT_UNVERIFIED_OR_STALE'];}
    else if(!liveFresh){state='LIVE_UNVERIFIED';reasonCodes=[live==='PASS'?'LIVE_EVIDENCE_EXPIRED':'LIVE_VERIFICATION_NOT_PASSED'];}
    else if(!e?.termsReviewed){state='NOT_AUDITED';reasonCodes=['DEPLOYMENT_TERMS_REVIEW_REQUIRED'];}
    else {state=limitations.length?'READY_WITH_LIMITATIONS':'READY';reasonCodes=limitations.length?['DOCUMENTED_USAGE_LIMITATIONS']:['ALL_READINESS_GATES_PASSED'];}
    return {providerId:id(entry.id)?entry.id:'redacted',governance:entry.status,registryRevision:revision,approved,adapterAvailable:mapped,identityVerified:identity,officialDocs:p?.references??[],endpoint:identity?p!.endpoint:null,authentication:entry.auth,credentialState,offline,offlineAt:offline==='PASS'?entry.lastVerified:null,live,liveFresh,liveAt,privacy:entry.privacyRisk,rateLimit:p?.rateLimit??null,terms:p?.terms??null,limitations,state,reasonCodes};
  }
  inventory():CapabilityReadiness[] {
    const ids=new Set([...listExecutionCapabilities(),...this.#registry.list().flatMap(e=>e.capabilities)]);
    return [...ids].sort().map(capability=>this.getCapabilityReadiness(capability));
  }
  getCapabilityReadiness(capability:string):CapabilityReadiness {
    if(!supportsExecutionCapability(capability))return {capability:null,contract:'UNSUPPORTED',contractReference:'execution/capability.contracts.ts',inputContract:'UNSUPPORTED',outputContract:'UNSUPPORTED',consumers:[],privacy:'unknown',providers:[],approvedProviders:[],fallback:'NO_FALLBACK',state:'BLOCKED',reasonCodes:['UNSUPPORTED_CAPABILITY'],lastVerified:null};
    const providers=this.#registry.list().filter(e=>e.capabilities.includes(capability)).map(e=>this.#provider(e,capability));
    const approvedProviders=providers.filter(p=>p.approved&&p.identityVerified&&p.adapterAvailable&&p.state!=='BLOCKED'&&p.state!=='NO_SAFE_PROVIDER').map(p=>p.providerId);
    const order:ReadinessState[]=['READY','READY_WITH_LIMITATIONS','LIVE_UNVERIFIED','NOT_AUDITED','NEEDS_CREDENTIAL','NO_SAFE_PROVIDER','BLOCKED'];
    const best=providers.filter(p=>p.state!=='NO_SAFE_PROVIDER'&&p.state!=='BLOCKED').sort((a,b)=>order.indexOf(a.state)-order.indexOf(b.state))[0];
    const state:ReadinessState=capability==='business.lead_enrichment'?'BLOCKED':best?.state??(providers.length&&providers.every(p=>p.state==='BLOCKED')?'BLOCKED':'NO_SAFE_PROVIDER');
    const eligible=providers.filter(p=>p.approved&&p.identityVerified&&p.adapterAvailable&&p.offline==='PASS'&&p.state!=='BLOCKED'&&p.state!=='NO_SAFE_PROVIDER'&&['NO_CREDENTIAL_REQUIRED','CREDENTIAL_AVAILABLE_VIA_APPROVED_DTT_MECHANISM'].includes(p.credentialState));
    const proof=this.#fallback.find(f=>f.capability===capability&&f.verified&&f.providerIds.every((id,i)=>eligible.some(p=>p.providerId===id&&p.registryRevision===f.registryRevisions[i])));
    const fallback=eligible.length===0?'NO_FALLBACK':eligible.length===1?'SINGLE_PROVIDER':proof?'MULTI_PROVIDER_FALLBACK_READY':'NO_FALLBACK';
    const timestamps=providers.map(p=>p.liveFresh?p.liveAt:p.offlineAt).filter((v):v is string=>!!v).sort();
    return {capability,contract:'IMPLEMENTED',contractReference:'execution/capability.models.ts + execution/capability.contracts.ts',inputContract:`CapabilityInputMap[${capability}]`,outputContract:`CapabilityDataMap[${capability}]`,consumers:['weather.forecast','geo.geocode'].includes(capability)?['PH','TT']:[],privacy:privacy(capability),providers,approvedProviders,fallback,state,reasonCodes:capability==='business.lead_enrichment'?['PERSONAL_PROFILING_OUT_OF_V1_SCOPE']:best?.reasonCodes??['NO_AUDITED_COMPATIBLE_PROVIDER'],lastVerified:timestamps.at(-1)??null};
  }
}
