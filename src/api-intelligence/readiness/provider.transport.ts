import {lookup} from 'node:dns/promises';
import {request,type RequestOptions} from 'node:https';
import {isIP} from 'node:net';
import {ProviderExecutionError} from '../execution/execution.types.js';
export interface ProviderJsonRequest {url:URL;headers?:Record<string,string>;signal:AbortSignal;timeoutMs:number}
export type ProviderJsonTransport=(request:ProviderJsonRequest)=>Promise<unknown>;
const paths:Record<string,RegExp>={
  'api.open-meteo.com':/^\/v1\/forecast$/,'api.openweathermap.org':/^\/data\/2\.5\/weather$/,
  'api.opencagedata.com':/^\/geocode\/v1\/json$/,'api.restcountries.com':/^\/countries\/v5\/codes\.alpha_2\/[A-Z]{2}$/,
  'api.opencorporates.com':/^\/v0\.4\/companies\/search$/,
};
const parameters:Record<string,string[]>={
  'api.open-meteo.com':['latitude','longitude','timezone','temperature_unit','current','daily','forecast_days'],
  'api.openweathermap.org':['lat','lon','units','appid'],
  'api.opencagedata.com':['q','key','limit','no_annotations','no_record'],
  'api.restcountries.com':['response_fields'],
  'api.opencorporates.com':['q','per_page','api_token'],
};
export function assertProviderRequestUrl(url:URL):void {
  if(url.protocol!=='https:'||url.username||url.password||url.hash||url.port&&url.port!=='443'||!Object.hasOwn(paths,url.hostname)||!paths[url.hostname].test(url.pathname))throw new ProviderExecutionError('POLICY_BLOCK');
  const keys=[...url.searchParams.keys()];
  if(new Set(keys).size!==keys.length||keys.some(k=>!parameters[url.hostname].includes(k)))throw new ProviderExecutionError('POLICY_BLOCK');
}
export function isPublicProviderAddress(address:string):boolean {
  if(isIP(address)!==4)return false; // Production transport deliberately pins public IPv4 only.
  const [a,b,c]=address.split('.').map(Number);
  return !(a===0||a===10||a===127||a>=224||a===169&&b===254||a===172&&b>=16&&b<=31||a===192&&b===168||a===100&&b>=64&&b<=127||a===192&&b===0||a===192&&b===88&&c===99||a===198&&b>=18&&b<=19||a===198&&b===51&&c===100||a===203&&b===0&&c===113);
}
export function classifyProviderStatus(status:number):void {
  if(status>=200&&status<300)return;
  throw new ProviderExecutionError(status===402||status===429?'RATE_LIMIT':status===401||status===403?'AUTH':status===408||status===504?'TIMEOUT':status>=500?'SERVER_ERROR':status>=300&&status<400?'POLICY_BLOCK':'INVALID_RESPONSE');
}
/** Redirect-disabled HTTPS, pinned public DNS, bounded body and total foreground timeout. Never logs URLs/headers. */
export const publicHttpsJsonTransport:ProviderJsonTransport=async options=> {
  assertProviderRequestUrl(options.url);
  if(Object.keys(options.headers??{}).some(k=>k!=='authorization')||options.headers?.authorization&&(options.url.hostname!=='api.restcountries.com'||!/^Bearer [\x21-\x7e]{1,1024}$/.test(options.headers.authorization)))throw new ProviderExecutionError('POLICY_BLOCK');
  if(!Number.isInteger(options.timeoutMs)||options.timeoutMs<1||options.timeoutMs>10000)throw new ProviderExecutionError('INPUT_ERROR');
  const controller=new AbortController(),abort=()=>controller.abort();
  options.signal.addEventListener('abort',abort,{once:true});if(options.signal.aborted)abort();
  const timer=setTimeout(abort,options.timeoutMs);
  let stop:(()=>void)|undefined;
  const cancelled=new Promise<never>((_,reject)=>{stop=()=>reject(new ProviderExecutionError('TIMEOUT'));controller.signal.addEventListener('abort',stop,{once:true});if(controller.signal.aborted)stop();});
  const operation=async()=> {
    if(controller.signal.aborted)throw new ProviderExecutionError('TIMEOUT');
    const addresses=await lookup(options.url.hostname,{all:true,family:4});
    if(controller.signal.aborted)throw new ProviderExecutionError('TIMEOUT');
    if(!addresses.length||addresses.some(a=>!isPublicProviderAddress(a.address)))throw new ProviderExecutionError('POLICY_BLOCK');
    const pinned=addresses[0];
    return new Promise<unknown>((resolve,reject)=> {
      const connection:RequestOptions & {autoSelectFamily:boolean}={method:'GET',headers:{accept:'application/json',...options.headers},signal:controller.signal,agent:false,autoSelectFamily:false,lookup:(_host,_opts,callback)=>callback(null,pinned.address,pinned.family)};
      const req=request(options.url,connection,res=> {
        try {classifyProviderStatus(res.statusCode??0);}catch(error){res.destroy();reject(error);return;}
        if(!/^application\/json\b/i.test(res.headers['content-type']??'')){res.destroy();reject(new ProviderExecutionError('INVALID_RESPONSE'));return;}
        const chunks:Buffer[]=[];let bytes=0;
        res.on('data',(chunk:Buffer)=>{bytes+=chunk.length;if(bytes>1000000){res.destroy();reject(new ProviderExecutionError('INVALID_RESPONSE'));}else chunks.push(chunk);});
        res.on('error',()=>reject(new ProviderExecutionError('NETWORK')));
        res.on('end',()=>{try{resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));}catch{reject(new ProviderExecutionError('INVALID_RESPONSE'));}});
      });
      req.on('error',()=>reject(new ProviderExecutionError(controller.signal.aborted?'TIMEOUT':'NETWORK')));req.end();
    });
  };
  try{return await Promise.race([operation(),cancelled]);}
  catch(error){throw error instanceof ProviderExecutionError?error:new ProviderExecutionError('NETWORK');}
  finally{clearTimeout(timer);options.signal.removeEventListener('abort',abort);if(stop)controller.signal.removeEventListener('abort',stop);controller.abort();}
};
