import type { KnowledgeEngine } from "../engine/knowledge-engine.js";
import type { KnowledgeQuery } from "../contracts/query.js";
import type {
  KnowledgeRouteMode,
  KnowledgeRouter
} from "../routing/knowledge-router.js";

export interface KnowledgeGatewayRequest {
  readonly text: string;
  readonly actorId: string;
  readonly purpose?: string;
  readonly providerId?: string;
  readonly mode?: KnowledgeRouteMode;
  readonly topK?: number;
  readonly filters?: KnowledgeQuery["filters"];
}

export type KnowledgeGatewayResult =
  | {
      readonly decision: "skipped";
      readonly reason: string;
    }
  | {
      readonly decision: "retrieved";
      readonly reason: string;
      readonly result: Awaited<ReturnType<KnowledgeEngine["retrieve"]>>;
    };

export class KnowledgeGatewayService {
  constructor(
    private readonly router: KnowledgeRouter,
    private readonly engine: KnowledgeEngine
  ) {}

  async resolve(request: KnowledgeGatewayRequest): Promise<KnowledgeGatewayResult> {
    const decision = this.router.decide({
      text: request.text,
      providerId: request.providerId,
      purpose: request.purpose,
      mode: request.mode
    });

    if (!decision.shouldRetrieve || !decision.providerId) {
      return { decision: "skipped", reason: decision.reason };
    }

    const result = await this.engine.retrieve(
      decision.providerId,
      {
        text: request.text,
        ...(request.topK !== undefined ? { topK: request.topK } : {}),
        ...(request.filters ? { filters: request.filters } : {})
      },
      {
        actorId: request.actorId,
        ...(request.purpose ? { purpose: request.purpose } : {})
      }
    );

    return {
      decision: "retrieved",
      reason: decision.reason,
      result
    };
  }

  retrieve(request: Omit<KnowledgeGatewayRequest, "mode">): Promise<KnowledgeGatewayResult> {
    return this.resolve({ ...request, mode: "always" });
  }
}
