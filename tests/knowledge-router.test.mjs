import assert from "node:assert/strict";
import test from "node:test";
import { KnowledgeRouter } from "../dist/index.js";

test("auto router retrieves for documented DTT knowledge intent", () => {
  const router = new KnowledgeRouter();
  const d = router.decide({ text: "Spec Executor Standard P2.2 đã chốt thế nào?" });
  assert.equal(d.shouldRetrieve, true);
  assert.equal(d.providerId, "weknora");
  assert.equal(d.confidence, "high");
});

test("auto router skips ordinary prompts without knowledge intent", () => {
  const router = new KnowledgeRouter();
  const d = router.decide({ text: "2 + 2 bằng bao nhiêu?" });
  assert.equal(d.shouldRetrieve, false);
  assert.equal(d.reason, "no-knowledge-intent");
});

test("route mode always and never are deterministic", () => {
  const router = new KnowledgeRouter();
  assert.equal(router.decide({ text: "hello", mode: "always" }).shouldRetrieve, true);
  assert.equal(router.decide({ text: "spec DTT", mode: "never" }).shouldRetrieve, false);
});

test("purpose metadata does not force auto retrieval", () => {
  const router = new KnowledgeRouter();
  const d = router.decide({ text: "2 + 2 equals what?", purpose: "answer-with-evidence", mode: "auto" });
  assert.equal(d.shouldRetrieve, false);
  assert.equal(d.reason, "no-knowledge-intent");
});
test("technical history wording does not trigger knowledge", () => {
  const router = new KnowledgeRouter();
  const d = router.decide({ text: "Fix SESSION_EVENT_CONFLICT in existing session state without deleting history", purpose: "answer-with-evidence", mode: "auto" });
  assert.equal(d.shouldRetrieve, false);
  assert.equal(d.reason, "no-knowledge-intent");
});
