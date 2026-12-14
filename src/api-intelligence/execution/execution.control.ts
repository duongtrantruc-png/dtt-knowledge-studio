import { types } from "node:util";
// Capture native operations once: caller decoration cannot corrupt asynchronous cancellation cleanup.
const aborted=Object.getOwnPropertyDescriptor(AbortSignal.prototype,"aborted")!.get!;
const add=EventTarget.prototype.addEventListener,remove=EventTarget.prototype.removeEventListener;
export function isNativeExecutionSignal(value:unknown):value is AbortSignal {
  try {return !types.isProxy(value) && value instanceof AbortSignal && Object.getOwnPropertyNames(value).length===0 && typeof aborted.call(value)==="boolean";} catch {return false;}
}
export function executionAborted(signal?:AbortSignal):boolean {return !!signal && aborted.call(signal);}
export function addExecutionAbort(signal:AbortSignal|undefined,listener:()=>void):void {if(signal)add.call(signal,"abort",listener,{once:true});}
export function removeExecutionAbort(signal:AbortSignal|undefined,listener:()=>void):void {if(signal)remove.call(signal,"abort",listener);}
