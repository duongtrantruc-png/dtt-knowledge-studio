export type KnowledgeRouteMode = "auto" | "always" | "never";

export interface KnowledgeRouteRequest {
  readonly text: string;
  readonly providerId?: string;
  readonly purpose?: string;
  readonly mode?: KnowledgeRouteMode;
}

export interface KnowledgeRouteDecision {
  readonly shouldRetrieve: boolean;
  readonly providerId?: string;
  readonly reason: string;
  readonly confidence: "high" | "medium" | "none";
}

const strongSignals = [
  /\b(spec|docs?|document|documentation|evidence|provenance|knowledge base|knowledge|policy|architecture|baseline)\b/i,
  /\b(previously decided|earlier decision|according to (?:the )?(?:docs?|spec|policy)|what (?:did|had) we (?:decide|lock|agree))\b/i,
  /(đã chốt|đã khóa|trước đây|trước đó|tài liệu|nguồn|bằng chứng|kiến trúc|quy định|theo dtt|đã làm|đã quyết định)/i,
  /(tra cứu|tìm lại|nhớ lại|đối chiếu|kiểm tra tài liệu|knowledge base)/i
];

const weakSignals = [
  /\b(dtt|executor|agent|runtime|provider|contract|framework|volume|institute)\b/i,
  /(hệ thống|thiết kế|nghiên cứu|quy trình|tiêu chuẩn|chuẩn|phiên bản)/i
];

export class KnowledgeRouter {
  constructor(private readonly defaultProviderId = "weknora") {}

  decide(request: KnowledgeRouteRequest): KnowledgeRouteDecision {
    const mode = request.mode ?? "auto";
    const text = request.text.trim();

    if (!text) {
      return {
        shouldRetrieve: false,
        reason: "empty-query",
        confidence: "none"
      };
    }

    if (mode === "never") {
      return {
        shouldRetrieve: false,
        reason: "route-mode-never",
        confidence: "none"
      };
    }

    const providerId = request.providerId?.trim() || this.defaultProviderId;

    if (mode === "always" || request.providerId?.trim()) {
      return {
        shouldRetrieve: true,
        providerId,
        reason: mode === "always" ? "route-mode-always" : "explicit-provider",
        confidence: "high"
      };
    }

    // Purpose is execution metadata, not evidence of user knowledge intent.
    // AUTO routing must classify the user text only; explicit retrieval uses mode="always".
    const haystack = text;
    if (strongSignals.some((pattern) => pattern.test(haystack))) {
      return {
        shouldRetrieve: true,
        providerId,
        reason: "knowledge-intent-strong",
        confidence: "high"
      };
    }

    const weakCount = weakSignals.reduce(
      (count, pattern) => count + (pattern.test(haystack) ? 1 : 0),
      0
    );
    if (weakCount >= 2) {
      return {
        shouldRetrieve: true,
        providerId,
        reason: "knowledge-intent-combined",
        confidence: "medium"
      };
    }

    return {
      shouldRetrieve: false,
      reason: "no-knowledge-intent",
      confidence: "none"
    };
  }
}
