import type { CapabilityConsumerClient, ConsumerContext } from "./consumer.contract.js";
/** Representative internal consumer; external DTT applications are not modified in P3. */
export class KnowledgeStudioApiConsumer {
  #client:CapabilityConsumerClient;
  constructor(client:CapabilityConsumerClient) {this.#client=client;}
  localSummary(title:string):{title:string;kind:"local"} {return {title:title.trim(),kind:"local"};}
  forecast(latitude:number,longitude:number,context?:ConsumerContext) {
    return this.#client.requestCapability({capability:"weather.forecast",input:{latitude,longitude},context});
  }
  geocode(query:string,context?:ConsumerContext) {
    return this.#client.requestCapability({capability:"geo.geocode",input:{query},context});
  }
  companyLookup(query:string,context?:ConsumerContext) {
    return this.#client.requestCapability({capability:"business.company_lookup",input:{query},context});
  }
}
