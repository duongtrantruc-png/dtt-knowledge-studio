import {createApiPocDataset} from '../poc.dataset.js';
import {validateApiEntry, type ApiEntry} from '../registry/api.schema.js';
import type {ExecutionCapability} from '../execution/capability.models.js';

export interface ProviderProfile {
  id:string; endpoint:string; docsUrl:string; references:string[]; verifiedAt:string;
  adapter:string|null; capabilities:ExecutionCapability[]; auth:ApiEntry['auth'];
  pricing:ApiEntry['pricing']; rateLimit:string; privacy:ApiEntry['privacyRisk'];
  terms:string; limitations:string[]; exclusion:string|null;
}
const verifiedAt='2026-10-03';
const profiles:ProviderProfile[]=[
  {id:'open-meteo',endpoint:'https://api.open-meteo.com/v1/forecast',docsUrl:'https://open-meteo.com/en/docs',references:['https://open-meteo.com/en/docs','https://open-meteo.com/en/terms'],verifiedAt,adapter:'p6.open-meteo',capabilities:['weather.current','weather.forecast'],auth:'none',pricing:'free',rateLimit:'Free non-commercial: below 10000/day, 5000/hour, 600/minute; no immediate retry',privacy:'medium',terms:'CC-BY-4.0; free endpoint non-commercial; commercial subscription separately reviewed',limitations:['NON_COMMERCIAL_ENDPOINT','PROVIDER_LOCATION_LOGGING','NO_SLA'],exclusion:null},
  {id:'openweathermap',endpoint:'https://api.openweathermap.org/data/2.5/weather',docsUrl:'https://openweathermap.org/api/current',references:['https://openweathermap.org/api/current','https://openweathermap.org/price'],verifiedAt,adapter:'p6.openweathermap',capabilities:['weather.current'],auth:'apiKey',pricing:'unknown',rateLimit:'Plan-dependent; handle 429 without same-provider retry',privacy:'medium',terms:'Provider subscription and attribution require deployment review',limitations:['PLAN_AND_TERMS_REVIEW'],exclusion:null},
  {id:'opencage',endpoint:'https://api.opencagedata.com/geocode/v1/json',docsUrl:'https://opencagedata.com/api',references:['https://opencagedata.com/api','https://opencagedata.com/pricing'],verifiedAt,adapter:'p6.opencage',capabilities:['geo.geocode','geo.reverse_geocode'],auth:'apiKey',pricing:'paid',rateLimit:'Trial: 2500/day and 1/second; trial is not an ongoing free tier; 402/429 stop retries',privacy:'medium',terms:'Trial/paid deployment and attribution require review',limitations:['PLAN_AND_TERMS_REVIEW','EXPLICIT_LOCATION_ONLY'],exclusion:null},
  {id:'rest-countries',endpoint:'https://api.restcountries.com/countries/v5',docsUrl:'https://restcountries.com/docs/countries',references:['https://restcountries.com/docs/countries'],verifiedAt,adapter:'p6.rest-countries',capabilities:['utility.country_data'],auth:'apiKey',pricing:'free-tier',rateLimit:'Account-plan limits; 429 handled without immediate retry; quota not live verified',privacy:'low',terms:'Current v5 bearer-auth service; legacy P0 no-auth claim superseded for this mapping',limitations:['PLAN_AND_TERMS_REVIEW'],exclusion:null},
  {id:'opencorporates',endpoint:'https://api.opencorporates.com/v0.4/companies/search',docsUrl:'https://api.opencorporates.com/documentation/API-Reference',references:['https://api.opencorporates.com/documentation/API-Reference'],verifiedAt,adapter:'p6.opencorporates',capabilities:['business.company_lookup'],auth:'apiKey',pricing:'unknown',rateLimit:'Account-dependent; 429 handled without same-provider retry',privacy:'medium',terms:'Company metadata only; provider commercial terms require review',limitations:['PLAN_AND_TERMS_REVIEW','NO_PERSONAL_PROFILING'],exclusion:null},
  {id:'nominatim',endpoint:'https://nominatim.openstreetmap.org',docsUrl:'https://operations.osmfoundation.org/policies/nominatim/',references:['https://operations.osmfoundation.org/policies/nominatim/'],verifiedAt,adapter:null,capabilities:[],auth:'none',pricing:'free',rateLimit:'Public service max 1/second; application identification/attribution required',privacy:'medium',terms:'ODbL and application-specific acceptable-use restrictions',limitations:['APPLICATION_POLICY_REVIEW_REQUIRED'],exclusion:'Generic geocoding gateway has no deliberate application-specific public-service approval; no adapter or live call'},
  {id:'ipify',endpoint:'https://api.ipify.org',docsUrl:'https://www.ipify.org/',references:['https://www.ipify.org/'],verifiedAt,adapter:null,capabilities:[],auth:'none',pricing:'free',rateLimit:'No load test; published service limit claim is not DTT quota proof',privacy:'medium',terms:'Public-IP echo service; geolocation is a separate service',limitations:['CONTRACT_MISMATCH'],exclusion:'Caller public-IP echo cannot satisfy lookup of explicitly supplied IP/country; do not silently substitute semantics'},
];
export function providerProfiles():ProviderProfile[] {return structuredClone(profiles);}
export function providerProfile(id:string):ProviderProfile|undefined {const p=profiles.find(p=>p.id===id);return p&&structuredClone(p);}
/** Discovery-derived host candidates only. No approval or activation is created here. */
export function createP6ProviderCandidates():ApiEntry[] {
  return createApiPocDataset().map(entry=>{const p=providerProfile(entry.id);if(!p)return entry;
    return validateApiEntry({...entry,endpoint:p.endpoint,docsUrl:p.docsUrl,provider:new URL(p.endpoint).hostname,https:true,auth:p.auth,adapter:p.adapter,pricing:p.pricing,freeTier:p.pricing==='free'?true:p.pricing==='free-tier'?true:p.pricing==='unknown'?null:false,rateLimit:p.rateLimit,privacyRisk:p.privacy,
      license:{name:p.terms,commercial:'unknown'},metadata:{...entry.metadata,p6OfficialDocs:p.docsUrl,p6VerifiedAt:p.verifiedAt,p6Scope:p.exclusion??'Host-reviewed protocol mapping; not Founder approval'}});
  });
}
