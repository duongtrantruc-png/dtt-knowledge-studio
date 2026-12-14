import { createPublicKey, verify, type KeyObject } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { createHash } from "node:crypto";
import type { FounderApprovalEvidence, FounderReviewSnapshot } from "./skill-hub.js";

/** Offline issuer contract. Knowledge Studio has only the pinned public key, never a signing key. */
export interface FounderGrant {
  audience:"DTT_SKILL_MANAGER"; actor:string; operation:"APPROVE"; nonce:string;
  issuedAt:string; expiresAt:string; skillId:string; version:string;
  provenance:{source:string;version:string;hash:string}; manifestDigest:string;
}
export interface FounderAuthorityConfig { actor:string; publicKeyPem:string; grantsDirectory?:string }
export function founderGrantMaterial(g:FounderGrant):string {
  return JSON.stringify({audience:g.audience,actor:g.actor,operation:g.operation,nonce:g.nonce,issuedAt:g.issuedAt,expiresAt:g.expiresAt,
    skillId:g.skillId,version:g.version,provenance:{source:g.provenance.source,version:g.provenance.version,hash:g.provenance.hash},manifestDigest:g.manifestDigest});
}
export function founderGrantFileName(id:string){return createHash("sha256").update(id).digest("hex")+".json"}
export class FounderAuthority {
  private readonly key:KeyObject;
  constructor(private readonly config:FounderAuthorityConfig){
    if(typeof config.actor!=="string"||!config.actor||config.actor!==config.actor.trim()||config.actor.length>128||/^(AI|SYSTEM)$/i.test(config.actor))throw new Error("FOUNDER_AUTHORITY_CONFIG_INVALID");
    if(config.grantsDirectory!==undefined&&(!isAbsolute(config.grantsDirectory)||!statSync(config.grantsDirectory).isDirectory()))throw new Error("FOUNDER_AUTHORITY_CONFIG_INVALID");
    if(typeof config.publicKeyPem!=="string"||!/^-----BEGIN PUBLIC KEY-----\r?\n[A-Za-z0-9+/=\r\n]+-----END PUBLIC KEY-----\s*$/.test(config.publicKeyPem))throw new Error("FOUNDER_AUTHORITY_KEY_INVALID");
    this.key=createPublicKey(config.publicKeyPem);
    if(this.key.asymmetricKeyType!=="ed25519")throw new Error("FOUNDER_AUTHORITY_KEY_INVALID");
  }
  private proof(e:FounderApprovalEvidence,recovered:boolean):boolean {
    try {
      if(!e.authorityProof||e.authorityProof.length>8192)return false;
      const envelope=JSON.parse(e.authorityProof),g=envelope.grant as FounderGrant;
      if(Object.keys(envelope).sort().join()!=="grant,signature"||!g||Object.keys(g).sort().join()!=="actor,audience,expiresAt,issuedAt,manifestDigest,nonce,operation,provenance,skillId,version"||
        Object.keys(g.provenance).sort().join()!=="hash,source,version"||g.audience!=="DTT_SKILL_MANAGER"||g.actor!==this.config.actor||g.operation!=="APPROVE"||
        [g.skillId,g.version,g.provenance.source,g.provenance.version].some(x=>typeof x!=="string"||!x||x.length>2048)||
        [g.issuedAt,g.expiresAt,e.at].some(x=>typeof x!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(x))||
        typeof g.nonce!=="string"||!/^[-a-zA-Z0-9_]{32,128}$/.test(g.nonce)||!/^sha256:[a-f0-9]{64}$/.test(g.provenance.hash)||
        !/^sha256:[a-f0-9]{64}$/.test(g.manifestDigest)||typeof envelope.signature!=="string"||!/^[A-Za-z0-9_-]{86}$/.test(envelope.signature))return false;
      const issued=Date.parse(g.issuedAt),expires=Date.parse(g.expiresAt),at=Date.parse(e.at),now=Date.now();
      const clockSkewMs=5000;
      if(!Number.isFinite(issued)||!Number.isFinite(expires)||expires<=issued||expires-issued>300000||
        !Number.isFinite(at)||at<issued-clockSkewMs||at>=expires+clockSkewMs||
        (!recovered&&(now<issued-clockSkewMs||now>=expires+clockSkewMs||Math.abs(now-at)>clockSkewMs)))return false;
      if(e.authority!=="FOUNDER"||e.decision!==g.operation||e.actor!==g.actor||e.referenceId!==g.nonce||e.skillId!==g.skillId||e.version!==g.version||e.manifestDigest!==g.manifestDigest||
        e.provenance.source!==g.provenance.source||e.provenance.version!==g.provenance.version||e.provenance.hash!==g.provenance.hash)return false;
      return verify(null,Buffer.from(founderGrantMaterial(g)),this.key,Buffer.from(envelope.signature,"base64url"));
    }catch{return false}
  }
  verify=(e:FounderApprovalEvidence)=>this.proof(e,false);
  verifyRecovered=(e:FounderApprovalEvidence)=>this.proof(e,true);
  approveProof=async(review:FounderReviewSnapshot,authorityProof:string):Promise<FounderApprovalEvidence>=>{
    try{
      if(typeof authorityProof!=="string"||authorityProof.length===0||authorityProof.length>8192)throw new Error("SKILL_FOUNDER_AUTHORITY_DENIED");
      const g=JSON.parse(authorityProof).grant as FounderGrant;
      const e:FounderApprovalEvidence={authority:"FOUNDER",actor:g.actor,skillId:review.manifest.id,decision:"APPROVE",at:new Date().toISOString(),
        version:review.manifest.version,provenance:review.manifest.provenance,manifestDigest:review.manifestDigest,referenceId:g.nonce,authorityProof};
      if(!this.verify(e))throw new Error("SKILL_FOUNDER_AUTHORITY_DENIED");return e;
    }catch{throw new Error("SKILL_FOUNDER_AUTHORITY_DENIED")}
  };
  approve=async(review:FounderReviewSnapshot):Promise<FounderApprovalEvidence>=>{
    try{
      if(!this.config.grantsDirectory)throw new Error("SKILL_FOUNDER_AUTHORITY_DENIED");
      const file=join(this.config.grantsDirectory,founderGrantFileName(review.manifest.id));
      if(statSync(file).size>8192)throw new Error("SKILL_FOUNDER_AUTHORITY_DENIED");
      return this.approveProof(review,readFileSync(file,"utf8"));
    }catch{throw new Error("SKILL_FOUNDER_AUTHORITY_DENIED")}
  };
}
/** Missing or malformed external configuration never turns into a permissive verifier. */
export function loadFounderAuthority(path?:string):FounderAuthority|undefined {
  if(!path)return undefined;
  try {
    if(!isAbsolute(path)||statSync(path).size>16384)return undefined;
    const c=JSON.parse(readFileSync(path,"utf8"));
    if(Object.keys(c).sort().join()!=="actor,grantsDirectory,publicKeyFile")return undefined;
    if(!isAbsolute(c.publicKeyFile)||statSync(c.publicKeyFile).size>8192)return undefined;
    return new FounderAuthority({actor:c.actor,grantsDirectory:c.grantsDirectory,publicKeyPem:readFileSync(c.publicKeyFile,"utf8")});
  }catch{return undefined}
}
