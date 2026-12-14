# DTT Knowledge Studio

A TypeScript knowledge-engine foundation with replaceable provider adapters,
explicit permission boundaries, and provenance-aware retrieval. The engine owns
its contracts — provider registry, source registry, retrieval authorization,
evidence references, and health/status surfaces — while concrete knowledge
providers sit behind those contracts and can be swapped without changing
callers.

## What is inside

- `src/contracts/` — provider, source, permission, evidence, and query contracts.
- `src/engine/` — the retrieval service boundary that enforces permissions and
  maps provider results back into evidence-carrying responses.
- `src/registry/` — provider registration and lookup.
- `src/providers/weknora/` — an optional WeKnora adapter and HTTP transport.
  WeKnora is one replaceable provider, not a source of truth.
- `src/routing/`, `src/gateway/`, `src/runtime/` — request routing, a local
  gateway service, and provider lifecycle management (health-gated startup,
  fail-closed retrieval: provider failure returns an error, never a fabricated
  answer).
- `src/skills/` — a governed skill hub: catalog, provenance, control plane, and
  an HTTP control surface with CSRF protection.
- `src/api-intelligence/` — a capability registry/resolver layer for external
  APIs with audit gates, readiness checks, and secret-redaction safeguards.
- `web/` — a static skill-manager UI surface.
- `scripts/` — a local knowledge gateway and a small embedding service.
- `tests/` — self-contained tests; no external service is required.

## Quick start

Requires Node.js 20 or newer.

```bash
npm install
npm run typecheck
npm test
npm run build
```

## Configuration

Provider credentials are runtime-only and are never stored in this repository.
Copy the variable names below into your own environment with your own values:

```bash
WEKNORA_BASE_URL=http://localhost:8080/api/v1
WEKNORA_API_KEY=replace-with-your-own-key
WEKNORA_TENANT_ID=your-tenant-id
WEKNORA_KNOWLEDGE_BASE_IDS=kb-id-1,kb-id-2
WEKNORA_RESOURCE_URLS=handle
WEKNORA_REQUEST_TIMEOUT_MS=30000
KNOWLEDGE_GATEWAY_PORT=8787
EMBEDDING_PORT=11435
```

Run the local gateway and embedding service:

```bash
npm run gateway:start
npm run embedding:start
```

## Design principles

- **Contracts first.** Callers depend on engine contracts, never on a specific
  provider's API or data model.
- **Fail closed.** Retrieval or provider-startup failure surfaces as an error;
  the engine does not invent knowledge answers.
- **Provenance everywhere.** Results carry evidence references so answers can be
  traced back to their sources.
- **Secrets stay out.** API keys are injected at runtime through environment
  variables; tests use clearly marked fixture values only.
- **Immutable sources.** External master sources are modeled as read-only
  (`mutableByKnowledgeEngine: false`) and are never written to by the engine.

## License

MIT — see [LICENSE](LICENSE).
