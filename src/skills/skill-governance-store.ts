import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { mkdirSync, existsSync, statSync } from "node:fs";
import { dirname } from "node:path";
import type { SkillGovernanceState, SkillHub, FounderApprovalEvidence } from "./skill-hub.js";

export interface DurableGovernanceStatus {
  status:"READY"|"RECOVERY_REQUIRED"|"NOT_CONFIGURED";
  generation:number; persistedAt:string|null; recovered:boolean; retiredAuditEvents:number;
}
const checksum=(text:string)=>createHash("sha256").update(text).digest("hex");
/** Built-in local SQLite. FULL rollback-journal transactions; one process owns the store. */
export class SkillGovernanceStore {
  private db?:DatabaseSync;
  private generation=0;
  private failed=false;
  private recovered=false;
  private persistedAt:string|null=null;
  private retired=0;
  constructor(readonly path:string){
    const existed=existsSync(path);
    if(existed&&(statSync(path).size===0||statSync(path).size>32*1024*1024))throw new Error("SKILL_DURABLE_STATE_INVALID");
    mkdirSync(dirname(path),{recursive:true});
    try{
      this.db=new DatabaseSync(path);
      this.db.exec("PRAGMA busy_timeout=1000; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA locking_mode=EXCLUSIVE; PRAGMA max_page_count=8192;");
      this.db.exec("BEGIN EXCLUSIVE");
      const check=this.db.prepare("PRAGMA integrity_check").get();
      if(!check||Object.values(check)[0]!=="ok")throw new Error("SKILL_DURABLE_INTEGRITY_FAILED");
      const version=Number(Object.values(this.db.prepare("PRAGMA user_version").get()!)[0]);
      if(existed&&version!==1)throw new Error("SKILL_DURABLE_SCHEMA_UNSUPPORTED");
      if(!existed){this.db.exec("CREATE TABLE governance (id INTEGER PRIMARY KEY CHECK(id=1),generation INTEGER NOT NULL,persistedAt TEXT NOT NULL,payload TEXT NOT NULL,checksum TEXT NOT NULL); PRAGMA user_version=1;");}
      this.db.exec("COMMIT");
    }catch(error){try{this.db?.exec("ROLLBACK")}catch{}this.db?.close();this.db=undefined;throw error}
  }
  status():DurableGovernanceStatus{return {status:this.failed?"RECOVERY_REQUIRED":"READY",generation:this.generation,persistedAt:this.persistedAt,recovered:this.recovered,retiredAuditEvents:this.retired}}
  load():SkillGovernanceState|null {
    const row=this.db!.prepare("SELECT * FROM governance WHERE id=1").get();
    if(!row)return null;
    if(typeof row.payload!=="string"||Buffer.byteLength(row.payload,"utf8")>4*1024*1024||checksum(row.payload)!==row.checksum||!Number.isSafeInteger(row.generation)||Number(row.generation)<1||
      !Number.isFinite(Date.parse(String(row.persistedAt))))throw new Error("SKILL_DURABLE_STATE_INVALID");
    this.generation=Number(row.generation);this.persistedAt=String(row.persistedAt);this.recovered=true;
    return JSON.parse(row.payload) as SkillGovernanceState;
  }
  commit=(state:SkillGovernanceState)=>{
    if(this.failed||!this.db)throw new Error("SKILL_DURABLE_STATE_UNAVAILABLE");
    const payload=JSON.stringify(state),at=new Date().toISOString(),next=this.generation+1;
    try {
      if(Buffer.byteLength(payload,"utf8")>4*1024*1024)throw new Error("SKILL_DURABLE_SIZE_LIMIT");
      this.db.exec("BEGIN EXCLUSIVE");
      const previous=this.db.prepare("SELECT generation FROM governance WHERE id=1").get();
      if(Number(previous?.generation??0)!==this.generation)throw new Error("SKILL_DURABLE_GENERATION_STALE");
      this.db.prepare("INSERT INTO governance VALUES(1,?,?,?,?) ON CONFLICT(id) DO UPDATE SET generation=excluded.generation,persistedAt=excluded.persistedAt,payload=excluded.payload,checksum=excluded.checksum").run(next,at,payload,checksum(payload));
      this.db.exec("COMMIT");this.generation=next;this.persistedAt=at;this.retired=state.retiredAuditEvents;
    }catch(error){try{this.db.exec("ROLLBACK")}catch{}this.failed=true;throw error}
  };
  close(){this.db?.close();this.db=undefined;this.failed=true}
}
/** Startup errors preserve the original DB and leave all operations/execution unavailable. */
export function connectSkillGovernance(hub:SkillHub,path:string,verifyRecovered:(e:FounderApprovalEvidence)=>boolean=()=>false){
  let store:SkillGovernanceStore|undefined;
  try{
    store=new SkillGovernanceStore(path);const state=store.load();
    if(state)hub.restoreGovernance(state,verifyRecovered);
    hub.attachGovernancePersistence(store.commit);
    return {status:()=>store!.status(),close:()=>{hub.denyDurableState();store!.close()}};
  }catch{
    store?.close();hub.denyDurableState();
    return {status:():DurableGovernanceStatus=>({status:"RECOVERY_REQUIRED",generation:0,persistedAt:null,recovered:false,retiredAuditEvents:0}),close:()=>{}};
  }
}
