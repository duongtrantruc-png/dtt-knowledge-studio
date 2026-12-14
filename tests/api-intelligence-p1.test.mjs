import assert from 'node:assert/strict';
import test from 'node:test';
import { ApiRegistry, AuditGate, LazyAdapterLoader, CapabilityExecutor, ProviderHealthStore, ProviderExecutionError, AdapterAccessError, createApiPocDataset, validateCapabilityInput, validateCapabilityData } from '../dist/index.js';

const input={latitude:13.75,longitude:100.5};
const request=(extra={})=>({capability:'weather.current',input,...extra});
const raw={lat:13.75,lon:100.5,temp:28,ts:'2026-10-03T00:00:00Z'};
const normalized={latitude:13.75,longitude:100.5,temperatureC:28,observedAt:'2026-10-03T00:00:00Z'};
const normalize=r=>({latitude:r.lat,longitude:r.lon,temperatureC:r.temp,observedAt:r.ts});
const fixtureEntry=(id,extra={})=>({...createApiPocDataset()[0],id,provider:id,adapter:'fixture',endpoint:'https://api.example.com/weather',docsUrl:'https://example.com/docs',privacyRisk:'low',regions:['TH'],freeTier:true,...extra});
async function approve(registry,id,active=true) {
  registry.normalize(id);await registry.audit(id,new AuditGate());
  await registry.test(id,async()=>true); // Explicit isolated fixture verification, never production approval.
  registry.approve(id,{entryId:id,actor:'fixture-founder',reference:'p1-fixture',at:new Date().toISOString(),reviewReasons:['Fixture-only policy review; live commercial/privacy terms unverified']});
  if(active)registry.activate(id);
}
async function setup(definitions=[['a',{}],['b',{}]],options={}) {
  const registry=new ApiRegistry(()=>true),calls=[],loads=[];
  const loader=new LazyAdapterLoader(registry,options.credentials);
  const configs=new Map(definitions.map(([id,c])=>[id,c]));
  for(const [id,config] of definitions) {
    registry.register(fixtureEntry(id,config.entry));
    if(config.state!=='DISCOVERED')await approve(registry,id,config.active!==false);
    if(config.state==='BLOCKED')registry.block(id);
  }
  loader.register('fixture',async entry=>{
    loads.push(entry.id);const config=configs.get(entry.id);
    if(config.factory)return config.factory(entry);
    return {
      version:'fixture-v1',normalizerVersion:'v1',
      supports:config.supports ?? (capability=>entry.capabilities.includes(capability)),
      execute:async(capability,value,context)=>{calls.push({id:entry.id,capability});return config.execute?config.execute(capability,value,context):structuredClone(raw);},
      normalize:config.normalize ?? normalize
    };
  });
  const health=options.health ?? new ProviderHealthStore();
  const executor=new CapabilityExecutor(registry,loader,health,options.ceiling ?? 3);
  return {registry,loader,executor,health,calls,loads};
}
const failure=kind=>async()=>{throw new ProviderExecutionError(kind);};
const never=()=>new Promise(()=>{});

