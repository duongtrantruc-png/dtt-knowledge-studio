import { isIP } from "node:net";
import { ProviderExecutionError } from "./execution.types.js";
import type { NormalizedCapabilityData } from "./capability.models.js";
type Obj = Record<string,unknown>;
const object=(v:unknown):v is Obj => !!v && typeof v==="object" && Object.getPrototypeOf(v)===Object.prototype && Object.getOwnPropertySymbols(v).length===0 && Object.values(Object.getOwnPropertyDescriptors(v)).every(d=>Object.hasOwn(d,"value"));
const exact=(v:unknown,required:string[],optional:string[]=[]):v is Obj => object(v) && required.every(k=>Object.hasOwn(v,k)) && Object.keys(v).every(k=>[...required,...optional].includes(k));
const text=(v:unknown,max=200):v is string => typeof v==="string" && v.trim().length>0 && v.length<=max && !/[<>\x00-\x1f]/.test(v);
const num=(v:unknown,min:number,max:number) => typeof v==="number" && Number.isFinite(v) && v>=min && v<=max;
const country=(v:unknown) => typeof v==="string" && /^[A-Z]{2}$/.test(v);
const domain=(v:unknown) => typeof v==="string" && v.length<=253 && /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i.test(v);
const coords=(v:Obj) => num(v.latitude,-90,90) && num(v.longitude,-180,180);
const date=(v:unknown) => typeof v==="string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0,10)===v;
const list=(v:unknown,max:number,check:(x:unknown)=>boolean) => Array.isArray(v) && v.length<=max && Object.keys(v).length===v.length && v.every(check);
interface Contract { input:(v:unknown)=>boolean; data:(v:unknown)=>boolean }
const location=(v:unknown)=>exact(v,["latitude","longitude","label"]) && coords(v) && text(v.label);
const query=(v:unknown)=>exact(v,["query"]) && text(v.query);
const contracts:Record<string,Contract> = {
  "weather.current": {
    input:v=>exact(v,["latitude","longitude"]) && coords(v),
    data:v=>exact(v,["latitude","longitude","temperatureC","observedAt"]) && coords(v) && num(v.temperatureC,-150,100) && typeof v.observedAt==="string" && /^\d{4}-\d{2}-\d{2}T/.test(v.observedAt) && v.observedAt.length<=40 && Number.isFinite(Date.parse(v.observedAt))
  },
  "weather.forecast": {
    input:v=>exact(v,["latitude","longitude"],["days"]) && coords(v) && (v.days===undefined || (Number.isInteger(v.days) && num(v.days,1,16))),
    data:v=>exact(v,["latitude","longitude","days"]) && coords(v) && list(v.days,16,d=>exact(d,["date","minC","maxC"]) && date(d.date) && num(d.minC,-150,100) && num(d.maxC,-150,100) && (d.minC as number)<=(d.maxC as number))
  },
  "geo.geocode": {input:query,data:v=>exact(v,["locations"]) && list(v.locations,20,location)},
  "geo.reverse_geocode": {input:v=>exact(v,["latitude","longitude"]) && coords(v),data:location},
  "business.company_lookup": {input:query,data:v=>exact(v,["companies"]) && list(v.companies,50,c=>exact(c,["name","countryCode","domain"]) && text(c.name) && (c.countryCode===null || country(c.countryCode)) && (c.domain===null || domain(c.domain)))},
  "business.lead_enrichment": {
    input:v=>exact(v,["companyDomain"]) && domain(v.companyDomain),
    data:v=>exact(v,["companyName","companyDomain","employeeCount"]) && text(v.companyName) && domain(v.companyDomain) && (v.employeeCount===null || (Number.isInteger(v.employeeCount) && num(v.employeeCount,0,1e9)))
  },
  "utility.country_data": {input:v=>exact(v,["countryCode"]) && country(v.countryCode),data:v=>exact(v,["countryCode","name","capital"]) && country(v.countryCode) && text(v.name) && (v.capital===null || text(v.capital))},
  "utility.ip_lookup": {input:v=>exact(v,["ip"]) && typeof v.ip==="string" && !!isIP(v.ip),data:v=>exact(v,["ip","countryCode"]) && typeof v.ip==="string" && !!isIP(v.ip) && (v.countryCode===null || country(v.countryCode))},
  "utility.public_data": {input:query,data:v=>exact(v,["records"]) && list(v.records,100,r=>exact(r,["id","label","value"]) && text(r.id,128) && text(r.label) && (r.value===null || text(r.value,512) || num(r.value,-1e15,1e15)))}
};
export function validateCapabilityInput(capability:string,input:unknown):unknown {
  const contract=Object.hasOwn(contracts,capability) ? contracts[capability] : undefined;
  if (!contract) throw new ProviderExecutionError("INPUT_ERROR");
  if (!contract.input(input)) throw new ProviderExecutionError("INPUT_ERROR");
  return structuredClone(input);
}
export function validateCapabilityData(capability:string,data:unknown):NormalizedCapabilityData {
  const contract=Object.hasOwn(contracts,capability) ? contracts[capability] : undefined;
  if (!contract || !contract.data(data)) throw new ProviderExecutionError("INVALID_RESPONSE");
  return structuredClone(data) as NormalizedCapabilityData;
}
export function supportsExecutionCapability(capability:string):boolean { return Object.hasOwn(contracts,capability); }
/** Read-only runtime inventory; adding a contract automatically updates central readiness inventory. */
export function listExecutionCapabilities():string[] {return Object.keys(contracts).sort();}
