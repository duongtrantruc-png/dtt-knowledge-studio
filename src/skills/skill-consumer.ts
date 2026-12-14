import { SkillHub, SkillRouteRequest, SkillTarget } from "./skill-hub.js";

export const SKILL_CONSUMERS: readonly SkillTarget[] = Object.freeze(["CD","CE","PI","DA","TT","PH","LA"]);

export interface SkillAdvertisement { id:string; name:string; capabilities:string[]; permissions:string[]; risk:string; runtime:string }

export class SkillConsumer {
 constructor(private readonly hub:SkillHub,readonly target:SkillTarget){if(!SKILL_CONSUMERS.includes(target))throw new Error("SKILL_CONSUMER_INVALID")}
 advertise(request:Omit<SkillRouteRequest,"target"|"task">):SkillAdvertisement[]{return this.hub.list().filter(skill=>skill.lifecycle==="ACTIVE"&&skill.enabled!==false).flatMap(skill=>{const c=this.hub.compatibility(skill,{...request,target:this.target,task:""});return !c.compatible||!c.runtime?[]:[{id:skill.id,name:skill.name,capabilities:c.capabilities,permissions:c.permissions,risk:c.risk,runtime:c.runtime}]})}
 async execute(request:Omit<SkillRouteRequest,"target">){return this.hub.activateFor({...request,target:this.target})}
}
export function createSkillConsumers(hub:SkillHub):ReadonlyMap<SkillTarget,SkillConsumer>{return new Map(SKILL_CONSUMERS.map(target=>[target,new SkillConsumer(hub,target)]))}
