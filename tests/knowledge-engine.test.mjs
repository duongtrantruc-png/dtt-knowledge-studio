import assert from "node:assert/strict";
import test from "node:test";

import {
  DTT_LIBRARY_SOURCE,
  KnowledgeEngine,
  ProviderRegistry,
  ReadOnlyKnowledgePermissionPolicy,
  WeKnoraAdapter,
  getKnowledgeEngineStatus
} from "../dist/index.js";

test("DTT_LIBRARY is modeled as immutable external Master Academic SoT", () => {
  assert.equal(DTT_LIBRARY_SOURCE.authority, "master-academic-sot");
  assert.equal(DTT_LIBRARY_SOURCE.mutableByKnowledgeEngine, false);
});

test("provider registry rejects duplicate provider ids", () => {
  const registry = new ProviderRegistry();
  const provider = new WeKnoraAdapter({ enabled: false });
  registry.register(provider);
  assert.throws(() => registry.register(provider), /KNOWLEDGE_PROVIDER_DUPLICATE/);
});

test("knowledge engine enforces permission contract before retrieval", async () => {
  const registry = new ProviderRegistry();
  registry.register(
    new WeKnoraAdapter(
      { enabled: true },
      {
        async retrieve() {
          return { providerId: "weknora", items: [] };
        }
      }
    )
  );

  const engine = new KnowledgeEngine(
    registry,
    new ReadOnlyKnowledgePermissionPolicy()
  );

  await assert.rejects(
    () => engine.retrieve("weknora", { text: "" }, { actorId: "founder" }),
    /KNOWLEDGE_PERMISSION_DENIED/
  );
});

test("WeKnora remains optional and replaceable behind provider contract", async () => {
  const disabled = new WeKnoraAdapter({ enabled: false });
  const health = await disabled.health();
  assert.equal(health.availability, "disabled");
  await assert.rejects(
    () =>
      disabled.retrieve(
        { text: "architecture" },
        { actorId: "founder", purpose: "research" }
      ),
    /WEKNORA_NOT_CONFIGURED/
  );
});

test("status surface reports registered provider health", async () => {
  const registry = new ProviderRegistry();
  registry.register(new WeKnoraAdapter({ enabled: false }));
  const status = await getKnowledgeEngineStatus(registry);
  assert.equal(status.service, "dtt-knowledge-engine");
  assert.equal(status.status, "ok");
  assert.equal(status.providers.length, 1);
});
