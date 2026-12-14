import type {CapabilityConsumerClient, ConsumerCapabilityRequest, ConsumerCapabilityResult, ExecutionCapability} from './consumer.contract.js';

export type DttApiConsumer = 'PH' | 'TT';
export interface ConsumerCounters {requests:number;success:number;failure:number;fallback:number;inFlight:number}
export interface AttributedConsumerClient extends CapabilityConsumerClient {readonly consumerIdentity:DttApiConsumer}
const empty=():ConsumerCounters=>({requests:0,success:0,failure:0,fallback:0,inFlight:0});
const increment=(value:number)=>Math.min(Number.MAX_SAFE_INTEGER,value+1);

/** Host-owned attribution, outside the locked P3 request wire contract. No inputs, traces or secrets retained. */
export class ConsumerAttribution {
  #counts:Record<DttApiConsumer,ConsumerCounters>={PH:empty(),TT:empty()};
  #client:CapabilityConsumerClient;
  constructor(client:CapabilityConsumerClient) {this.#client=client;}
  snapshot():Record<DttApiConsumer,ConsumerCounters> {return {PH:{...this.#counts.PH},TT:{...this.#counts.TT}};}
  bind(consumer:DttApiConsumer):AttributedConsumerClient {
    if(consumer!=='PH'&&consumer!=='TT')throw new TypeError('UNSUPPORTED_CONSUMER');
    const counts=this.#counts[consumer],client=this.#client;
    return Object.freeze({consumerIdentity:consumer,
      async requestCapability<K extends ExecutionCapability>(request:ConsumerCapabilityRequest<K>):Promise<ConsumerCapabilityResult<K>> {
        counts.requests=increment(counts.requests);counts.inFlight=increment(counts.inFlight);
        try {
          const result=await client.requestCapability(request);
          if(result.ok){counts.success=increment(counts.success);if(result.provenance.fallbackUsed)counts.fallback=increment(counts.fallback);}
          else counts.failure=increment(counts.failure);
          return result;
        } catch(error) {counts.failure=increment(counts.failure);throw error;}
        finally {counts.inFlight=Math.max(0,counts.inFlight-1);}
      },
    });
  }
}
