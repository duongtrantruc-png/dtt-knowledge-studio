import type { ProviderHealth } from "./contracts/knowledge-provider.js";
import type { ProviderRegistry } from "./registry/provider-registry.js";

export interface KnowledgeEngineStatus {
  readonly service: "dtt-knowledge-engine";
  readonly status: "ok" | "degraded";
  readonly providers: readonly ProviderHealth[];
}

export async function getKnowledgeEngineStatus(
  registry: ProviderRegistry
): Promise<KnowledgeEngineStatus> {
  const providers = await Promise.all(
    registry.list().map((provider) => provider.health())
  );

  return {
    service: "dtt-knowledge-engine",
    status: providers.some((provider) => provider.availability === "degraded")
      ? "degraded"
      : "ok",
    providers
  };
}
