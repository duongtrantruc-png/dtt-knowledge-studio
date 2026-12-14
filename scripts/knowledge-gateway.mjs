import { createServer } from "node:http";
import { execFile, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { promisify } from "node:util";

import {
  KnowledgeEngine,
  createDttSharedSkillHub,
  FounderAuthority,
  loadFounderAuthority,
  connectSkillGovernance,
  SkillControlPlane,
  createSkillControlHandler,
  KnowledgeGatewayService,
  KnowledgeRouter,
  ManagedKnowledgeProvider,
  ProviderLifecycleSupervisor,
  ProviderRegistry,
  ReadOnlyKnowledgePermissionPolicy,
  WeKnoraAdapter,
  WeKnoraHttpTransport,
  getKnowledgeEngineStatus,
  weKnoraConfigFromEnv
} from "../dist/index.js";

const execFileAsync = promisify(execFile);
const env = { ...process.env };
const configPath = env.DTT_KNOWLEDGE_CONFIG_FILE?.trim() || resolve(process.cwd(), "runtime", "knowledge-gateway.config.json");
try {
  const fileConfig = JSON.parse(readFileSync(configPath, "utf8"));
  for (const [key, value] of Object.entries(fileConfig)) {
    if (env[key] === undefined && typeof value === "string" && value.trim()) env[key] = value;
  }
} catch (error) {
  if (error?.code !== "ENOENT") throw new Error(`DTT_KNOWLEDGE_CONFIG_FILE_READ_FAILED:${error instanceof Error ? error.message : "unknown"}`);
}

function numberEnv(name, fallback) {
  const value = Number(env[name] ?? "");
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function readOptionalSecret(valueName, fileName) {
  const direct = env[valueName]?.trim();
  if (direct) return direct;
  const path = env[fileName]?.trim();
  if (!path) return undefined;
  try {
    const value = readFileSync(path, "utf8").trim();
    return value || undefined;
  } catch (error) {
    throw new Error(`${fileName}_READ_FAILED:${error instanceof Error ? error.message : "unknown"}`);
  }
}

const apiKey = readOptionalSecret("WEKNORA_API_KEY", "WEKNORA_API_KEY_FILE");
if (apiKey) env.WEKNORA_API_KEY = apiKey;
const gatewayToken = readOptionalSecret("DTT_KNOWLEDGE_GATEWAY_TOKEN", "DTT_KNOWLEDGE_GATEWAY_TOKEN_FILE");
const host = env.DTT_KNOWLEDGE_GATEWAY_HOST?.trim() || "127.0.0.1";
const port = numberEnv("KNOWLEDGE_GATEWAY_PORT", 8787);
const containerName = env.WEKNORA_DOCKER_CONTAINER?.trim() || "";
const idleStopMs = numberEnv("DTT_KNOWLEDGE_IDLE_STOP_MS", 15 * 60_000);
const gatewayIdleStopMs = numberEnv("DTT_KNOWLEDGE_GATEWAY_IDLE_STOP_MS", 15 * 60_000);
const startupTimeoutMs = numberEnv("DTT_KNOWLEDGE_STARTUP_TIMEOUT_MS", 120_000);
const pollIntervalMs = numberEnv("DTT_KNOWLEDGE_POLL_INTERVAL_MS", 1_000);

if (host !== "127.0.0.1" && host !== "::1" && !gatewayToken) {
  throw new Error("KNOWLEDGE_GATEWAY_REMOTE_BIND_REQUIRES_TOKEN");
}

let embeddingChild;
let embeddingStartedByGateway = false;

async function embeddingHealthy() {
  try {
    const response = await fetch("http://127.0.0.1:11435/api/version", { signal: AbortSignal.timeout(2_000) });
    return response.ok;
  } catch {
    return false;
  }
}

async function ensureEmbedding() {
  if (await embeddingHealthy()) return;
  if (!embeddingChild || embeddingChild.exitCode !== null) {
    embeddingChild = spawn(process.execPath, [resolve(process.cwd(), "scripts", "embedding-service.mjs")], {
      cwd: process.cwd(),
      stdio: "inherit",
      windowsHide: false,
      env
    });
    embeddingStartedByGateway = true;
  }
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (await embeddingHealthy()) return;
    await new Promise((resolveWait) => setTimeout(resolveWait, 500));
  }
  throw new Error("KNOWLEDGE_EMBEDDING_UNAVAILABLE:startup-timeout");
}

async function stopOwnedEmbedding() {
  if (!embeddingStartedByGateway || !embeddingChild) return;
  const child = embeddingChild;
  embeddingStartedByGateway = false;
  embeddingChild = undefined;
  if (child.exitCode !== null) return;
  await new Promise((resolveStop) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(forceTimer);
      resolveStop();
    };
    child.once("exit", done);
    child.kill("SIGTERM");
    const forceTimer = setTimeout(() => {
      if (child.exitCode === null) child.kill("SIGKILL");
      done();
    }, 3_000);
  });
}
class DockerContainerController {
  constructor(name) { this.name = name; }
  async status() {
    try {
      const { stdout } = await execFileAsync("docker", ["inspect", "-f", "{{.State.Running}}", this.name], { windowsHide: true, timeout: 10_000 });
      return stdout.trim() === "true" ? "running" : "stopped";
    } catch { return "unknown"; }
  }
  async start() {
    await execFileAsync("docker", ["start", this.name], { windowsHide: true, timeout: 30_000 });
  }
  async stop() {
    await execFileAsync("docker", ["stop", "-t", "10", this.name], { windowsHide: true, timeout: 30_000 });
    await stopOwnedEmbedding();
  }
}

