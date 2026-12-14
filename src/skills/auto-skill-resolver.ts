import type {SkillManifest,SkillRouteRequest} from './skill-hub.js';

/** Shared, bounded lexical ranking. It reads compact metadata only, never adapters or bodies. */
const stop=new Set('a an and are as at be by can could do for from help i in is it me of on or our please skill skills task that the this to use using want we with you your dtt external requires before plugin controlled acceptance fixture duoc cho cua va toi hay mot cac voi'.split(' '));
const forms:Record<string,string>={tests:'test',testing:'test',tested:'test',reviews:'review',reviewing:'review',scripting:'script',scripts:'script',automating:'automation',automate:'automation',windows:'windows',node:'nodejs',javascript:'javascript',nodejs:'nodejs',literatures:'literature',papers:'paper',citations:'citation',sources:'source',researching:'research',vulnerabilities:'vulnerability'};
export function routingTerms(text:string):string[]{
 const normalized=text.slice(0,4096).normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/node\.js/g,'nodejs');
 return [...new Set((normalized.match(/[\p{L}\p{N}]+/gu)??[]).map(word=>forms[word]??word).filter(word=>word.length>1&&!stop.has(word)))].slice(0,64);
}
export interface RankedSkillCandidate {manifest:SkillManifest;score:number;confidence:number}
export function rankSkillCandidates(manifests:SkillManifest[],request:SkillRouteRequest):RankedSkillCandidate[]{
 if(manifests.length>4096||typeof request.task!=='string'||request.task.length>4096)return [];
 const capability=request.capability;
 if(capability)return manifests.filter(m=>m.capabilities?.includes(capability)).map(manifest=>({manifest,score:1000,confidence:1})).sort((a,b)=>a.manifest.id.localeCompare(b.manifest.id));
 const query=routingTerms(request.task);if(!query.length)return [];
 const records=manifests.map(manifest=>{
   const weights=new Map<string,number>();
   for(const [text,weight] of [[manifest.name,4],[manifest.triggers.join(' '),4],[manifest.routingMetadata?.summary??manifest.description,2],[(manifest.routingMetadata?.keywords??[]).join(' '),1],[(manifest.routingMetadata?.aliases??[]).join(' '),4]] as const)
     for(const term of routingTerms(text))weights.set(term,Math.max(weights.get(term)??0,weight));
   return {manifest,weights};
 });
 const frequency=new Map<string,number>();for(const record of records)for(const term of record.weights.keys())frequency.set(term,(frequency.get(term)??0)+1);
 const idf=(term:string)=>Math.log(1+records.length/(1+(frequency.get(term)??0)));
 const total=query.reduce((sum,term)=>sum+idf(term),0);
 const ranked:RankedSkillCandidate[]=[];
 for(const {manifest,weights} of records){
   const matched=query.filter(term=>weights.has(term)),coverage=matched.reduce((sum,term)=>sum+idf(term),0)/total;
   const named=matched.filter(term=>(weights.get(term)??0)>=4);
   // A broad description overlap alone is insufficient; exact trigger phrases
   // and distinguishing name/alias terms can confidently route short requests.
   const phrase=manifest.triggers.some(trigger=>trigger.trim().length>2&&request.task.toLowerCase().includes(trigger.toLowerCase()));
   if(coverage<0.24||(!phrase&&(matched.length<2||!named.length)))continue;
   const score=matched.reduce((sum,term)=>sum+idf(term)*(weights.get(term)??0),0)+(phrase?6:0);
   ranked.push({manifest,score,confidence:coverage});
 }
 return ranked.sort((a,b)=>b.score-a.score||a.manifest.id.localeCompare(b.manifest.id));
}