test('P1 valid ACTIVE capability executes and normalizes raw provider fields',async()=>{
  const s=await setup([['a',{}]]),result=await s.executor.execute(request());
  assert.equal(result.ok,true);assert.equal(result.capability,'weather.current');assert.deepEqual(result.data,normalized);assert.equal(result.data.temp,undefined);assert.equal(s.calls.length,1);
});
test('P1 APPROVED provider executes under locked P0 rules',async()=>{
  const s=await setup([['a',{active:false}]]);assert.equal(s.registry.get('a').status,'APPROVED');assert.equal((await s.executor.execute(request())).ok,true);
});
test('P1 unsupported capability returns typed input error before load',async()=>{
  const s=await setup(),result=await s.executor.execute({capability:'provider.magic',input:{}});
  assert.equal(result.ok,false);assert.equal(result.error.class,'INPUT_ERROR');assert.equal(result.error.code,'UNSUPPORTED_CAPABILITY');assert.equal(s.loads.length,0);
});
test('P1 malformed, oversized and provider-specific input fails before external call',async()=>{
  const s=await setup();
  for(const value of [null,[],{}, {latitude:91,longitude:0},{latitude:NaN,longitude:0},{...input,apiKey:'fixture-sentinel'},{...input,url:'https://provider.example.com'},{latitude:'13',longitude:0}]) {
    const result=await s.executor.execute(request({input:value}));assert.equal(result.error.class,'INPUT_ERROR');
  }
  const result=await s.executor.execute({capability:'geo.geocode',input:{query:'x'.repeat(201)}});assert.equal(result.error.class,'INPUT_ERROR');
  assert.equal(s.calls.length,0);assert.equal(s.loads.length,0);
});
test('P1 validates request requirements, correlation and bounded execution policy',async()=>{
  const s=await setup();
  for(const extra of [{provider:'a'},{requestId:'<secret>'},{requirements:{requiresHttps:'yes'}},{requirements:{privacyLevel:'anything'}},{requirements:{token:'fixture'}},{executionPolicy:{timeoutMs:0}},{executionPolicy:{timeoutMs:30001}},{executionPolicy:{totalTimeoutMs:120001}},{executionPolicy:{maxAttempts:4}},{executionPolicy:{fallback:'yes'}},{executionPolicy:{fallbackOn:['FAKE']}},{executionPolicy:{unsafe:true}}]) assert.equal((await s.executor.execute(request(extra))).error.class,'INPUT_ERROR');
  assert.equal((await s.executor.execute(null)).error.class,'INPUT_ERROR');assert.equal(s.loads.length,0);
});
for(const state of ['DISCOVERED','BLOCKED']) test(`P1 ${state} provider never executes or loads`,async()=>{
  const s=await setup([['a',{state}]]),result=await s.executor.execute(request());
  assert.equal(result.error.class,'POLICY_BLOCK');assert.equal(s.loads.length,0);assert.equal(s.calls.length,0);
});
test('P1 NORMALIZED, AUDITED and TESTED providers cannot execute',async()=>{
  const registry=new ApiRegistry(()=>true);registry.register(fixtureEntry('a'));
  const loader=new LazyAdapterLoader(registry);let loaded=0;loader.register('fixture',async()=>{loaded++;return {};});
  const executor=new CapabilityExecutor(registry,loader);registry.normalize('a');
  assert.equal((await executor.execute(request())).error.class,'POLICY_BLOCK');await registry.audit('a',new AuditGate());
  assert.equal((await executor.execute(request())).error.class,'POLICY_BLOCK');await registry.test('a',async()=>true);
  assert.equal((await executor.execute(request())).error.class,'POLICY_BLOCK');assert.equal(loaded,0);
});
test('P1 successful result attaches complete safe provenance and correlation',async()=>{
  const s=await setup([['a',{}]]),result=await s.executor.execute(request({requestId:'p1-request-01'}));
  assert.equal(result.provenance.providerId,'a');assert.equal(result.provenance.provider,'a');assert.equal(result.provenance.source,'public-apis');assert.equal(result.provenance.adapterId,'fixture');assert.equal(result.provenance.adapterVersion,'fixture-v1');assert.equal(result.provenance.normalizerVersion,'v1');assert.equal(result.provenance.requestId,'p1-request-01');assert.ok(Number.isFinite(Date.parse(result.provenance.executedAt)));assert.equal(result.provenance.fallbackUsed,false);assert.equal(result.provenance.attemptCount,1);
});
test('P1 trace explains candidate order, attempt and final provider without payloads',async()=>{
  const s=await setup([['a',{execute:failure('NETWORK')}],['b',{}]]),result=await s.executor.execute(request());
  assert.deepEqual(result.execution.trace.filter(e=>e.stage==='CONSIDERED').map(e=>e.providerId),['a','b']);
  assert.deepEqual(result.execution.trace.filter(e=>e.stage==='ATTEMPT').map(e=>e.providerId),['a','b']);
  assert.equal(result.execution.trace.find(e=>e.stage==='FAILURE').failureClass,'NETWORK');assert.equal(result.execution.trace.find(e=>e.stage==='FALLBACK').reason,'NETWORK');assert.equal(result.execution.trace.at(-1).providerId,'b');assert.equal(result.execution.trace.at(-1).stage,'SUCCESS');assert.ok(!JSON.stringify(result.execution.trace).includes('latitude'));
});
test('P1 A failure to B success identifies fallback and correct attempt count',async()=>{
  const s=await setup([['a',{execute:failure('SERVER_ERROR')}],['b',{}]]),result=await s.executor.execute(request());
  assert.equal(result.ok,true);assert.equal(result.provenance.providerId,'b');assert.equal(result.provenance.fallbackUsed,true);assert.equal(result.provenance.attemptCount,2);assert.equal(result.execution.attemptCount,2);
});
for(const kind of ['NETWORK','RATE_LIMIT','SERVER_ERROR','AUTH','INVALID_RESPONSE','NORMALIZATION_ERROR','UNKNOWN']) test(`P1 ${kind} is classified and permits approved compatible fallback`,async()=>{
  const s=await setup([['a',{execute:failure(kind)}],['b',{}]]),result=await s.executor.execute(request());
  assert.equal(result.ok,true);assert.equal(result.provenance.providerId,'b');assert.equal(result.execution.trace.find(e=>e.stage==='FAILURE').failureClass,kind);assert.equal(s.health.get('a').lastFailureClass,kind);
});
test('P1 timeout aborts execution, updates health and triggers eligible fallback',async()=>{
  let signal;const s=await setup([['a',{execute:async(c,i,ctx)=>{signal=ctx.signal;return never();}}],['b',{}]]);
  const result=await s.executor.execute(request({executionPolicy:{timeoutMs:10}}));assert.equal(result.ok,true);assert.equal(result.provenance.providerId,'b');assert.equal(signal.aborted,true);assert.equal(s.health.get('a').lastFailureClass,'TIMEOUT');assert.equal(s.executor.metrics().timeoutCount,1);
});
test('P1 timeout is bounded for credential resolution and adapter import',async()=>{
  for(const stage of ['credential','import']) {
    const s=await setup([['a',{entry:{auth:stage==='credential'?'apiKey':'none'},factory:never}]],{credentials:never});
    const result=await s.executor.execute(request({executionPolicy:{timeoutMs:5}}));assert.equal(result.ok,false);assert.equal(result.error.class,'TIMEOUT');assert.equal(result.execution.attemptCount,1);
  }
});
test('P1 timeout also bounds asynchronous normalization',async()=>{
  const s=await setup([['a',{normalize:never}],['b',{}]]);const result=await s.executor.execute(request({executionPolicy:{timeoutMs:10}}));assert.equal(result.ok,true);assert.equal(result.provenance.providerId,'b');assert.equal(result.execution.trace.find(e=>e.stage==='FAILURE').failureClass,'TIMEOUT');
});
test('P1 aggregate timeout caps complete fallback chain',async()=>{
  const s=await setup([['a',{execute:never}],['b',{execute:never}],['c',{}]]);
  const result=await s.executor.execute(request({executionPolicy:{timeoutMs:30,totalTimeoutMs:5}}));assert.equal(result.ok,false);assert.equal(result.error.class,'TIMEOUT');assert.equal(result.execution.attemptCount,1);assert.deepEqual(s.calls.map(c=>c.id),['a']);
});
test('P1 missing credential returns AUTH without load and may fall back',async()=>{
  const s=await setup([['a',{entry:{auth:'apiKey'}}],['b',{}]]);const result=await s.executor.execute(request());assert.equal(result.ok,true);assert.equal(result.provenance.providerId,'b');assert.deepEqual(s.loads,['b']);assert.equal(result.execution.trace.find(e=>e.stage==='FAILURE').reason,'MISSING_CREDENTIAL');assert.equal(result.execution.trace.find(e=>e.stage==='FAILURE').failureClass,'AUTH');
});
test('P1 missing credential with no alternate fails safely',async()=>{
  const s=await setup([['a',{entry:{auth:'apiKey'}}]]),result=await s.executor.execute(request());assert.equal(result.error.class,'AUTH');assert.equal(result.error.code,'MISSING_CREDENTIAL');assert.equal(s.loads.length,0);
});
test('P1 credential and exception details never appear in result, trace or state',async()=>{
  const secret='fixture-p1-sensitive-sentinel';
  const s=await setup([['a',{entry:{auth:'apiKey'},execute:async(c,i,ctx)=>{assert.equal(ctx.credential,secret);throw new Error(secret);}}],['b',{}]],{credentials:async()=>secret});
  const result=await s.executor.execute(request());assert.equal(result.ok,true);assert.ok(!JSON.stringify({result,health:s.health.list(),metrics:s.executor.metrics()}).includes(secret));
});
test('P1 accidental credential reflection by normalizer fails closed',async()=>{
  const secret='fixture-credential-sentinel';const s=await setup([['a',{entry:{auth:'apiKey',capabilities:['geo.geocode'],domains:['geo']},normalize:()=>({locations:[{...input,label:secret}]})}]],{credentials:async()=>secret});
  const result=await s.executor.execute({capability:'geo.geocode',input:{query:'Bangkok'}});assert.equal(result.ok,false);assert.equal(result.error.class,'NORMALIZATION_ERROR');assert.ok(!JSON.stringify(result).includes(secret));
});
for(const kind of ['INPUT_ERROR','POLICY_BLOCK']) test(`P1 ${kind} never causes unsafe or pointless fallback`,async()=>{
  const s=await setup([['a',{execute:failure(kind)}],['b',{}]]),result=await s.executor.execute(request());assert.equal(result.ok,false);assert.equal(result.error.class,kind);assert.deepEqual(s.calls.map(c=>c.id),['a']);assert.equal(s.health.get('a').consecutiveFailures,0);
});
test('P1 fallback never uses unapproved or BLOCKED providers',async()=>{
  const s=await setup([['a',{execute:failure('NETWORK')}],['b',{state:'DISCOVERED'}],['c',{state:'BLOCKED'}]]),result=await s.executor.execute(request());assert.equal(result.ok,false);assert.deepEqual(s.loads,['a']);assert.equal(result.execution.attemptCount,1);assert.equal(result.execution.trace.filter(e=>e.reason==='GOVERNANCE_OR_REQUIREMENTS').length,2);
});
test('P1 fallback continues enforcing free-tier, no-auth, region and privacy requirements',async()=>{
  const s=await setup([['a',{execute:failure('NETWORK')}],['b',{entry:{freeTier:false,privacyRisk:'high',regions:['US'],auth:'apiKey'}}],['c',{}]]);
  for(const requirements of [{requiresFreeTier:true},{requiresNoAuth:true},{region:'TH'},{privacyLevel:'low'},{requiresHttps:true,requiresNoAuth:true}]) {const result=await s.executor.execute(request({requirements,executionPolicy:{allowCooldownProbe:true}}));assert.equal(result.ok,true);assert.equal(result.provenance.providerId,'c');}
  assert.ok(!s.loads.includes('b'));
});
test('P1 success restores HEALTHY with last success and latency',async()=>{
  const s=await setup([['a',{}]]);assert.equal(s.health.get('a').state,'UNKNOWN');await s.executor.execute(request());const health=s.health.get('a');assert.equal(health.state,'HEALTHY');assert.equal(health.consecutiveFailures,0);assert.ok(health.lastSuccess!==null);assert.ok(health.latencyMs>=0);
});
test('P1 eligible failure records DEGRADED, failure time and consecutive failures',async()=>{
  const s=await setup([['a',{execute:failure('NETWORK')}]]);await s.executor.execute(request());await s.executor.execute(request());const health=s.health.get('a');assert.equal(health.state,'DEGRADED');assert.equal(health.consecutiveFailures,2);assert.equal(health.lastFailureClass,'NETWORK');assert.ok(health.lastFailure!==null);assert.equal(s.registry.get('a').status,'ACTIVE');
});
test('P1 circuit threshold enters COOLDOWN and skips provider for alternate',async()=>{
  const health=new ProviderHealthStore({threshold:2,cooldownMs:100,now:()=>0});const s=await setup([['a',{execute:failure('NETWORK')}],['b',{}]],{health});
  await s.executor.execute(request());await s.executor.execute(request());assert.equal(health.get('a').state,'COOLDOWN');assert.equal(health.get('a').cooldownUntil,100);
  const calls=s.calls.length,result=await s.executor.execute(request());assert.equal(result.provenance.providerId,'b');assert.equal(result.provenance.fallbackUsed,true);assert.equal(result.provenance.attemptCount,1);assert.equal(result.execution.trace.find(e=>e.providerId==='a'&&e.stage==='SKIPPED').reason,'COOLDOWN');assert.equal(s.calls.length,calls+1);assert.equal(s.registry.get('a').status,'ACTIVE');
});
test('P1 cooldown expiry permits on-demand probe and success restores HEALTHY',async()=>{
  let now=0,failed=true;const health=new ProviderHealthStore({threshold:1,cooldownMs:100,now:()=>now});const s=await setup([['a',{execute:async()=>{if(failed)throw new ProviderExecutionError('NETWORK');return raw;}}]],{health});
  await s.executor.execute(request());assert.equal(health.get('a').state,'COOLDOWN');now=100;assert.equal(health.get('a').state,'UNHEALTHY');failed=false;
  assert.equal((await s.executor.execute(request())).ok,true);assert.equal(health.get('a').state,'HEALTHY');assert.equal(health.get('a').consecutiveFailures,0);assert.equal(health.get('a').cooldownUntil,null);
});
test('P1 failed expired probe reenters cooldown without background probing',async()=>{
  let now=0;const health=new ProviderHealthStore({threshold:1,cooldownMs:100,now:()=>now});const s=await setup([['a',{execute:failure('SERVER_ERROR')}]],{health});await s.executor.execute(request());now=100;
  assert.equal((await s.executor.execute(request())).error.class,'SERVER_ERROR');assert.equal(health.get('a').state,'COOLDOWN');assert.equal(health.get('a').cooldownUntil,200);assert.equal(health.get('a').consecutiveFailures,2);
});
test('P1 active cooldown requires explicit probe override',async()=>{
  const health=new ProviderHealthStore({threshold:1,cooldownMs:100,now:()=>0});const s=await setup([['a',{execute:failure('NETWORK')}]],{health});await s.executor.execute(request());
  const skipped=await s.executor.execute(request());assert.equal(skipped.execution.attemptCount,0);
  const probed=await s.executor.execute(request({executionPolicy:{allowCooldownProbe:true}}));assert.equal(probed.execution.attemptCount,1);
});
test('P1 expired circuit admits only one concurrent probe',async()=>{
  let now=0,release;const health=new ProviderHealthStore({threshold:1,cooldownMs:100,now:()=>now});health.failure('a','NETWORK',0);now=100;
  const s=await setup([['a',{execute:()=>new Promise(r=>{release=()=>r(raw);})}],['b',{}]],{health});
  const pending=s.executor.execute(request());while(!release)await new Promise(r=>setTimeout(r,1));
  const second=await s.executor.execute(request());assert.equal(second.provenance.providerId,'b');assert.ok(second.execution.trace.some(e=>e.reason==='PROBE_IN_FLIGHT'));
  release();assert.equal((await pending).provenance.providerId,'a');assert.equal(health.get('a').state,'HEALTHY');
});
test('P1 max attempts and no fallback policy bound retries',async()=>{
  const s=await setup([['a',{execute:failure('NETWORK')}],['b',{execute:failure('NETWORK')}],['c',{}]]);
  const max=await s.executor.execute(request({executionPolicy:{maxAttempts:2}}));assert.equal(max.ok,false);assert.equal(max.execution.attemptCount,2);assert.ok(!s.loads.includes('c'));
  const single=await s.executor.execute(request({executionPolicy:{fallback:false}}));assert.equal(single.execution.attemptCount,1);
});
test('P1 configurable hard ceiling is enforced and each candidate attempted once',async()=>{
  const s=await setup([['a',{execute:failure('UNKNOWN')}],['b',{execute:failure('UNKNOWN')}],['c',{execute:failure('UNKNOWN')}]],{ceiling:2});
  assert.equal((await s.executor.execute(request({executionPolicy:{maxAttempts:3}}))).error.class,'INPUT_ERROR');
  const result=await s.executor.execute(request());assert.equal(result.execution.attemptCount,2);assert.deepEqual(s.calls.map(c=>c.id),['a','b']);
});
test('P1 caller fallback failure-class allowlist is respected',async()=>{
  const s=await setup([['a',{execute:failure('INVALID_RESPONSE')}],['b',{}]]),result=await s.executor.execute(request({executionPolicy:{fallbackOn:['TIMEOUT']}}));assert.equal(result.ok,false);assert.equal(result.execution.attemptCount,1);assert.equal(result.error.class,'INVALID_RESPONSE');
});
test('P1 lazy adapter load stays lazy and cache is shared with P0',async()=>{
  const s=await setup([['a',{}]]);assert.equal(s.loads.length,0);assert.equal(s.calls.length,0);
  await s.executor.execute(request());await s.executor.execute(request());await s.loader.execute({capability:'weather.current'},input);assert.deepEqual(s.loads,['a']);assert.equal(s.calls.length,3);
});
test('P1 rejected request does not load adapters or initialize health',async()=>{
  const s=await setup();await s.executor.execute(request({input:{}}));assert.deepEqual(s.loads,[]);assert.deepEqual(s.health.list(),[]);
});
test('P1 malformed normalized response and normalizer exception are classified',async()=>{
  for(const [normalizer,kind] of [[()=>({...normalized,secretRaw:'fixture'}),'INVALID_RESPONSE'],[()=>{throw new Error('sensitive-raw-error');},'NORMALIZATION_ERROR']]) {
    const s=await setup([['a',{normalize:normalizer}],['b',{}]]);const result=await s.executor.execute(request());assert.equal(result.ok,true);assert.equal(result.execution.trace.find(e=>e.stage==='FAILURE').failureClass,kind);assert.ok(!JSON.stringify(result).includes('sensitive-raw-error'));
  }
});
test('P1 legacy adapter without normalizer fails safely rather than leaking raw result',async()=>{
  const s=await setup([['a',{factory:async()=>({supports:()=>true,execute:async()=>raw})}]]);const result=await s.executor.execute(request());assert.equal(result.error.class,'NORMALIZATION_ERROR');assert.ok(!Object.hasOwn(result,'data'));
});
test('P1 different provider raw shapes normalize to the same capability contract',async()=>{
  const s=await setup([['a',{}],['b',{execute:async()=>({location:[100.5,13.75],degrees:28,time:'2026-10-03T00:00:00Z'}),normalize:r=>({latitude:r.location[1],longitude:r.location[0],temperatureC:r.degrees,observedAt:r.time})}]]);
  const a=await s.executor.execute(request({requirements:{preferredProvider:'a'}})),b=await s.executor.execute(request({requirements:{preferredProvider:'b'}}));assert.deepEqual(a.data,b.data);assert.notEqual(a.provenance.providerId,b.provenance.providerId);
});
test('P1 revocation during load stops execution and does not fallback through policy',async()=>{
  const s=await setup([['a',{factory:async()=>{s.registry.block('a');return {supports:()=>true,execute:async()=>{throw new Error('must not execute');},normalize};}}],['b',{}]]);
  const result=await s.executor.execute(request());assert.equal(result.error.class,'POLICY_BLOCK');assert.deepEqual(s.calls,[]);assert.deepEqual(s.loads,['a']);
});
test('P1 revocation in supports cannot reach provider execution',async()=>{
  let externalCalls=0;const s=await setup([['a',{supports:()=>{s.registry.block('a');return true;},execute:async()=>{externalCalls++;return raw;}}],['b',{}]]);
  const result=await s.executor.execute(request());assert.equal(result.error.class,'POLICY_BLOCK');assert.equal(externalCalls,0);assert.equal(result.execution.attemptCount,1);
});
test('P1 revoked fallback candidate is skipped before load',async()=>{
  const s=await setup([['a',{execute:async()=>{s.registry.block('b');throw new ProviderExecutionError('NETWORK');}}],['b',{}]]),result=await s.executor.execute(request());assert.equal(result.ok,false);assert.deepEqual(s.loads,['a']);assert.equal(result.execution.attemptCount,1);
});
test('P1 revocation during normalization discards response and blocks fallback',async()=>{
  const s=await setup([['a',{normalize:r=>{s.registry.block('a');return normalize(r);}}],['b',{}]]),result=await s.executor.execute(request());assert.equal(result.error.class,'POLICY_BLOCK');assert.equal(result.ok,false);assert.equal(result.execution.attemptCount,1);
});
test('P1 metrics are accurate, lightweight and defensively copied',async()=>{
  const s=await setup([['a',{execute:failure('NETWORK')}],['b',{}]]);await s.executor.execute(request());await s.executor.execute(request({input:{}}));
  assert.deepEqual(s.executor.metrics(),{executionCount:2,successCount:1,failureCount:1,fallbackCount:1,timeoutCount:0,providerAttempts:2,providerFailures:1});
  const metrics=s.executor.metrics();metrics.executionCount=0;assert.equal(s.executor.metrics().executionCount,2);const health=s.health.get('a');health.consecutiveFailures=999;assert.equal(s.health.get('a').consecutiveFailures,1);
});
test('P1 never combines resolver and loader from different central registries',()=>{
  assert.throws(()=>new CapabilityExecutor(new ApiRegistry(),new LazyAdapterLoader(new ApiRegistry())),/API_REGISTRY_BINDING_MISMATCH/);
  assert.throws(()=>new ProviderHealthStore({threshold:0}));assert.throws(()=>new ProviderHealthStore({cooldownMs:0}));
});

