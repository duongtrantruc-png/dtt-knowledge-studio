import { createHash } from "node:crypto";
import { readFileSync, readdirSync, lstatSync, realpathSync, writeFileSync } from "node:fs";
import { basename, join, relative, resolve, isAbsolute, sep } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import type { SkillAdapter, SkillManifest, SkillRuntimeBinding } from "./skill-hub.js";
import type { SkillRoutingMetadata } from "./skill-hub.js";
import { routingTerms } from "./auto-skill-resolver.js";

export interface ExternalSkillCatalogEntry {
  id:string; name:string; source:"antigravity-shared"; sourcePath:string;
  plugin:string; digest:string; contentLoaded:false;
  routingMetadata?:SkillRoutingMetadata;
  sourceStat?:{size:number;mtimeMs:number};
}
export const ANTIGRAVITY_INDEX_PATH=fileURLToPath(new URL("../../docs/antigravity-skill-index.json",import.meta.url));
export function antigravitySourceRoot():string {
  return resolve(process.env.DTT_ANTIGRAVITY_SKILLS_ROOT ?? join(homedir(),".gemini","config","plugins"));
}
function fail(code:string):never {throw new Error(code)}
function inside(root:string,path:string):boolean {
  const rel=relative(root,path);return !!rel&&!isAbsolute(rel)&&rel!==".."&&!rel.startsWith(".."+sep);
}
function guardedPath(root:string,sourcePath:string):string {
  const abs=resolve(root),path=resolve(abs,sourcePath);
  if(isAbsolute(sourcePath)||!inside(abs,path)||basename(path)!=="SKILL.md")fail("EXTERNAL_SKILL_PATH_INVALID");
  try {
    if(!inside(realpathSync.native(abs),realpathSync.native(path)))fail("EXTERNAL_SKILL_PATH_INVALID");
    if(!lstatSync(path).isFile())fail("EXTERNAL_SKILL_PATH_INVALID");
  }catch(error){if(error instanceof Error&&error.message==="EXTERNAL_SKILL_PATH_INVALID")throw error;fail("EXTERNAL_SKILL_SOURCE_MISSING")}
  return path;
}
function canonicalId(path:string):string {return "antigravity:"+path.split("/").slice(0,-1).map(encodeURIComponent).join(":")}
function compactRoutingMetadata(body:string,name:string):SkillRoutingMetadata {
  const header=body.replace(/^\uFEFF/,"").slice(0,8192);
  const front=header.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const lines=(front?.[1]??"").split(/\r?\n/);
  let summary="";
  for(let i=0;i<lines.length;i++)if(/^description\s*:/.test(lines[i])){
    summary=lines[i].replace(/^description\s*:\s*/,"");
    if(/^[>|][-+]?\s*$/.test(summary)){const parts:string[]=[];while(i+1<lines.length&&/^\s+\S/.test(lines[i+1]))parts.push(lines[++i].trim());summary=parts.join(" ")}
    summary=summary.replace(/^['"]|['"]$/g,"");break;
  }
  if(!summary)summary=header.replace(front?.[0]??"","").split(/\r?\n/).filter(line=>line.trim()&&!line.startsWith("---")).slice(0,3).join(" ");
  summary=summary.slice(0,1200).trim()||name;
  const aliases=[...summary.matchAll(/['"]([^'"\n]{2,120})['"]/g)].map(match=>match[1]).slice(0,16);
  return {summary,keywords:routingTerms(name+" "+summary).slice(0,48),aliases};
}
/** Explicit sync phase only: read source bytes once and persist metadata, never bodies. */
export function buildAntigravityExternalCatalog(root:string):ExternalSkillCatalogEntry[]{
  const abs=resolve(root),files:string[]=[];
  const walk=(dir:string)=>{for(const name of readdirSync(dir).sort()){
    const path=join(dir,name),stat=lstatSync(path);
    if(stat.isSymbolicLink())fail("EXTERNAL_SKILL_PATH_INVALID");
    if(stat.isDirectory())walk(path);else if(name==="SKILL.md")files.push(relative(abs,path).split(sep).join("/"));
  }};
  try{walk(abs)}catch(error){if(error instanceof Error&&error.message==="EXTERNAL_SKILL_PATH_INVALID")throw error;fail("EXTERNAL_SKILL_SOURCE_MISSING")}
  return files.sort().map(sourcePath=>{
    const path=guardedPath(abs,sourcePath),body=readFileSync(path),stat=lstatSync(path),name=sourcePath.split("/").at(-2)!;
    return {id:canonicalId(sourcePath),name,source:"antigravity-shared",sourcePath,plugin:sourcePath.split("/")[0],
      digest:createHash("sha256").update(body).digest("hex"),contentLoaded:false,routingMetadata:compactRoutingMetadata(body.toString("utf8"),name),sourceStat:{size:stat.size,mtimeMs:stat.mtimeMs}};
  });
}
function validateIndex(value:unknown):ExternalSkillCatalogEntry[]{
  if(!Array.isArray(value))fail("EXTERNAL_SKILL_INDEX_INVALID");
  const ids=new Set<string>(),paths=new Set<string>();
  for(const row of value){
    if(!row||Object.keys(row).some(key=>!["id","name","source","sourcePath","plugin","digest","contentLoaded","routingMetadata","sourceStat"].includes(key))||typeof row.sourcePath!=="string"||/[\\:\x00]/.test(row.sourcePath)||row.sourcePath.split("/").some((x:string)=>!x||x==="."||x==="..")||
      isAbsolute(row.sourcePath)||!row.sourcePath.endsWith("/SKILL.md")||row.id!==canonicalId(row.sourcePath)||
      row.source!=="antigravity-shared"||row.contentLoaded!==false||typeof row.name!=="string"||!row.name||
      row.plugin!==row.sourcePath.split("/")[0]||typeof row.digest!=="string"||!/^[a-f0-9]{64}$/.test(row.digest)||ids.has(row.id)||paths.has(row.sourcePath))fail("EXTERNAL_SKILL_INDEX_INVALID");
    ids.add(row.id);paths.add(row.sourcePath);
    if(row.routingMetadata){const m=row.routingMetadata;
      if(Object.keys(m).some(key=>!["summary","keywords","aliases"].includes(key))||typeof m.summary!=="string"||m.summary.length>1200||!Array.isArray(m.keywords)||m.keywords.length>48||m.keywords.some((x:unknown)=>typeof x!=="string"||x.length>120)||
        !Array.isArray(m.aliases)||m.aliases.length>16||m.aliases.some((x:unknown)=>typeof x!=="string"||x.length>120))fail("EXTERNAL_SKILL_INDEX_INVALID");
    }
    if(row.sourceStat&&(!Number.isSafeInteger(row.sourceStat.size)||row.sourceStat.size<0||!Number.isFinite(row.sourceStat.mtimeMs)))fail("EXTERNAL_SKILL_INDEX_INVALID");
  }
  return structuredClone(value);
}
export function syncAntigravityExternalCatalog(root=antigravitySourceRoot(),indexPath=ANTIGRAVITY_INDEX_PATH){
  const rows=validateIndex(buildAntigravityExternalCatalog(root));writeFileSync(indexPath,JSON.stringify(rows,null,2)+"\n");return rows;
}
/** Runtime reads only the compact index. No source walk, body read, or bulk hashing. */
export function readAntigravityExternalCatalog(indexPath=ANTIGRAVITY_INDEX_PATH):ExternalSkillCatalogEntry[]{
  let value:unknown;try{value=JSON.parse(readFileSync(indexPath,"utf8"))}catch{fail("EXTERNAL_SKILL_INDEX_UNAVAILABLE")}
  return validateIndex(value);
}
export function loadExternalSkillContent(entry:ExternalSkillCatalogEntry,root=antigravitySourceRoot()):string {
  validateIndex([entry]);const path=guardedPath(root,entry.sourcePath);
  let body:Buffer;try{body=readFileSync(path)}catch{fail("EXTERNAL_SKILL_SOURCE_MISSING")}
  if(createHash("sha256").update(body).digest("hex")!==entry.digest)fail("EXTERNAL_SKILL_DIGEST_MISMATCH");
  return body.toString("utf8");
}
export function createExternalSkillManifest(entry:ExternalSkillCatalogEntry,root=antigravitySourceRoot()):SkillManifest {
  return {id:entry.id,name:entry.name,version:entry.digest,description:entry.routingMetadata?.summary??`External Antigravity skill from ${entry.plugin}; requires review before use.`,
    lifecycle:"DISCOVERED",enabled:false,provenance:{source:resolve(root,entry.sourcePath),version:entry.digest,hash:"sha256:"+entry.digest},
    permissions:["external.skill.read"],risk:"HIGH",capabilities:[entry.id],triggers:[entry.name,...(entry.routingMetadata?.aliases??[])],routing:["CD","CE","PI","DA","TT","PH","LA"],
    runtimeBindings:(["CD","CE","PI","DA","TT","PH","LA"] as const).map(target=>({target,runtime:"antigravity:skill-content",capabilities:[entry.id]})),groups:["antigravity",entry.plugin],...(entry.routingMetadata?{routingMetadata:structuredClone(entry.routingMetadata)}:{})};
}
export class AntigravitySkillAdapter implements SkillAdapter {
  private readonly entries:Map<string,ExternalSkillCatalogEntry>;
  private readonly expected=new Map<string,{material:string;bindings:Map<string,string>}>();
  private depth=0;
  private readonly observedPaths=new Map<string,string[]>();
  invalidateProjection(){this.observedPaths.clear()}
  projection<T>(read:()=>T):T {
    this.depth++;
    try{return read()}finally{if(--this.depth===0)this.observedPaths.clear()}
  }
  constructor(entries:ExternalSkillCatalogEntry[],private readonly root=antigravitySourceRoot()){
    this.entries=new Map(validateIndex(entries).map(row=>[row.id,row]));
    for(const entry of this.entries.values()){
      const manifest=createExternalSkillManifest(entry,this.root);
      this.expected.set(entry.id,{material:JSON.stringify(manifest),bindings:new Map(manifest.runtimeBindings!.map(b=>[b.target,JSON.stringify(b)]))});
    }
  }
  availability(manifest:SkillManifest,binding:SkillRuntimeBinding):string[]{
    const entry=this.entries.get(manifest.id);if(!entry)return ["EXTERNAL_SKILL_NOT_FOUND"];
    const expected=this.expected.get(entry.id)!;
    const material=(m:SkillManifest)=>JSON.stringify({...m,lifecycle:"DISCOVERED",enabled:false});
    if(material(manifest)!==expected.material||expected.bindings.get(binding.target)!==JSON.stringify(binding))return ["SKILL_PROVENANCE_INVALID"];
    // Review checks path metadata only. Digest verification happens on the requested load.
    const cached=this.depth?this.observedPaths.get(entry.id):undefined;
    if(cached)return [...cached];
    let reasons:string[]=[];
    try{
      const path=guardedPath(this.root,entry.sourcePath);
      if(entry.sourceStat){const stat=lstatSync(path);if(stat.size!==entry.sourceStat.size||stat.mtimeMs!==entry.sourceStat.mtimeMs)reasons=["EXTERNAL_SKILL_SOURCE_CHANGED"]}
    }catch(error){reasons=[(error as Error).message]}
    if(this.depth)this.observedPaths.set(entry.id,reasons);
    return reasons;
  }
  async load(manifest:SkillManifest,binding:SkillRuntimeBinding):Promise<unknown>{
    this.invalidateProjection();
    const reasons=this.availability(manifest,binding);if(reasons.length)fail(reasons[0]);
    const entry=this.entries.get(manifest.id)!;
    const content=loadExternalSkillContent(entry,this.root);
    // Callable access keeps SkillHub revocation/epoch checks authoritative even for retained handles.
    return Object.freeze({readContent:()=>content});
  }
}
