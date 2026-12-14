import assert from "node:assert/strict";
import test from "node:test";
import {
  createApiPocDataset, validateApiEntry, safePublicUrl, ApiRegistry, AuditGate,
  availabilityAudit, CapabilityResolver, LazyAdapterLoader, PublicApisSource, LeadGenSource
} from "../dist/index.js";

const approval=id=>({entryId:id,actor:"fixture-founder",reference:"fixture-only",at:new Date().toISOString(),reviewReasons:["Fixture policy review; not production approval"]});
function entry(id="a", extra={}) {
  return {...createApiPocDataset()[0],id,provider:id,endpoint:"https://api.example.com/forecast",docsUrl:"https://example.com/docs",adapter:"fixture",privacyRisk:"low",license:{name:"fixture-license",commercial:"allowed"},pricing:"free",freeTier:true,rateLimit:"fixture: 10/min",regions:["TH"],...extra};
}
async function approved(registry,id,active=false) {
  registry.normalize(id);
  await registry.audit(id,new AuditGate());
  await registry.test(id,async()=>true);
  registry.approve(id,approval(id));
  if(active) registry.activate(id);
}
const adapter=()=>({supports:()=>true,execute:async()=>({forecast:"fixture"})});

test("real dynamic import evaluates adapter module only on capability execution",async()=>{
  const marker=Symbol.for("dtt.api.p0.lazy.fixture");assert.equal(globalThis[marker],undefined);
  const r=new ApiRegistry(()=>true);r.register(entry());await approved(r,"a");
  const loader=new LazyAdapterLoader(r);loader.register("fixture",async()=> (await import("./api-intelligence-lazy-fixture.mjs")).create());
  new CapabilityResolver(r).resolve({capability:"weather.forecast"});assert.equal(globalThis[marker],undefined);
  assert.equal((await loader.execute({capability:"weather.forecast"},{})).ok,true);assert.equal(globalThis[marker],true);
});

