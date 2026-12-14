import assert from "node:assert/strict";
import test from "node:test";
import {
  KnowledgeEngine,
  KnowledgeGatewayService,
  KnowledgeRouter,
  ProviderRegistry,
  ReadOnlyKnowledgePermissionPolicy
} from "../dist/index.js";

function fixture() {
  let calls = 0;
  const provider = {
    id: "weknora",
    kind: "weknora",
    async health() { return { providerId: "weknora", kind: "weknora", availability: "ready" }; },
    async retrieve(query) {
      calls += 1;
      return {
        providerId: "weknora",
        items: [{ content: query.text, evidence: [{ sourceId: "fixture", providerId: "weknora", retrievedAt: new Date().toISOString() }] }]
      };
    }
  };
  const registry = new ProviderRegistry();
  registry.register(provider);
  const engine = new KnowledgeEngine(registry, new ReadOnlyKnowledgePermissionPolicy());
  return { gateway: new KnowledgeGatewayService(new KnowledgeRouter(), engine), getCalls: () => calls };
}

test("gateway auto mode skips ordinary prompt without invoking provider", async () => {
  const { gateway, getCalls } = fixture();
  const result = await gateway.resolve({ text: "hello", actorId: "founder" });
  assert.equal(result.decision, "skipped");
  assert.equal(getCalls(), 0);
});

test("gateway auto mode retrieves DTT knowledge prompt", async () => {
  const { gateway, getCalls } = fixture();
  const result = await gateway.resolve({ text: "Tài liệu DTT đã chốt kiến trúc nào?", actorId: "founder" });
  assert.equal(result.decision, "retrieved");
  assert.equal(result.result.providerId, "weknora");
  assert.equal(getCalls(), 1);
});

test("gateway retrieve endpoint contract forces retrieval", async () => {
  const { gateway, getCalls } = fixture();
  const result = await gateway.retrieve({ text: "hello", actorId: "founder" });
  assert.equal(result.decision, "retrieved");
  assert.equal(getCalls(), 1);
});
