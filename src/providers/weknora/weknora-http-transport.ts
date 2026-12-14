import type { EvidenceReference } from "../../contracts/evidence.js";
import type {
  KnowledgeQuery,
  KnowledgeRetrievalItem,
  KnowledgeRetrievalResult,
  RetrievalContext
} from "../../contracts/query.js";
import type { WeKnoraTransport } from "./weknora-adapter.js";

export interface WeKnoraHttpConfig {
  readonly baseUrl?: string;
  readonly apiKey?: string;
  readonly tenantId?: string;
  readonly knowledgeBaseIds: readonly string[];
  readonly resourceUrls?: "public" | "handle";
  readonly requestTimeoutMs?: number;
  readonly providerId?: string;
}

export type WeKnoraFetch = typeof fetch;

interface WeKnoraSearchChunk {
  readonly id?: string;
  readonly content?: string;
  readonly score?: number;
  readonly knowledge_id?: string;
  readonly knowledge_title?: string;
  readonly knowledge_filename?: string;
  readonly knowledge_base_id?: string;
}

interface WeKnoraSearchResponse {
  readonly success?: boolean;
  readonly data?: readonly WeKnoraSearchChunk[];
}

function normalizeBaseUrl(baseUrl?: string): string {
  const value = (baseUrl ?? "http://localhost:8080/api/v1").replace(/\/+$/, "");
  return value.endsWith("/api/v1") ? value : `${value}/api/v1`;
}

function healthUrl(baseUrl: string): string {
  const url = new URL(baseUrl);
  url.pathname = "/health";
  url.search = "";
  return url.toString();
}

function assertKnowledgeBases(ids: readonly string[]): readonly string[] {
  const clean = ids.map((id) => id.trim()).filter(Boolean);
  if (clean.length === 0) {
    throw new Error("WEKNORA_KNOWLEDGE_BASE_REQUIRED");
  }
  return clean;
}

export class WeKnoraHttpTransport implements WeKnoraTransport {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly providerId: string;

  constructor(
    private readonly config: WeKnoraHttpConfig,
    private readonly fetchImpl: WeKnoraFetch = fetch
  ) {
    this.baseUrl = normalizeBaseUrl(config.baseUrl);
    this.timeoutMs = config.requestTimeoutMs ?? 30_000;
    this.providerId = config.providerId ?? "weknora";
  }

  async health(): Promise<{ readonly ok: boolean; readonly message?: string }> {
    try {
      const response = await this.request(healthUrl(this.baseUrl), {
        method: "GET",
        includeAuth: false
      });
      if (!response.ok) {
        return { ok: false, message: `HTTP ${response.status}` };
      }
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : "WEKNORA_HEALTH_FAILED"
      };
    }
  }

  async retrieve(
    query: KnowledgeQuery,
    _context: RetrievalContext
  ): Promise<KnowledgeRetrievalResult> {
    const knowledgeBaseIds = assertKnowledgeBases(this.config.knowledgeBaseIds);
    const resourceUrls = this.config.resourceUrls ?? "handle";
    const endpoint =
      `${this.baseUrl}/knowledge-search?resource_urls=${encodeURIComponent(resourceUrls)}`;

    const response = await this.request(endpoint, {
      method: "POST",
      includeAuth: true,
      body: JSON.stringify({
        query: query.text,
        knowledge_base_ids: knowledgeBaseIds
      })
    });

    if (!response.ok) {
      throw new Error(`WEKNORA_HTTP_${response.status}`);
    }

    const payload = (await response.json()) as WeKnoraSearchResponse;
    const rows = Array.isArray(payload.data) ? payload.data : [];
    const limit =
      typeof query.topK === "number" && query.topK > 0
        ? Math.floor(query.topK)
        : rows.length;

    const retrievedAt = new Date().toISOString();
    const items = rows.slice(0, limit).map((row) =>
      this.toRetrievalItem(row, retrievedAt)
    );

    return {
      providerId: this.providerId,
      items
    };
  }

  private toRetrievalItem(
    row: WeKnoraSearchChunk,
    retrievedAt: string
  ): KnowledgeRetrievalItem {
    const sourceId =
      row.knowledge_id ??
      row.knowledge_base_id ??
      row.id ??
      "weknora-unknown-source";

    const locator =
      row.knowledge_filename ??
      row.knowledge_title ??
      row.id;

    const evidence: EvidenceReference = {
      sourceId,
      providerId: this.providerId,
      ...(locator ? { locator } : {}),
      retrievedAt
    };

    return {
      content: row.content ?? "",
      ...(typeof row.score === "number" ? { score: row.score } : {}),
      evidence: [evidence]
    };
  }

  private async request(
    url: string,
    options: {
      readonly method: "GET" | "POST";
      readonly includeAuth: boolean;
      readonly body?: string;
    }
  ): Promise<Response> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const headers = new Headers();
      if (options.method === "POST") {
        headers.set("Content-Type", "application/json");
      }
      if (options.includeAuth && this.config.apiKey) {
        headers.set("X-API-Key", this.config.apiKey);
      }
      if (options.includeAuth && this.config.tenantId) {
        headers.set("X-Tenant-ID", this.config.tenantId);
      }

      return await this.fetchImpl(url, {
        method: options.method,
        headers,
        ...(options.body ? { body: options.body } : {}),
        signal: controller.signal
      });
    } finally {
      clearTimeout(timeout);
    }
  }
}

export function weKnoraConfigFromEnv(
  env: Readonly<Record<string, string | undefined>>
): WeKnoraHttpConfig {
  const knowledgeBaseIds = (env.WEKNORA_KNOWLEDGE_BASE_IDS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);

  const timeout = Number(env.WEKNORA_REQUEST_TIMEOUT_MS ?? "30000");

  return {
    baseUrl: env.WEKNORA_BASE_URL,
    apiKey: env.WEKNORA_API_KEY,
    tenantId: env.WEKNORA_TENANT_ID,
    knowledgeBaseIds,
    resourceUrls:
      env.WEKNORA_RESOURCE_URLS === "public" ? "public" : "handle",
    requestTimeoutMs:
      Number.isFinite(timeout) && timeout > 0 ? timeout : 30_000,
    providerId: env.WEKNORA_PROVIDER_ID ?? "weknora"
  };
}