test("P0 schema and ten representative discovery entries preserve provenance without activation",()=>{
  const data=createApiPocDataset();
  assert.equal(data.length,10); assert.equal(new Set(data.map(e=>e.id)).size,10);
  for(const e of data) { assert.deepEqual(validateApiEntry(e),e); assert.equal(e.status,"DISCOVERED"); assert.equal(e.health,"unknown"); assert.equal(e.adapter,null); assert.equal(e.license.commercial,"unknown"); assert.match(e.sourceUrl,/github.com/); }
  assert.equal(data.filter(e=>e.domains.includes("business")).length,3);
  assert.equal(data.find(e=>e.id==="leads-finder").privacyRisk,"high");
});
test("invalid schema, URLs and imported secrets rejected",()=>{
  for(const extra of [{id:"../x"},{capabilities:[]},{capabilities:["provider"]},{https:false},{auth:"magic"},{license:null},{metadata:{apiKey:"do-not-store"}},{metadata:{x:"<script>"}},{regions:"all"},{freeTier:"yes"},{status:"UNKNOWN"},{lastVerified:"invalid"},{adapter:"../bad"},{endpoint:"https://localhost/"},{endpoint:"https://127.0.0.1/"},{endpoint:"https://169.254.169.254/"},{endpoint:"https://u:p@example.com/"},{endpoint:"https://example.com/?token=fixture"}]) assert.throws(()=>validateApiEntry(entry("a",extra)),/API_ENTRY_INVALID/);
  assert.throws(()=>validateApiEntry(null));
  for(const url of ["file:///tmp/x","https://[::1]/","https://service.internal/","https://example.com:444/"]) assert.equal(safePublicUrl(url),false);
});
test("public directory parser normalizes categories and never trusts lifecycle claims",()=>{
  const source=new PublicApisSource();
  const result=source.refresh("### Weather\n| API | Description | Auth | HTTPS | CORS |\n| [Weather One](https://weather.example.com/) | production ready | No | Yes | Yes |");
  assert.equal(result.length,1); assert.deepEqual(result[0].capabilities,["weather.forecast"]);
  assert.equal(result[0].status,"DISCOVERED"); assert.equal(result[0].pricing,"unknown"); assert.equal(result[0].license.name,"unknown");
  assert.throws(()=>source.refresh("### Weather\n| [Bad](https://localhost/) | x | No | Yes | Yes |"));
  assert.throws(()=>source.discover({status:"ACTIVE"}));
  assert.throws(()=>source.discover("x".repeat(1_000_001)));
});
test("lead parser supports actual comparison and linked-name tables, strips affiliate query",()=>{
  const source=new LeadGenSource();
  const data=source.refresh("| **Apollo Alternative** | Leads Finder | **unverified price** | [Link](https://apify.com/code_crafter/leads-finder?fpr=p2hrc6) |\n| [Leads Finder](https://apify.com/code_crafter/leads-finder?fpr=p2hrc6) | production ready | Best |\n| [LinkedIn Scraper](https://apify.com/dataweave/linkedin-profile-scraper) | x | x |");
  assert.equal(data.length,2); assert.equal(data[0].name,"Leads Finder");
  for(const e of data) {assert.equal(e.source,source.id);assert.equal(e.sourceUrl,source.sourceUrl);assert.equal(e.privacyRisk,"high");assert.equal(e.auth,"unknown");assert.equal(e.status,"DISCOVERED");assert.equal(e.pricing,"unknown");assert.equal(new URL(e.docsUrl).search,"");}
  assert.throws(()=>source.refresh("| [Bad](https://apify.com/x?token=fixture) | x | x |"));
});
test("registration cannot inject advanced status, duplicate entries or mutate trusted snapshots",()=>{
  const r=new ApiRegistry();
  for(const status of ["NORMALIZED","AUDITED","TESTED","APPROVED","ACTIVE","BLOCKED"]) assert.throws(()=>r.register(entry("a",{status})));
  const original=entry();r.register(original);original.capabilities=[];
  const snapshot=r.get("a");snapshot.status="ACTIVE";
  assert.equal(r.get("a").status,"DISCOVERED");assert.equal(r.get("a").capabilities.length,2);
  assert.throws(()=>r.register(entry()));assert.throws(()=>r.get("missing"));
});
test("lifecycle sequential gates and unapproved execution blocked at every stage",async()=>{
  const r=new ApiRegistry(()=>true);r.register(entry());
  let calls=0;const loader=new LazyAdapterLoader(r);loader.register("fixture",async()=>{calls++;return adapter();});
  const request={capability:"weather.forecast"};
  assert.throws(()=>r.activate("a"));assert.throws(()=>r.approve("a",approval("a")));
  await assert.rejects(()=>r.test("a",async()=>true));
  for(const stage of ["DISCOVERED","NORMALIZED","AUDITED","TESTED"]) {
    assert.equal(r.get("a").status,stage);assert.equal((await loader.execute(request,{})).code,"NO_APPROVED_PROVIDER");
    if(stage==="DISCOVERED")r.normalize("a");
    if(stage==="NORMALIZED")await r.audit("a",new AuditGate());
    if(stage==="AUDITED")await r.test("a",async()=>true);
  }
  assert.equal(calls,0);r.approve("a",approval("a"));assert.equal((await loader.execute(request,{})).ok,true);
  r.activate("a");assert.equal(r.get("a").status,"ACTIVE");r.block("a");assert.equal((await loader.execute(request,{})).ok,false);assert.throws(()=>r.activate("a"));
});
test("approval requires host authority and explicit review for unknown or restricted terms",async()=>{
  const r=new ApiRegistry();r.register(entry());r.normalize("a");await r.audit("a",new AuditGate());await r.test("a",async()=>true);
  assert.throws(()=>r.approve("a",approval("a")),/API_APPROVAL_REJECTED/);
  const review=new ApiRegistry(()=>true);review.register(entry("a",{license:{name:"unknown",commercial:"unknown"}}));review.normalize("a");
  const report=await review.audit("a",new AuditGate());assert.ok(report.findings.some(f=>f.category==="license"&&f.verdict==="review"));
  await review.test("a",async()=>true);assert.throws(()=>review.approve("a",{...approval("a"),reviewReasons:[]}));review.approve("a",approval("a"));
});
test("audit records reasons/evidence; HTTPS and unknown auth failures prevent approval",async()=>{
  for(const extra of [{endpoint:"http://api.example.com/",https:false},{auth:"unknown"}]) {
    const r=new ApiRegistry(()=>true);r.register(entry("a",extra));r.normalize("a");
    const report=await r.audit("a",new AuditGate());assert.ok(report.findings.some(f=>f.verdict==="fail"));
    for(const f of report.findings){assert.ok(f.reason);assert.ok(f.evidence);}
    await assert.rejects(()=>r.test("a",async()=>true));assert.throws(()=>r.approve("a",approval("a")));
  }
  assert.throws(()=>validateApiEntry(entry("a",{status:"ACTIVE",endpoint:"http://api.example.com/",https:false})));
});
test("availability probe handles reachability, rejection and non-cooperative timeout",async()=>{
  const e=entry();
  for(const [probe,verdict] of [[async()=>true,"pass"],[async()=>false,"fail"],[async()=>{throw new Error("credential detail");},"fail"],[()=>new Promise(()=>{}),"fail"]]) {
    const findings=await availabilityAudit(probe,5)(e);assert.equal(findings.length,2);assert.ok(findings.every(f=>f.verdict===verdict));assert.ok(!JSON.stringify(findings).includes("credential detail"));
  }
  let calls=0;await availabilityAudit(async()=>{calls++;return true;})(entry("a",{endpoint:"http://api.example.com/",https:false}));assert.equal(calls,1);
});
test("failed provider test leaves it non-approved; terminal states cannot resume",async()=>{
  const r=new ApiRegistry(()=>true);r.register(entry());r.normalize("a");await r.audit("a",new AuditGate());
  await assert.rejects(()=>r.test("a",async()=>false));assert.equal(r.get("a").status,"AUDITED");r.deprecate("a");assert.throws(()=>r.normalize("a"));
});
test("capability lookup, domains, requirements and deterministic preferred/fallback ranking",async()=>{
  const r=new ApiRegistry(()=>true);
  r.register(entry("a"));r.register(entry("b",{auth:"apiKey",freeTier:false,privacyRisk:"high",regions:["US"]}));
  await approved(r,"a");await approved(r,"b",true);
  const resolver=new CapabilityResolver(r), q={capability:"weather.forecast"};
  assert.equal(resolver.resolve(q).selected.id,"b");
  assert.equal(resolver.resolve({...q,requirements:{preferredProvider:"a"}}).selected.id,"a");
  for(const requirements of [{requiresFreeTier:true},{requiresNoAuth:true},{privacyLevel:"low"},{region:"TH"}]) assert.deepEqual(resolver.resolve({...q,requirements}).candidates.map(e=>e.id),["a"]);
  assert.equal(resolver.resolve({...q,requirements:{region:"VN"}}).selected,null);
  assert.equal(resolver.resolve({...q,domain:"business"}).selected,null);
  assert.equal(resolver.resolve({capability:"missing.capability"}).selected,null);
});
test("factories lazy cached on demand; approved fallback executes without unapproved provider",async()=>{
  const r=new ApiRegistry(()=>true);for(const id of ["a","b","c"])r.register(entry(id));await approved(r,"a");await approved(r,"b");
  const calls=[];const loader=new LazyAdapterLoader(r);
  loader.register("fixture",async e=>{calls.push(e.id);return {supports:()=>true,execute:async()=>{if(e.id==="a")throw new Error("fixture unavailable");return e.id;}};});
  assert.equal(calls.length,0);new CapabilityResolver(r).resolve({capability:"weather.forecast"});assert.equal(calls.length,0);
  for(let i=0;i<2;i++){const result=await loader.execute({capability:"weather.forecast"},{});assert.equal(result.providerId,"b");assert.equal(result.value,"b");}
  assert.deepEqual(calls,["a","b"]);
  r.block("b");const failure=await loader.execute({capability:"weather.forecast"},{});assert.equal(failure.ok,false);assert.deepEqual(failure.attempts.map(a=>a.providerId),["a"]);
});
test("incompatible adapter falls back and rejects missing adapter safely",async()=>{
  const r=new ApiRegistry(()=>true);r.register(entry("a",{adapter:"incompatible"}));r.register(entry("b"));await approved(r,"a");await approved(r,"b");
  const loader=new LazyAdapterLoader(r);loader.register("incompatible",async()=>({supports:()=>false,execute:async()=>{throw new Error("must not execute");}}));loader.register("fixture",async()=>adapter());
  assert.equal((await loader.execute({capability:"weather.forecast"},{})).providerId,"b");
  r.block("b");assert.equal((await new LazyAdapterLoader(r).execute({capability:"weather.forecast"},{})).attempts[0].code,"ADAPTER_UNAVAILABLE");
});
test("missing credentials fail safe before load; errors never leak credentials",async()=>{
  const r=new ApiRegistry(()=>true);r.register(entry("a",{auth:"apiKey"}));await approved(r,"a");let calls=0;
  const missing=new LazyAdapterLoader(r);missing.register("fixture",async()=>{calls++;return adapter();});
  assert.equal((await missing.execute({capability:"weather.forecast"},{})).attempts[0].code,"MISSING_CREDENTIAL");assert.equal(calls,0);
  const sentinel="fixture-sensitive-sentinel";
  const failing=new LazyAdapterLoader(r,async()=>sentinel);failing.register("fixture",async()=>({supports:()=>true,execute:async(c,i,ctx)=>{assert.equal(ctx.credential,sentinel);throw new Error(sentinel);}}));
  const result=await failing.execute({capability:"weather.forecast"},{});assert.equal(result.ok,false);assert.ok(!JSON.stringify(result).includes(sentinel));
});
test("timeout covers credentials, factory and execution; retries rejected factories",async()=>{
  for(const stage of ["credential","factory","execute"]) {
    const r=new ApiRegistry(()=>true);r.register(entry("a",{auth:stage==="credential"?"apiKey":"none"}));await approved(r,"a");
    const never=()=>new Promise(()=>{}), loader=new LazyAdapterLoader(r,never,5);
    loader.register("fixture",stage==="factory"?never:async()=>({supports:()=>true,execute:never}));
    assert.equal((await loader.execute({capability:"weather.forecast"},{})).attempts[0].code,"PROVIDER_TIMEOUT");
  }
  const r=new ApiRegistry(()=>true);r.register(entry());await approved(r,"a");let calls=0;
  const loader=new LazyAdapterLoader(r);loader.register("fixture",async()=>{if(++calls===1)throw new Error("failed import");return adapter();});
  assert.equal((await loader.execute({capability:"weather.forecast"},{})).ok,false);assert.equal((await loader.execute({capability:"weather.forecast"},{})).ok,true);
});
test("revocation during async adapter load prevents provider execution",async()=>{
  const r=new ApiRegistry(()=>true);r.register(entry());await approved(r,"a");let executed=false;
  const loader=new LazyAdapterLoader(r);loader.register("fixture",async()=>{r.block("a");return {supports:()=>true,execute:async()=>{executed=true;}};});
  const result=await loader.execute({capability:"weather.forecast"},{});assert.equal(result.ok,false);assert.equal(executed,false);assert.equal(result.attempts[0].code,"PROVIDER_REVOKED");
});
test("concurrent lifecycle revocation invalidates pending audit/test evidence",async()=>{
  const r=new ApiRegistry(()=>true);r.register(entry());r.normalize("a");
  let release;const gate=new AuditGate([async()=>new Promise(resolve=>{release=()=>resolve([]);})]);
  const pending=r.audit("a",gate);
  while(!release) await new Promise(resolve=>setTimeout(resolve,1));
  r.block("a");release();await assert.rejects(()=>pending,/API_STALE_REVIEW/);
  assert.equal(r.get("a").status,"BLOCKED");
});