const examples=[
  ['open-meteo','weather.forecast',{...input,days:1},{...input,days:[{date:'2026-10-03',minC:23,maxC:30}]}],
  ['nominatim','geo.geocode',{query:'Bangkok'},{locations:[{...input,label:'Bangkok'}]}],
  ['nominatim','geo.reverse_geocode',input,{...input,label:'Bangkok'}],
  ['opencorporates','business.company_lookup',{query:'DTT'},{companies:[{name:'DTT',countryCode:'TH',domain:'example.com'}]}],
  ['leads-finder','business.lead_enrichment',{companyDomain:'example.com'},{companyName:'DTT',companyDomain:'example.com',employeeCount:10}],
  ['rest-countries','utility.country_data',{countryCode:'TH'},{countryCode:'TH',name:'Thailand',capital:'Bangkok'}],
  ['ipify','utility.ip_lookup',{ip:'8.8.8.8'},{ip:'8.8.8.8',countryCode:'US'}],
  ['world-bank','utility.public_data',{query:'population'},{records:[{id:'TH',label:'Population',value:70000000}]}]
];
for(const [id,capability,value,data] of examples) test(`P1 existing P0 ${id} executes normalized ${capability} through fixture`,async()=>{
  const original=createApiPocDataset().find(e=>e.id===id);assert.ok(original);assert.ok(original.capabilities.includes(capability));assert.equal(original.status,'DISCOVERED');
  const s=await setup([[id,{entry:{...original,endpoint:'https://api.example.com/fixture',https:true,auth:'none',adapter:'fixture'},execute:async()=>({providerSpecific:data}),normalize:r=>r.providerSpecific}]]);
  const result=await s.executor.execute({capability,input:value});assert.equal(result.ok,true);assert.deepEqual(result.data,data);assert.equal(result.provenance.providerId,id);
});
test('P1 all capability contracts reject extra raw provider fields',()=>{
  for(const [,capability,value,data] of examples) {
    assert.deepEqual(validateCapabilityInput(capability,value),value);assert.deepEqual(validateCapabilityData(capability,data),data);
    assert.throws(()=>validateCapabilityInput(capability,{...value,providerToken:'fixture'}));assert.throws(()=>validateCapabilityData(capability,{...data,rawProviderToken:'fixture'}));
  }
});

