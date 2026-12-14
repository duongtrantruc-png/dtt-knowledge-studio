import assert from "node:assert/strict";
import test from "node:test";

import {
  WeKnoraHttpTransport,
  weKnoraConfigFromEnv
} from "../dist/index.js";

test("WeKnora HTTP transport maps official knowledge-search response to DTT evidence", async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(
      JSON.stringify({
        success: true,
        data: [
          {
            id: "chunk-1",
            content: "DTT evidence payload",
            score: 0.93,
            knowledge_id: "knowledge-1",
            knowledge_title: "Architecture"
          }
        ]
      }),
      {
        status: 200,
        headers: { "content-type": "application/json" }
      }
    );
  };

  const transport = new WeKnoraHttpTransport(
    {
      baseUrl: "http://localhost:8080",
      apiKey: "runtime-only-test-key",
      knowledgeBaseIds: ["kb-1"],
      requestTimeoutMs: 1000
    },
    fakeFetch
  );

  const result = await transport.retrieve(
    { text: "DTT", topK: 1 },
    { actorId: "founder" }
  );

  assert.equal(result.providerId, "weknora");
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].content, "DTT evidence payload");
  assert.equal(result.items[0].score, 0.93);
  assert.equal(result.items[0].evidence[0].sourceId, "knowledge-1");
  assert.equal(result.items[0].evidence[0].providerId, "weknora");
  assert.equal(result.items[0].evidence[0].locator, "Architecture");

  assert.equal(
    calls[0].url,
    "http://localhost:8080/api/v1/knowledge-search?resource_urls=handle"
  );
  assert.equal(calls[0].init.headers.get("X-API-Key"), "runtime-only-test-key");
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    query: "DTT",
    knowledge_base_ids: ["kb-1"]
  });
});

test("WeKnora health uses unauthenticated root /health", async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify({ status: "ok" }), { status: 200 });
  };

  const transport = new WeKnoraHttpTransport(
    {
      baseUrl: "http://localhost:8080/api/v1",
      apiKey: "must-not-be-sent",
      knowledgeBaseIds: ["kb-1"]
    },
    fakeFetch
  );

  const health = await transport.health();
  assert.equal(health.ok, true);
  assert.equal(calls[0].url, "http://localhost:8080/health");
  assert.equal(calls[0].init.headers.get("X-API-Key"), null);
});

test("WeKnora transport fails closed when no knowledge base scope is configured", async () => {
  const transport = new WeKnoraHttpTransport(
    { knowledgeBaseIds: [] },
    async () => {
      throw new Error("fetch should not execute");
    }
  );

  await assert.rejects(
    () => transport.retrieve({ text: "DTT" }, { actorId: "founder" }),
    /WEKNORA_KNOWLEDGE_BASE_REQUIRED/
  );
});

test("environment mapping keeps secrets runtime-only", () => {
  const config = weKnoraConfigFromEnv({
    WEKNORA_BASE_URL: "http://127.0.0.1:8080",
    WEKNORA_API_KEY: "in-memory-only",
    WEKNORA_KNOWLEDGE_BASE_IDS: "kb-a,kb-b",
    WEKNORA_RESOURCE_URLS: "public"
  });

  assert.equal(config.baseUrl, "http://127.0.0.1:8080");
  assert.equal(config.apiKey, "in-memory-only");
  assert.deepEqual(config.knowledgeBaseIds, ["kb-a", "kb-b"]);
  assert.equal(config.resourceUrls, "public");
});
