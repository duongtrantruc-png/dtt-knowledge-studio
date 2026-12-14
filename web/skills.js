const $ = id => document.getElementById(id);
let state = null, busy = false, token = "", selected = null, panel = "review", pending = null;
const labels = { scan:"Scan", verify:"Verify", approve:"Founder Approve", activate:"Activate", disable:"Disable", enable:"Enable", revoke:"Revoke" };
const errors = {
  FOUNDER_VERIFIER_NOT_CONFIGURED:"Founder verifier not configured — chưa có đường xác minh quyền Founder.",
  SKILL_REVIEW_STALE:"Snapshot đã thay đổi. Hãy xem lại dữ liệu mới rồi thực hiện thao tác.",
  SKILL_ACTION_NOT_ALLOWED:"Thao tác không hợp lệ với trạng thái hiện tại.",
  EXPLICIT_CONFIRMATION_REQUIRED:"Cần xác nhận rõ ràng trước thao tác này.",
  UNAUTHORIZED:"Gateway yêu cầu token truy cập hiện có.",
  SKILL_FOUNDER_AUTHORITY_DENIED:"Quyền Founder không được xác minh. Candidate chưa được phê duyệt."
};
function element(tag, text, cls) {
  const e = document.createElement(tag); if (text !== undefined) e.textContent = text;
  if (cls) e.className = cls; return e;
}
function technical(tag, text, cls) { const e = element(tag,text,cls); e.lang="en"; return e; }
function badge(text, kind="") { return technical("span",text,`badge ${kind}`); }
function fields(values) {
  const dl = element("dl",undefined,"fields");
  for (const [label,value,code=false] of values) {
    dl.append(element("dt",label)); const dd = element("dd");
    dd.append(code ? technical("code",String(value)) : element("span",String(value))); dl.append(dd);
  } return dl;
}
function section(title, data) {const s=element("section",undefined,"detail-section");s.append(element("h3",title),fields(data));return s;}
function showError(message) {$("error").textContent=message;$("error").hidden=!message;}
function audit(records) {
  if (!records.length) return element("p","Chưa có sự kiện trong phiên này.","empty");
  const list=element("ol",undefined,"audit");
  for(const event of [...records].reverse()) {
    const li=element("li"),time=element("time",new Date(event.at).toLocaleString("vi-VN",{timeZone:"Asia/Bangkok"}));time.dateTime=event.at;
    const info=element("div");info.append(technical("strong",event.action),technical("span",event.id));
    let actor="Không ghi nhận actor trong sự kiện này";
    if(event.action==="FOUNDER_APPROVE") {try {actor=`FOUNDER · ${JSON.parse(event.detail).actor}`;} catch {}}
    info.append(element("div",`Đã ghi nhận · ${actor}`,"audit-detail"));
    if(event.detail) info.append(technical("div",event.detail,"audit-detail"));
    li.append(time,info);list.append(li);
  }return list;
}
function renderCatalog() {
  const summaryNames={TOTAL:"Candidates",DISCOVERED:"DISCOVERED",SCANNED:"SCANNED",VERIFIED:"VERIFIED",FOUNDER_APPROVED:"Founder approved",ACTIVE:"ACTIVE",DISABLED:"DISABLED",REVOKED:"REVOKED",INVALIDATED:"INVALIDATED",NOT_READY:"NOT_READY"};
  $("summary").replaceChildren(...Object.entries(state.summary).map(([key,count])=>{
    const item=element("div");item.append(technical("dt",summaryNames[key]),element("dd",count));return item;
  }));
  $("consumers").replaceChildren(...state.consumers.map(row=>{
    const li=element("li");li.append(technical("strong",row.target),technical("small",row.readiness,row.readiness==="NOT_READY"?"pending":""));
    li.title=row.reason??"Binding module khả dụng; quyền activation được kiểm soát riêng.";return li;
  }));
  const options=$("target-filter");
  if(options.options.length===1)for(const row of state.consumers) {const opt=technical("option",row.target);opt.value=row.target;options.append(opt);}
  const matches=state.candidates.filter(item=>{
    const m=item.review.manifest;
    return (!options.value||m.routing.includes(options.value))&&(!$("lifecycle-filter").value||m.lifecycle===$("lifecycle-filter").value)&&
      (!$("risk-filter").value||m.risk===$("risk-filter").value)&&(!$("readiness-filter").value||(item.runtimeReady?"AVAILABLE":"UNAVAILABLE")===$("readiness-filter").value);
  });
  $("result-count").textContent=`${matches.length} / ${state.candidates.length} candidates`;
  $("empty").hidden=matches.length!==0;
  $("catalog").replaceChildren(...matches.map(item=>{
    const m=item.review.manifest,li=element("li"),link=element("a");link.href=`#skill/${encodeURIComponent(m.id)}`;
    const identity=element("div");identity.append(technical("span",m.name,"name"),technical("span",`${m.routing.join(" · ")} · v${m.version} · ${m.risk}`,"identity"));
    const life=element("div",undefined,"cell");life.append(badge(m.lifecycle),badge(m.enabled===false?"DISABLED":"ENABLED",m.enabled===false?"off":""));
    if(item.invalidation)life.append(badge(item.invalidation,"off"));
    const readiness=element("div",undefined,"cell");readiness.append(technical("span",`Runtime: ${item.runtimeReady?"AVAILABLE":"UNAVAILABLE"}`),technical("span",`Provenance: ${item.provenance}`),element("span",`Quảng bá: ${item.advertisementEligible?"Có":"Không"}`));
    link.append(identity,life,readiness);li.append(link);return li;
  }));
}
function renderDetail() {
  const item=state.candidates.find(s=>s.review.manifest.id===selected);
  if(!item){showError("Candidate không tồn tại trong catalog hiện tại.");$("detail-heading").replaceChildren(element("h2","Không tìm thấy candidate"));for(const id of ["governance","actions","review-panel","runtime-panel","history-panel"])$(id).replaceChildren();$("action-reason").textContent="";return;}
  const {review}=item,m=review.manifest;
  const title=technical("h2",m.name,"detail-title");title.id="detail-title";title.tabIndex=-1;
  $("detail-heading").replaceChildren(title,technical("p",`${m.id} · v${m.version} · ${m.routing.join(" / ")}`,"id"),technical("p",m.description,"detail-description"));
  $("governance").replaceChildren(badge(m.lifecycle),badge(m.enabled===false?"DISABLED":"ENABLED",m.enabled===false?"off":""),badge(`${m.risk} RISK`),element("span",`Approval: ${item.approvalCurrent?"Hợp lệ":"Chưa có"}`),element("span",`Quảng bá: ${item.advertisementEligible?"Có":"Không"}`));
  if(item.invalidation)$("governance").append(badge(item.invalidation,"off"));
  $("actions").replaceChildren(...item.actions.map(action=>{
    const button=technical("button",labels[action],action==="revoke"?"danger":"primary");button.type="button";button.dataset.action=action;button.disabled=busy;
    button.addEventListener("click",()=>requestAction(item,action));return button;
  }));
  $("action-reason").textContent= !state.founderVerifierConfigured ? "Founder verifier not configured. Scan và Verify khả dụng theo trạng thái; approval giữ default-deny." : !item.runtimeReady?"Runtime hoặc provenance chưa sẵn sàng. Xem lý do tại Runtime & routing.":"Mọi thao tác được kiểm tra lại bởi SkillHub.";
  $("review-panel").replaceChildren(
    section("Provenance",[["Nguồn",m.provenance.source,true],["Revision",m.provenance.version,true],["SHA-256",m.provenance.hash,true],["Trạng thái",item.provenance]]),
    section("Security & governance",[["Permissions",m.permissions.join(", ")||"Không yêu cầu"],["Rủi ro",m.risk],["Approval",item.approvalCurrent?`${review.approval.actor} · ${review.approval.at}`:"Chưa có approval hợp lệ"],["Review digest",review.manifestDigest,true],["Groups",m.groups?.join(", ")||"Không có"]]));
  const runtime=section("Runtime & evidence",[["Binding",m.runtimeBindings.map(b=>`${b.target}: ${b.runtime}`).join("; "),true],["Capabilities",m.capabilities.join(", "),true],["Readiness",item.runtimeReady?"AVAILABLE":"UNAVAILABLE"],["E2E",item.e2e],["Bằng chứng",item.evidenceReference,true],["Phạm vi E2E","Module cục bộ P5; không phải kiểm thử endpoint hay workflow agent đầy đủ."]]);
  const routing=section("Routing",[["Triggers",m.triggers.join(", ")],["Advertisement",item.advertisementEligible?"Có, cho consumer tương thích và đủ permission":"Không"],["Profiles",review.profiles.map(p=>p.id).join(", ")||"Không có"]]);
  const list=element("ul",undefined,"compatibility");
  for(const row of review.compatibility){const li=element("li");li.append(technical("strong",`${row.target}: ${row.compatible?"USABLE":"UNAVAILABLE"}`),technical("div",row.reasons.join(", ")||"Compatible"));list.append(li);}
  routing.append(list);$("runtime-panel").replaceChildren(runtime,routing);$("history-panel").replaceChildren(audit(item.history));
  choosePanel(panel);
}
function choosePanel(value) {panel=value;for(const name of ["review","runtime","history"])$(name+"-panel").hidden=name!==value;document.querySelectorAll("[data-panel]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.panel===value)));}
function navigate() {
  if(!state)return;
  const hash=location.hash||"#catalog";const isDetail=hash.startsWith("#skill/");
  try {selected=isDetail?decodeURIComponent(hash.slice(7)):null;}catch{selected=null;}
  $("catalog-view").hidden=isDetail||hash==="#audit";$("detail-view").hidden=!isDetail;$("audit-view").hidden=hash!=="#audit";
  $("catalog-nav").setAttribute("aria-current",hash!=="#audit"?"page":"false");$("audit-nav").setAttribute("aria-current",hash==="#audit"?"page":"false");
  if(isDetail)renderDetail();else if(hash==="#audit")$("audit-list").replaceChildren(audit(state.audit));else renderCatalog();
}
function applyState(next) {
  state=next;$("workspace").hidden=false;$("loading").hidden=true;$("login").hidden=true;
  const durable=state.durability;
  $("infrastructure").textContent=`Trusted Founder verifier: ${state.authorityStatus} · Durable state: ${durable.status}`;
  if(durable.persistedAt)$("infrastructure").textContent+=` · Persisted: ${new Date(durable.persistedAt).toLocaleString("vi-VN")} · Generation ${durable.generation}${durable.recovered?" · Recovered state reconciled":""}`;
  if(durable.retiredAuditEvents)$("infrastructure").textContent+=` · Retired audit events: ${durable.retiredAuditEvents}`;
  $("infrastructure").className=durable.status==="RECOVERY_REQUIRED"?"error":"notice";
  document.querySelector("footer").textContent=state.stateScope==="DURABLE_LOCAL"?"Governance và nhật ký được lưu cục bộ. Khởi động lại đối chiếu manifest, provenance và runtime trước khi khôi phục quyền; cache runtime không được lưu." : "Trạng thái thuộc phiên gateway hiện tại; kho durable chưa được cấu hình.";
  $("notice").textContent=state.founderVerifierConfigured?"Đường xác minh Founder đã được cấu hình. Mỗi approval vẫn cần xác nhận đúng snapshot.":"Founder verifier not configured — approval mặc định bị từ chối. Catalog và review vẫn khả dụng.";
  renderCatalog();navigate();
}
async function api(path, options={}) {
  const response=await fetch(`/skills/api/${path}`,{cache:"no-store",...options,headers:{...(token?{Authorization:`Bearer ${token}`} : {}),...options.headers}});
  const data=await response.json();
  if(!response.ok){if(response.status===401)$("login").hidden=false;throw new Error(data.error||"CONTROL_PLANE_FAILED");}return data;
}
function setBusy(value) {busy=value;$("refresh").disabled=value;document.querySelectorAll("[data-action]").forEach(b=>b.disabled=value);$("submit-confirm").disabled=value||!$("confirm-check").checked;}
async function refresh(clear=true) {
  setBusy(true);if(clear)showError("");
  try{applyState(await api("state"));}
  catch(error){$("infrastructure").textContent="Trusted Founder verifier: UNVERIFIED · Durable state: UNVERIFIED";$("notice").textContent="Chưa xác minh được trạng thái hiện tại. Hãy kiểm tra gateway và làm mới.";showError(errors[error.message]||`Không tải được trạng thái (${error.message}). Hãy kiểm tra gateway và làm mới.`);$("loading").hidden=true;$("workspace").hidden=true;}
  finally{setBusy(false);}
}
function requestAction(item,action) {
  if(busy)return;
  if(!["approve","activate","revoke"].includes(action)){void perform(item,action,false);return;}
  pending={id:item.review.manifest.id,action,stateToken:item.stateToken};
  const m=item.review.manifest;
  $("confirmation-title").textContent=labels[action];
  $("confirmation-note").textContent=action==="approve"?"Phê duyệt chính xác phiên bản và provenance này qua đường xác minh Founder. Thao tác chưa kích hoạt skill.":action==="activate"?"Skill sẽ trở nên usable và có thể được quảng bá cho consumer tương thích, đủ permission.":"Revoke hủy quyền governance, cache và khả năng thực thi; skill cần review và approval lại.";
  $("confirmation-fields").replaceChildren(...fields([["Skill",m.name],["Consumer",m.routing.join(", ")],["Version",m.version],["Revision",m.provenance.version,true],["SHA-256",m.provenance.hash,true],["Risk",m.risk],["Permissions",m.permissions.join(", ")||"Không yêu cầu"]]).children);
  $("confirm-check").checked=false;$("submit-confirm").disabled=true;$("confirmation").showModal();$("cancel-confirm").focus();
}
async function perform(item,action,confirmed) {
  setBusy(true);showError("");$("notice").textContent=`Đang gửi ${labels[action]} đến SkillHub…`;
  try {
    const next=await api("action",{method:"POST",headers:{"content-type":"application/json","x-dtt-csrf":state.csrfToken},body:JSON.stringify({id:item.review?.manifest.id??item.id,action,expectedState:item.stateToken,confirmed})});
    applyState(next);$("notice").textContent=`${labels[action]} đã được SkillHub ghi nhận. Trạng thái hiển thị đã tải lại từ backend.`;
  }catch(error){await refresh(false);$("notice").textContent=`${labels[action]} chưa hoàn tất; không có kết quả thành công được ghi nhận cho thao tác này.`;showError(errors[error.message]||`Thao tác bị từ chối (${error.message}). Không có kết quả thành công được ghi nhận.`);}
  finally{setBusy(false);}
}
$("refresh").addEventListener("click",()=>refresh());
$("login").addEventListener("submit",event=>{event.preventDefault();token=$("gateway-token").value;$("gateway-token").value="";void refresh();});
for(const id of ["target-filter","lifecycle-filter","risk-filter","readiness-filter"])$(id).addEventListener("change",renderCatalog);
$("clear-filters").addEventListener("click",()=>{for(const id of ["target-filter","lifecycle-filter","risk-filter","readiness-filter"])$(id).value="";renderCatalog();});
document.querySelectorAll("[data-panel]").forEach(button=>button.addEventListener("click",()=>choosePanel(button.dataset.panel)));
$("cancel-confirm").addEventListener("click",()=>$("confirmation").close());
$("confirmation").addEventListener("close",()=>{pending=null;});
$("confirm-check").addEventListener("change",()=>{$("submit-confirm").disabled=!$("confirm-check").checked||busy;});
$("confirmation-form").addEventListener("submit",event=>{event.preventDefault();if(!pending||!$("confirm-check").checked||busy)return;const operation=pending;$("confirmation").close();void perform(operation,operation.action,true);});
window.addEventListener("hashchange",()=>{panel="review";navigate();if(selected)$("detail-title")?.focus();else $("main").focus();});
document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible"&&!busy&&!$("confirmation").open)void refresh();});
void refresh();