test('P1 malformed accessor requests fail safely without reading or loading providers',async()=>{
  const s=await setup();let read=false;
  const malicious={get capability(){read=true;throw new Error('fixture-sensitive-getter');},input};
  const result=await s.executor.execute(malicious);assert.equal(result.error.class,'INPUT_ERROR');assert.equal(read,false);assert.equal(s.loads.length,0);
  assert.equal((await s.executor.execute(request({executionPolicy:null}))).error.class,'INPUT_ERROR');
  assert.equal((await s.executor.execute(request({executionPolicy:{fallbackOn:new Array(2)}}))).error.class,'INPUT_ERROR');
});
test('P1 nested input accessors are rejected before clone or external execution',async()=>{
  const s=await setup();let read=false;
  const malformed={get latitude(){read=true;return 13.75;},longitude:100.5};
  const result=await s.executor.execute(request({input:malformed}));assert.equal(result.error.class,'INPUT_ERROR');assert.equal(read,false);assert.equal(s.loads.length,0);assert.equal(s.calls.length,0);
});
test('P1 spoofed typed failure codes cannot leak raw exception data',async()=>{
  const sentinel='fixture-sensitive-failure';
  for(const error of [new AdapterAccessError(sentinel),new ProviderExecutionError(sentinel)]) {
    const s=await setup([['a',{execute:async()=>{throw error;}}]]);const result=await s.executor.execute(request());assert.equal(result.error.class,'UNKNOWN');assert.ok(!JSON.stringify(result).includes(sentinel));
  }
});
test('P1 late provider response after timeout cannot normalize or change success/health',async()=>{
  let release,normalizations=0;const s=await setup([['a',{execute:()=>new Promise(r=>{release=()=>r(raw);}),normalize:r=>{normalizations++;return normalize(r);}}]]);
  const result=await s.executor.execute(request({executionPolicy:{timeoutMs:5}}));assert.equal(result.error.class,'TIMEOUT');release();await new Promise(r=>setTimeout(r,5));
  assert.equal(normalizations,0);assert.equal(s.executor.metrics().successCount,0);assert.equal(s.health.get('a').lastFailureClass,'TIMEOUT');
});
test('P1 late credential resolution after timeout cannot import or call adapter',async()=>{
  let release;const s=await setup([['a',{entry:{auth:'apiKey'}}]],{credentials:()=>new Promise(r=>{release=()=>r('fixture-late-credential');})});
  const result=await s.executor.execute(request({executionPolicy:{timeoutMs:5}}));assert.equal(result.error.class,'TIMEOUT');release();await new Promise(r=>setTimeout(r,5));assert.equal(s.loads.length,0);assert.equal(s.calls.length,0);
});
test('P1 timed-out imports can retry on a later execution',async()=>{
  let imports=0;const s=await setup([['a',{factory:async()=>{if(++imports===1)return never();return {supports:()=>true,execute:async()=>raw,normalize};}}]]);
  assert.equal((await s.executor.execute(request({executionPolicy:{timeoutMs:5}}))).error.class,'TIMEOUT');assert.equal((await s.executor.execute(request())).ok,true);assert.equal(imports,2);
});
test('P1 caller cannot whitelist INPUT_ERROR or POLICY_BLOCK for fallback',async()=>{
  for(const kind of ['INPUT_ERROR','POLICY_BLOCK']) {
    const s=await setup([['a',{execute:failure(kind)}],['b',{}]]);const result=await s.executor.execute(request({executionPolicy:{fallbackOn:['INPUT_ERROR','POLICY_BLOCK']}}));assert.equal(result.ok,false);assert.equal(result.execution.attemptCount,1);assert.equal(s.loads.length,1);
  }
});
test('P1 requiresHttps false cannot bypass locked HTTPS and approval checks',async()=>{
  const s=await setup([['a',{state:'DISCOVERED',entry:{endpoint:'http://api.example.com/',https:false}}]]);const result=await s.executor.execute(request({requirements:{requiresHttps:false}}));assert.equal(result.error.class,'POLICY_BLOCK');assert.equal(s.loads.length,0);
});
test('P1 health reads and cooldown expiry cause no background adapter calls',async()=>{
  let now=0;const health=new ProviderHealthStore({threshold:1,cooldownMs:1,now:()=>now});const s=await setup([['a',{execute:failure('NETWORK')}]],{health});await s.executor.execute(request());now=1000;
  for(let i=0;i<10;i++)health.get('a');await new Promise(r=>setTimeout(r,5));assert.equal(s.calls.length,1);assert.equal(health.get('a').state,'UNHEALTHY');
});
test('P1 real dynamic import evaluates executable adapter only on demand',async()=>{
  const marker=Symbol.for('dtt.api.p1.lazy.fixture');assert.equal(globalThis[marker],undefined);
  const s=await setup([['a',{factory:async()=> (await import('./api-intelligence-p1-lazy-fixture.mjs')).create()}]]);assert.equal(globalThis[marker],undefined);
  assert.equal((await s.executor.execute(request())).ok,true);assert.equal(globalThis[marker],true);
});
test('P1 sparse and decorated normalized lists are rejected',()=>{
  assert.throws(()=>validateCapabilityData('geo.geocode',{locations:new Array(2)}));
  const locations=[{...input,label:'Bangkok'}];locations.rawCredential='fixture';assert.throws(()=>validateCapabilityData('geo.geocode',{locations}));
});
test('P1 adapter receives bounded timeout and isolated input copy',async()=>{
  const s=await setup([['a',{execute:async(c,value,ctx)=>{assert.equal(ctx.timeoutMs,30);value.latitude=90;return raw;}}]]);const original={...input};await s.executor.execute(request({input:original,executionPolicy:{timeoutMs:30,totalTimeoutMs:100}}));assert.deepEqual(original,input);
});
test('P1 incompatible adapter falls back without executing the incompatible provider',async()=>{
  const s=await setup([['a',{supports:()=>false}],['b',{}]]);const result=await s.executor.execute(request());assert.equal(result.ok,true);assert.equal(result.provenance.providerId,'b');assert.deepEqual(s.calls.map(c=>c.id),['b']);assert.equal(result.execution.trace.find(e=>e.stage==='FAILURE').reason,'ADAPTER_INCOMPATIBLE');
});
test('P1 normalizer policy denial cannot be converted into eligible fallback',async()=>{
  const s=await setup([['a',{normalize:()=>{throw new ProviderExecutionError('POLICY_BLOCK');}}],['b',{}]]);const result=await s.executor.execute(request());assert.equal(result.error.class,'POLICY_BLOCK');assert.equal(result.execution.attemptCount,1);assert.deepEqual(s.calls.map(c=>c.id),['a']);
});
test('P1 probe failure reopens circuit even if an earlier success reset counters',()=>{
  let now=0;const health=new ProviderHealthStore({threshold:3,cooldownMs:100,now:()=>now});for(let i=0;i<3;i++)health.failure('a','NETWORK',0);now=100;
  const lease={};assert.equal(health.acquire('a',false,lease),'READY');health.success('a',0);health.release('a',{});assert.equal(health.acquire('a'),'PROBE_IN_FLIGHT');
  health.failure('a','SERVER_ERROR',0,lease);health.release('a',lease);assert.equal(health.get('a').state,'COOLDOWN');assert.equal(health.get('a').cooldownUntil,200);
});
