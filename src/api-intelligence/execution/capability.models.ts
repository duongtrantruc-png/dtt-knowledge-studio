export interface GeoCoordinates {latitude:number;longitude:number}
export interface GeoLocation extends GeoCoordinates {label:string}
/** Provider-independent inputs validated by the existing P1 capability contracts. */
export interface CapabilityInputMap {
  "weather.current":GeoCoordinates;
  "weather.forecast":GeoCoordinates & {days?:number};
  "geo.geocode":{query:string};
  "geo.reverse_geocode":GeoCoordinates;
  "business.company_lookup":{query:string};
  "business.lead_enrichment":{companyDomain:string};
  "utility.country_data":{countryCode:string};
  "utility.ip_lookup":{ip:string};
  "utility.public_data":{query:string};
}
export interface CapabilityDataMap {
  "weather.current":GeoCoordinates & {temperatureC:number;observedAt:string};
  "weather.forecast":GeoCoordinates & {days:Array<{date:string;minC:number;maxC:number}>};
  "geo.geocode":{locations:GeoLocation[]};
  "geo.reverse_geocode":GeoLocation;
  "business.company_lookup":{companies:Array<{name:string;countryCode:string|null;domain:string|null}>};
  "business.lead_enrichment":{companyName:string;companyDomain:string;employeeCount:number|null};
  "utility.country_data":{countryCode:string;name:string;capital:string|null};
  "utility.ip_lookup":{ip:string;countryCode:string|null};
  "utility.public_data":{records:Array<{id:string;label:string;value:string|number|null}>};
}
export type ExecutionCapability=keyof CapabilityDataMap;
export type NormalizedCapabilityData=CapabilityDataMap[ExecutionCapability];
