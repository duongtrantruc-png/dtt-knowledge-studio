import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { SkillControlError, SkillControlPlane } from "./skill-control-plane.js";
import type { SkillControlAction } from "./skill-control-plane.js";

const assetRoot = new URL("../../web/", import.meta.url);
const assets: Record<string, [string, string]> = {
  "/skills": ["skills.html", "text/html"], "/skills/": ["skills.html", "text/html"],
  "/skills/app.js": ["skills.js", "text/javascript"], "/skills/style.css": ["skills.css", "text/css"],
  "/skills/icon.svg": ["icon.svg", "image/svg+xml"]
};
const securityHeaders = {
  "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
  "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "cross-origin-resource-policy": "same-origin"
};

export interface SkillControlHttpOptions {
  /** Exact HTTPS origins allowed to control the loopback API from the local browser. */
  trustedOrigins?: string[];
}

function corsHeaders(req: IncomingMessage, trustedOrigins: Set<string>): Record<string, string> {
  const origin = req.headers.origin;
  if (!origin || !trustedOrigins.has(origin)) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "GET,POST,OPTIONS",
    "access-control-allow-headers": "authorization,content-type,x-dtt-csrf",
    "access-control-allow-private-network": "true",
    "vary": "Origin"
  };
}
function json(res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}) {
  res.writeHead(status, { ...securityHeaders, ...extra, "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}
function equal(a: string, b: string) {
  const aa = Buffer.from(a), bb = Buffer.from(b);
  return aa.length === bb.length && timingSafeEqual(aa, bb);
}
function loopbackHost(hostHeader?: string): boolean {
  try {
    const hostname = new URL(`http://${hostHeader ?? "invalid"}`).hostname;
    return ["127.0.0.1", "localhost", "[::1]"].includes(hostname);
  } catch {
    return false;
  }
}

/**
 * Mounted in the existing loopback Knowledge Gateway.
 * Cross-origin API access is allowed only for explicitly pinned browser origins.
 * The service never binds remotely and never accepts browser-supplied Founder evidence.
 */
export function createSkillControlHandler(
  plane: SkillControlPlane,
  authorize: (req: IncomingMessage) => boolean = () => true,
  options: SkillControlHttpOptions = {}
) {
  const csrfToken = randomBytes(32).toString("hex");
  const trustedOrigins = new Set(
    (options.trustedOrigins ?? []).filter(origin => /^https:\/\/[A-Za-z0-9.-]+(?::\d+)?$/.test(origin))
  );

  return async (req: IncomingMessage, res: ServerResponse): Promise<boolean> => {
    const path = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    const apiRequest = path.startsWith("/skills/api/");
    if (!assets[path] && !apiRequest) return false;

    const cors = corsHeaders(req, trustedOrigins);
    try {
      const address = req.socket.remoteAddress;
      if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(address ?? "") || !loopbackHost(req.headers.host)) {
        throw new SkillControlError("LOCAL_CONTROL_PLANE_ONLY", 403);
      }

      const origin = req.headers.origin;
      const localOrigin = !origin || origin === `http://${req.headers.host}`;
      const trustedApiOrigin = !!origin && apiRequest && trustedOrigins.has(origin);
      const safeDocumentNavigation = !!assets[path] && req.method === "GET" &&
        req.headers["sec-fetch-mode"] === "navigate" && req.headers["sec-fetch-dest"] === "document";
      if (!localOrigin && !trustedApiOrigin && !safeDocumentNavigation) {
        throw new SkillControlError("ORIGIN_DENIED", 403);
      }
      if (req.headers["sec-fetch-site"] === "cross-site" && !trustedApiOrigin && !safeDocumentNavigation) {
        throw new SkillControlError("CROSS_SITE_REQUEST_DENIED", 403);
      }

      if (req.method === "OPTIONS" && apiRequest && trustedApiOrigin) {
        res.writeHead(204, { ...securityHeaders, ...cors });
        res.end();
        return true;
      }

      if (assets[path] && req.method === "GET") {
        const [file, type] = assets[path];
        res.writeHead(200, { ...securityHeaders, "content-type": `${type}; charset=utf-8` });
        res.end(await readFile(new URL(file, assetRoot)));
        return true;
      }

      if (!authorize(req)) throw new SkillControlError("UNAUTHORIZED", 401);

      if (req.method === "GET" && path === "/skills/api/state") {
        json(res, 200, { ...plane.snapshot(), csrfToken }, cors);
        return true;
      }

      if (req.method === "POST" && path === "/skills/api/action") {
        if (!equal(String(req.headers["x-dtt-csrf"] ?? ""), csrfToken)) throw new SkillControlError("CSRF_DENIED", 403);
        if (!req.headers["content-type"]?.startsWith("application/json")) throw new SkillControlError("JSON_REQUIRED", 415);

        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > 16384) throw new SkillControlError("REQUEST_TOO_LARGE", 413);
          chunks.push(Buffer.from(chunk));
        }

        let body: Record<string, unknown>;
        try {
          body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        } catch {
          throw new SkillControlError("INVALID_JSON", 400);
        }

        if (!body || typeof body !== "object" || Array.isArray(body) ||
            Object.keys(body).some(k => !["id", "action", "expectedState", "confirmed", "authorityProof"].includes(k)) ||
            typeof body.id !== "string" || typeof body.expectedState !== "string" ||
            !["scan", "verify", "approve", "activate", "disable", "enable", "revoke"].includes(String(body.action)) ||
            (body.confirmed !== undefined && typeof body.confirmed !== "boolean") ||
            (body.authorityProof !== undefined &&
              (body.action !== "approve" || typeof body.authorityProof !== "string" || body.authorityProof.length === 0 || body.authorityProof.length > 8192))) {
          throw new SkillControlError("INVALID_ACTION_REQUEST", 400);
        }

        const result = await plane.perform(
          body.id,
          body.action as SkillControlAction,
          body.expectedState,
          body.confirmed === true,
          body.authorityProof as string | undefined
        );
        json(res, 200, { ...result, csrfToken }, cors);
        return true;
      }

      json(res, 404, { error: "NOT_FOUND" }, cors);
    } catch (error) {
      const code = error instanceof Error ? error.message : "CONTROL_PLANE_FAILED";
      json(
        res,
        error instanceof SkillControlError ? error.status : code.startsWith("SKILL_") ? 409 : 500,
        { error: code },
        cors
      );
    }
    return true;
  };
}
