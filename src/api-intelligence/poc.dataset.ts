import { PublicApisSource } from "./sources/public-apis.source.js";
import { LeadGenSource } from "./sources/lead-gen.source.js";
import { validateApiEntry, type ApiEntry } from "./registry/api.schema.js";
/** Small manually selected discovery snapshot; no commercial/health claims are trusted. */
export function createApiPocDataset(): ApiEntry[] {
  const publicSource=new PublicApisSource(), leadSource=new LeadGenSource();
  const seeds: Array<[string,string,string,string,string[]]> = [
    ["Open-Meteo","https://open-meteo.com/","Weather","No",["weather.current","weather.forecast"]],
    ["OpenWeatherMap","https://openweathermap.org/api","Weather","apiKey",["weather.current","weather.forecast"]],
    ["Nominatim","https://nominatim.org/release-docs/latest/api/Overview/","Geocoding","No",["geo.geocode","geo.reverse_geocode"]],
    ["OpenCage","https://opencagedata.com/api","Geocoding","apiKey",["geo.geocode","geo.reverse_geocode"]],
    ["OpenCorporates","http://api.opencorporates.com/documentation/API-Reference","Business","apiKey",["business.company_lookup"]],
    ["REST Countries","https://restcountries.com/","General","No",["utility.country_data"]],
    ["ipify","https://www.ipify.org/","General","No",["utility.ip_lookup"]],
    ["World Bank","https://datahelpdesk.worldbank.org/knowledgebase/topics/125589-developer-information","General","No",["utility.public_data"]]
  ];
  const entries=seeds.map(([name,url,category,auth,capabilities])=>{
    const entry=publicSource.normalize({name,url,category,auth,https:url.startsWith("https:")?"Yes":"No",cors:"Unknown"});
    entry.capabilities=capabilities; entry.metadata.selection="Manually selected P0 discovery snapshot; not verified service configuration";
    return validateApiEntry(entry);
  });
  for (const [name,url] of [["Leads Finder","https://apify.com/code_crafter/leads-finder"],["LinkedIn Scraper","https://apify.com/dataweave/linkedin-profile-scraper"]]) entries.push(leadSource.normalize({name,url,category:"lead",auth:"unknown",https:"Yes",cors:"Unknown"}));
  return entries;
}