const weKnoraConfig = weKnoraConfigFromEnv(env);
const transport = new WeKnoraHttpTransport(weKnoraConfig);
const adapter = new WeKnoraAdapter(
  {
    enabled: true,
    providerId: weKnoraConfig.providerId ?? "weknora",
    baseUrl: weKnoraConfig.baseUrl
  },
  transport
);
const controller = new DockerContainerController(containerName);
const lifecycle = new ProviderLifecycleSupervisor(
  controller,
  async () => {
    await ensureEmbedding();
    return (await transport.health()).ok;
  },
  {
    startupTimeoutMs,
    pollIntervalMs,
    idleStopMs,
    autoStop: env.DTT_KNOWLEDGE_AUTO_STOP !== "0",
    autoStopOnlyIfStartedBySupervisor: true
  }
);
const managedProvider = new ManagedKnowledgeProvider(adapter, lifecycle);
const registry = new ProviderRegistry();
registry.register(managedProvider);
const engine = new KnowledgeEngine(registry, new ReadOnlyKnowledgePermissionPolicy());
const router = new KnowledgeRouter(managedProvider.id);
const gateway = new KnowledgeGatewayService(router, engine);

function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    "cache-control": "no-store"
  });
  res.end(body);
}

function isAuthorized(req) {
  if (!gatewayToken) return true;
  return req.headers.authorization === `Bearer ${gatewayToken}`;
}

async function loadRemoteFounderAuthority(urlText) {
  if (!urlText) return undefined;
  try {
    const url = new URL(urlText);
    if (url.protocol !== "https:" || url.username || url.password || url.hash) return undefined;
    const response = await fetch(url, {
      method: "GET",
      headers: { accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(4000)
    });
    if (!response.ok) return undefined;
    const body = await response.json();
    if (!body || typeof body !== "object" || body.actor !== "DTT_FOUNDER_AUTHORITY" ||
        body.algorithm !== "Ed25519" || typeof body.publicKeyPem !== "string" ||
        typeof body.fingerprint !== "string" || !/^sha256:[a-f0-9]{64}$/.test(body.fingerprint)) return undefined;
    return new FounderAuthority({ actor: body.actor, publicKeyPem: body.publicKeyPem });
  } catch {
    return undefined;
  }
}

// External issuer pin only; missing/invalid configuration keeps approval unavailable.
let founderAuthority = loadFounderAuthority(env.DTT_SKILL_FOUNDER_CONFIG_FILE);
if (!founderAuthority && env.DTT_SKILL_FOUNDER_PUBLIC_KEY_URL) {
  founderAuthority = await loadRemoteFounderAuthority(env.DTT_SKILL_FOUNDER_PUBLIC_KEY_URL);
}
const sharedSkillHub = createDttSharedSkillHub(founderAuthority?.verify);
const skillGovernance = connectSkillGovernance(sharedSkillHub,
  env.DTT_SKILL_GOVERNANCE_DB || resolve(process.cwd(), "runtime", "skill-governance.sqlite"), founderAuthority?.verifyRecovered);
const skillControlOrigins = (env.DTT_SKILL_CONTROL_ORIGINS || "").split(",").map(value => value.trim()).filter(Boolean);
const skillControlHandler = createSkillControlHandler(
  new SkillControlPlane(
    sharedSkillHub,
    founderAuthority ? ((review, authorityProof) => authorityProof
      ? founderAuthority.approveProof(review, authorityProof)
      : founderAuthority.approve(review)) : undefined,
    skillGovernance.status
  ),
  isAuthorized,
  { trustedOrigins: skillControlOrigins }
);
process.on("exit", () => skillGovernance.close());

async function readJson(req) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > 1_048_576) throw new Error("REQUEST_TOO_LARGE");
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? JSON.parse(text) : {};
}

