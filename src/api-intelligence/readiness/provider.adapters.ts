import type {ApiEntry} from '../registry/api.schema.js';
import type {NormalizingApiAdapter} from '../adapters/adapter.contract.js';
import {LazyAdapterLoader} from '../adapters/adapter.loader.js';
import {validateCapabilityInput,validateCapabilityData} from '../execution/capability.contracts.js';
import {ProviderExecutionError} from '../execution/execution.types.js';
import {providerProfile,providerProfiles} from './provider.catalog.js';
import {publicHttpsJsonTransport,type ProviderJsonTransport} from './provider.transport.js';
type Obj=Record<string,unknown>;
const invalid=():never=>{throw new ProviderExecutionError('NORMALIZATION_ERROR');};
function obj(value:unknown):Obj {if(!value||typeof value!=='object'||Array.isArray(value)||Object.getPrototypeOf(value)!==Object.prototype||!Object.values(Object.getOwnPropertyDescriptors(value)).every(d=>Object.hasOwn(d,'value')))return invalid();return value as Obj;}
function array(value:unknown,max:number):unknown[] {if(!Array.isArray(value)||value.length>max||Object.keys(value).length!==value.length)return invalid();return value;}
const number=(v:unknown):number=>typeof v==='number'&&Number.isFinite(v)?v:invalid();
const text=(v:unknown):string=>typeof v==='string'?v:invalid();
const credential=(v:string|undefined):string=>typeof v==='string'&&v.trim()&&v.length<=1024&&!/[\x00-\x20\x7f]/.test(v)?v: (()=>{throw new ProviderExecutionError('AUTH');})();

/** Five host-registered adapters; never execute paths/URLs supplied by registry metadata. */
export function createP6ProviderAdapter(entry:ApiEntry,transport:ProviderJsonTransport=publicHttpsJsonTransport):NormalizingApiAdapter {
  const profile=providerProfile(entry.id);
  if(!profile?.adapter||entry.adapter!==profile.adapter||entry.endpoint!==profile.endpoint||entry.auth!==profile.auth||entry.provider!==new URL(profile.endpoint).hostname)throw new ProviderExecutionError('POLICY_BLOCK');
  return {
    version:'p6.1',normalizerVersion:'p6.1',supports:capability=>profile.capabilities.includes(capability as never),
    async execute(capability,input,context) {
      if(!profile.capabilities.includes(capability as never))throw new ProviderExecutionError('INPUT_ERROR');
      const value=obj(validateCapabilityInput(capability,input)),url=new URL(profile.endpoint),headers:Record<string,string>={};
      if(entry.id==='open-meteo') {
        url.searchParams.set('latitude',String(value.latitude));url.searchParams.set('longitude',String(value.longitude));url.searchParams.set('timezone','GMT');url.searchParams.set('temperature_unit','celsius');
        if(capability==='weather.current')url.searchParams.set('current','temperature_2m');
        else{url.searchParams.set('daily','temperature_2m_min,temperature_2m_max');url.searchParams.set('forecast_days',String(value.days??7));}
      } else if(entry.id==='openweathermap') {
        url.searchParams.set('lat',String(value.latitude));url.searchParams.set('lon',String(value.longitude));url.searchParams.set('units','metric');url.searchParams.set('appid',credential(context.credential));
      } else if(entry.id==='opencage') {
        url.searchParams.set('q',capability==='geo.geocode'?text(value.query):`${value.latitude},${value.longitude}`);url.searchParams.set('key',credential(context.credential));url.searchParams.set('limit','20');url.searchParams.set('no_annotations','1');url.searchParams.set('no_record','1');
      } else if(entry.id==='rest-countries') {
        url.pathname+=`/codes.alpha_2/${text(value.countryCode)}`;url.searchParams.set('response_fields','names.common,codes.alpha_2,capitals');headers.authorization=`Bearer ${credential(context.credential)}`;
      } else if(entry.id==='opencorporates') {
        url.searchParams.set('q',text(value.query));url.searchParams.set('per_page','20');url.searchParams.set('api_token',credential(context.credential));
      }
      return transport({url,headers,signal:context.signal,timeoutMs:Math.min(context.timeoutMs??5000,10000)});
    },
    normalize(response,capability) {
      try {
        let data:unknown;
        if(entry.id==='open-meteo') {
          const raw=obj(response),coords={latitude:number(raw.latitude),longitude:number(raw.longitude)};
          if(capability==='weather.current'){const current=obj(raw.current),time=text(current.time);data={...coords,temperatureC:number(current.temperature_2m),observedAt:/Z$|[+-]\d\d:\d\d$/.test(time)?time:time+'Z'};}
          else{const daily=obj(raw.daily),times=array(daily.time,16),min=array(daily.temperature_2m_min,16),max=array(daily.temperature_2m_max,16);if(times.length!==min.length||times.length!==max.length||!times.length)return invalid();data={...coords,days:times.map((date,i)=>({date:text(date),minC:number(min[i]),maxC:number(max[i])}))};}
        } else if(entry.id==='openweathermap') {
          const raw=obj(response),coords=obj(raw.coord),main=obj(raw.main);const epoch=number(raw.dt);if(epoch<0||epoch>1e11)return invalid();data={latitude:number(coords.lat),longitude:number(coords.lon),temperatureC:number(main.temp),observedAt:new Date(epoch*1000).toISOString()};
        } else if(entry.id==='opencage') {
          const raw=obj(response);if(obj(raw.status).code!==200)return invalid();
          const locations=array(raw.results,20).map(row=>{const value=obj(row),geometry=obj(value.geometry);return {latitude:number(geometry.lat),longitude:number(geometry.lng),label:text(value.formatted)};});
          if(capability==='geo.reverse_geocode'&&!locations.length)return invalid();data=capability==='geo.geocode'?{locations}:locations[0];
        } else if(entry.id==='rest-countries') {
          const objects=array(obj(obj(response).data).objects,1);if(objects.length!==1)return invalid();const row=obj(objects[0]),capitals=row.capitals===undefined?[]:array(row.capitals,20);data={countryCode:text(obj(row.codes).alpha_2),name:text(obj(row.names).common),capital:capitals.length?text(obj(capitals[0]).name):null};
        } else if(entry.id==='opencorporates') {
          const rows=array(obj(obj(response).results).companies,50);data={companies:rows.map(row=>{const company=obj(obj(row).company),code=company.jurisdiction_code;return {name:text(company.name),countryCode:typeof code==='string'&&/^[a-z]{2}(?:_[a-z0-9]+)?$/i.test(code)?code.slice(0,2).toUpperCase():null,domain:null};})};
        } else return invalid();
        return validateCapabilityData(capability,data);
      } catch {return invalid();}
    },
  };
}
export function registerP6ProviderAdapters(loader:LazyAdapterLoader,transport:ProviderJsonTransport=publicHttpsJsonTransport):void {
  for(const profile of providerProfiles())if(profile.adapter)loader.register(profile.adapter,async entry=>createP6ProviderAdapter(entry,transport));
}
