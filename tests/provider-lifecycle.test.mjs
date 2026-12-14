import assert from "node:assert/strict";
import test from "node:test";
import { ProviderLifecycleSupervisor } from "../dist/index.js";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("lifecycle auto-wakes stopped provider and auto-stops only its own wake", async () => {
  let state = "stopped";
  let healthy = false;
  let starts = 0;
  let stops = 0;
  const controller = {
    async status() { return state; },
    async start() { starts += 1; state = "running"; healthy = true; },
    async stop() { stops += 1; state = "stopped"; healthy = false; }
  };
  const lifecycle = new ProviderLifecycleSupervisor(
    controller,
    async () => healthy,
    { startupTimeoutMs: 100, pollIntervalMs: 2, idleStopMs: 15 }
  );
  const value = await lifecycle.withReady(async () => "ok");
  assert.equal(value, "ok");
  assert.equal(starts, 1);
  await wait(35);
  assert.equal(stops, 1);
  lifecycle.dispose();
});

test("lifecycle does not auto-stop a provider that was already running", async () => {
  let stops = 0;
  const lifecycle = new ProviderLifecycleSupervisor(
    {
      async status() { return "running"; },
      async start() { throw new Error("should not start"); },
      async stop() { stops += 1; }
    },
    async () => true,
    { idleStopMs: 10 }
  );
  await lifecycle.withReady(async () => undefined);
  await wait(25);
  assert.equal(stops, 0);
  lifecycle.dispose();
});

test("lifecycle fails closed when provider never becomes healthy", async () => {
  const lifecycle = new ProviderLifecycleSupervisor(
    {
      async status() { return "stopped"; },
      async start() {},
      async stop() {}
    },
    async () => false,
    { startupTimeoutMs: 15, pollIntervalMs: 2, idleStopMs: 1000 }
  );
  await assert.rejects(
    () => lifecycle.withReady(async () => "never"),
    /KNOWLEDGE_PROVIDER_UNAVAILABLE:startup-timeout/
  );
  lifecycle.dispose();
});