let gatewayIdleTimer;

function cancelGatewayIdleShutdown() {
  if (gatewayIdleTimer) {
    clearTimeout(gatewayIdleTimer);
    gatewayIdleTimer = undefined;
  }
}

function scheduleGatewayIdleShutdown() {
  cancelGatewayIdleShutdown();
  gatewayIdleTimer = setTimeout(async () => {
    try {
      const runtime = await lifecycle.status();
      if (runtime.activeRequests > 0) {
        scheduleGatewayIdleShutdown();
        return;
      }
      lifecycle.dispose();
      await stopOwnedEmbedding();
      server.close(() => process.exit(0));
    } catch (error) {
      console.error(`[DTT Knowledge Gateway] idle shutdown failed: ${error instanceof Error ? error.message : "unknown"}`);
      scheduleGatewayIdleShutdown();
    }
  }, gatewayIdleStopMs);
}
function normalizeRequest(body) {
  if (!body || typeof body !== "object") throw new Error("INVALID_REQUEST");
  if (typeof body.text !== "string") throw new Error("TEXT_REQUIRED");
  if (typeof body.actorId !== "string") throw new Error("ACTOR_ID_REQUIRED");
  return {
    text: body.text,
    actorId: body.actorId,
    ...(typeof body.purpose === "string" ? { purpose: body.purpose } : {}),
    ...(typeof body.providerId === "string" ? { providerId: body.providerId } : {}),
    ...(body.mode === "auto" || body.mode === "always" || body.mode === "never" ? { mode: body.mode } : {}),
    ...(typeof body.topK === "number" ? { topK: body.topK } : {}),
    ...(body.filters && typeof body.filters === "object" ? { filters: body.filters } : {})
  };
}

const server = createServer(async (req, res) => {
  try {
    if (await skillControlHandler(req, res)) return;
    const url = new URL(req.url ?? "/", `http://${host}:${port}`);

    if (req.method === "GET" && url.pathname === "/health") {
      const [knowledge, runtime] = await Promise.all([
        getKnowledgeEngineStatus(registry),
        lifecycle.status()
      ]);
      return json(res, 200, {
        service: "knowledge-gateway",
        status: "ok",
        knowledge,
        runtime,
        autoRouting: true,
        provider: managedProvider.id
      });
    }

    if (!isAuthorized(req)) {
      return json(res, 401, { error: "UNAUTHORIZED" });
    }

    if (req.method === "POST" && url.pathname === "/v1/resolve") {
      cancelGatewayIdleShutdown();
      try {
        const body = normalizeRequest(await readJson(req));
        const result = await gateway.resolve(body);
        return json(res, 200, result);
      } finally {
        scheduleGatewayIdleShutdown();
      }
    }

    if (req.method === "POST" && url.pathname === "/v1/retrieve") {
      cancelGatewayIdleShutdown();
      try {
        const body = normalizeRequest(await readJson(req));
        const { mode: _mode, ...forced } = body;
        const result = await gateway.retrieve(forced);
        return json(res, 200, result);
      } finally {
        scheduleGatewayIdleShutdown();
      }
    }

    if (req.method === "GET" && url.pathname === "/v1/runtime") {
      return json(res, 200, await lifecycle.status());
    }

    return json(res, 404, { error: "NOT_FOUND" });
  } catch (error) {
    const message = error instanceof Error ? error.message : "UNKNOWN_ERROR";
    const status = message === "REQUEST_TOO_LARGE" ? 413 : 503;
    return json(res, status, {
      error: message.startsWith("KNOWLEDGE_PROVIDER_")
        ? message
        : `KNOWLEDGE_GATEWAY_FAILED:${message}`
    });
  }
});

server.listen(port, host, () => {
  console.log(`[DTT Knowledge Gateway] http://${host}:${port} | auto-route=ON | provider=${managedProvider.id} | idle-stop-ms=${idleStopMs}`);
  scheduleGatewayIdleShutdown();
});

function shutdown() {
  cancelGatewayIdleShutdown();
  lifecycle.dispose();
  void stopOwnedEmbedding().finally(() => server.close(() => process.exit(0)));
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
