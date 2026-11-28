import { Buffer } from "node:buffer";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { Value } from "typebox/value";
import { ciEvidenceTrace } from "./ci-evidence";
import { INTEGRATION_EVENT_PATH } from "./path";

export const MAX_BRIDGE_BODY = 2 * 1024 * 1024;
const MAX_HOST_BODY = 64_000;
const SIGNED_WINDOW_SECONDS = 300;
const GITHUB_REPOSITORY = /^[\w.-]+\/[\w.-]+$/u;
const TOKEN = /^[\da-f-]{36}\.[\w-]{43}$/iu;
const SIGNATURE = /^sha256=([\da-f]{64})$/u;
const GITHUB_DELIVERY = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/iu;
const COMPLETE_SHA = /^(?:[\da-f]{40}|[\da-f]{64})$/iu;
const WECOM_TYPES = new Set([
  "message.received",
  "document.published",
  "document.revised",
]);
const PR_ACTIONS = new Set([
  "opened",
  "reopened",
  "synchronize",
  "closed",
  "edited",
  "ready_for_review",
  "converted_to_draft",
]);

interface BridgeScope {
  name: string;
  externalProjectKey: string;
  signingSecret: string;
  integrationToken: string;
}

export type BridgeRoute =
  | (BridgeScope & {
      kind: "github" | "github-ci";
      repository: string;
      githubRepositoryId?: number;
    })
  | (BridgeScope & { kind: "wecom" })
  | (BridgeScope & {
      kind: "ci";
      repositoryId: string;
      checkIds: readonly string[];
    });

interface Envelope {
  eventId: string;
  externalProjectKey: string;
  type: string;
  occurredAt?: number;
  data: Record<string, unknown>;
}

export interface BridgeOptions {
  hostOrigin: string;
  routes: readonly BridgeRoute[];
  now?: () => number;
}

class BridgeError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function record(input: unknown): Record<string, unknown> {
  if (input === null || typeof input !== "object" || Array.isArray(input))
    throw new BridgeError(400, "expected an event object");
  return input as Record<string, unknown>;
}

function text(input: unknown, field: string, length: number): string {
  if (typeof input !== "string" || !input.trim() || input.length > length)
    throw new BridgeError(400, `invalid ${field}`);
  return input.trim();
}

function positive(input: unknown, field: string): number {
  if (typeof input !== "number" || !Number.isSafeInteger(input) || input <= 0)
    throw new BridgeError(400, `invalid ${field}`);
  return input;
}

function sha(input: unknown, field: string): string {
  if (typeof input !== "string" || !COMPLETE_SHA.test(input))
    throw new BridgeError(400, `invalid ${field}`);
  return input.toLowerCase();
}

function authFailure(): never {
  throw new BridgeError(401, "webhook authentication failed");
}

async function readBody(request: Request): Promise<Buffer> {
  if (
    !/^application\/json(?:\s*;.*)?$/iu.test(
      request.headers.get("content-type") ?? "",
    )
  )
    throw new BridgeError(415, "expected application/json");
  if (Number(request.headers.get("content-length")) > MAX_BRIDGE_BODY)
    throw new BridgeError(413, "webhook body is too large");
  const reader = request.body?.getReader();
  if (reader === undefined) throw new BridgeError(400, "webhook body is empty");
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > MAX_BRIDGE_BODY) {
        await reader.cancel();
        throw new BridgeError(413, "webhook body is too large");
      }
      chunks.push(chunk.value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, size);
}

function github(
  route: BridgeRoute,
): route is Extract<BridgeRoute, { repository: string }> {
  return route.kind === "github" || route.kind === "github-ci";
}

function authenticate(
  request: Request,
  route: BridgeRoute,
  bytes: Buffer,
  now: () => number,
): void {
  const digest = createHmac("sha256", route.signingSecret);
  const header = github(route)
    ? "x-hub-signature-256"
    : "x-keeltrail-signature";
  const provided = SIGNATURE.exec(request.headers.get(header) ?? "");
  if (provided?.[1] === undefined) authFailure();
  if (!github(route)) {
    const stamp = request.headers.get("x-keeltrail-timestamp") ?? "";
    if (
      !/^\d{1,13}$/u.test(stamp) ||
      Math.abs(Math.floor(now() / 1000) - Number(stamp)) > SIGNED_WINDOW_SECONDS
    )
      authFailure();
    digest.update(`${stamp}.`);
  }
  if (
    !timingSafeEqual(
      digest.update(bytes).digest(),
      Buffer.from(provided[1], "hex"),
    )
  )
    authFailure();
}

function payloadOf(bytes: Buffer): Record<string, unknown> {
  try {
    return record(
      JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
    );
  } catch {
    throw new BridgeError(400, "webhook body must be valid UTF-8 JSON");
  }
}

function gitChange(payload: Record<string, unknown>, event: string) {
  if (event === "push") {
    const ref = text(payload.ref, "Git ref", 300);
    if (payload.deleted === true || !ref.startsWith("refs/heads/"))
      return undefined;
    return {
      type: "commit.updated",
      data: {
        ref,
        before: sha(payload.before, "previous SHA"),
        commitSha: sha(payload.after, "new SHA"),
        forced: payload.forced === true,
      },
    };
  }
  if (
    event !== "pull_request" ||
    typeof payload.action !== "string" ||
    !PR_ACTIONS.has(payload.action)
  )
    return undefined;
  const pr = record(payload.pull_request);
  const base = record(pr.base);
  const head = record(pr.head);
  return {
    type: "pull_request.updated",
    data: {
      action: payload.action,
      number: positive(payload.number, "PR number"),
      title: text(pr.title, "PR title", 512),
      baseRef: text(base.ref, "PR base ref", 300),
      commitSha: sha(head.sha, "PR head SHA"),
      merged: pr.merged === true,
    },
  };
}

function githubCheck(payload: Record<string, unknown>, event: string) {
  if (
    (event !== "check_run" && event !== "workflow_run") ||
    payload.action !== "completed"
  )
    return undefined;
  const check = record(payload[event]);
  if (check.status !== "completed")
    throw new BridgeError(400, "check has not completed");
  return {
    type: "check.completed",
    data: {
      checkId: positive(check.id, "GitHub check identifier"),
      checkName: text(check.name, "GitHub check name", 512),
      conclusion: text(check.conclusion, "GitHub check conclusion", 64),
      commitSha: sha(check.head_sha, "GitHub check commit"),
      providerEvent: event,
    },
  };
}

function githubEnvelope(
  request: Request,
  route: Extract<BridgeRoute, { repository: string }>,
  bytes: Buffer,
  payload: Record<string, unknown>,
): Envelope | undefined {
  const event = request.headers.get("x-github-event") ?? "";
  if (!GITHUB_DELIVERY.test(request.headers.get("x-github-delivery") ?? ""))
    throw new BridgeError(400, "missing or invalid GitHub delivery ID");
  if (event === "ping") return undefined;
  const repository = record(payload.repository);
  const name = text(repository.full_name, "GitHub repository", 256);
  const repositoryId = positive(repository.id, "GitHub repository ID");
  if (
    name.toLowerCase() !== route.repository.toLowerCase() ||
    (route.githubRepositoryId !== undefined &&
      repositoryId !== route.githubRepositoryId)
  )
    throw new BridgeError(403, "webhook is outside the configured repository");
  const mapped =
    route.kind === "github"
      ? gitChange(payload, event)
      : githubCheck(payload, event);
  if (mapped === undefined) return undefined;
  // GitHub signs the body, not the delivery headers. A replay with another delivery header
  // must still resolve to the same Workbench outbox event.
  const payloadDigest = createHash("sha256").update(bytes).digest("hex");
  return {
    eventId: `github:${event}:${payloadDigest}`,
    externalProjectKey: route.externalProjectKey,
    type: mapped.type,
    data: {
      repository: route.repository,
      githubRepositoryId: repositoryId,
      ...mapped.data,
    },
  };
}

function gatewayEnvelope(
  route: Extract<BridgeRoute, { kind: "wecom" | "ci" }>,
  payload: Record<string, unknown>,
): Envelope {
  const source = text(payload.externalProjectKey, "externalProjectKey", 512);
  if (source !== route.externalProjectKey)
    throw new BridgeError(
      403,
      "webhook is outside the configured external project",
    );
  const type = text(payload.type, "event type", 96);
  const eventId = text(payload.eventId, "eventId", 192);
  const data = record(payload.data);
  if (route.kind === "wecom") {
    if (!WECOM_TYPES.has(type))
      throw new BridgeError(400, "event type is outside the WeCom scope");
  } else {
    if (
      type !== "check.completed" ||
      !Value.Check(ciEvidenceTrace, data.evidence)
    )
      throw new BridgeError(
        400,
        "CI requires a completed check and complete delivery trace",
      );
    if (
      data.evidence.repositoryId !== route.repositoryId ||
      !route.checkIds.includes(data.evidence.checkId)
    )
      throw new BridgeError(
        403,
        "CI check is outside the configured repository or check scope",
      );
  }
  const occurredAt = payload.occurredAt;
  if (
    occurredAt !== undefined &&
    (typeof occurredAt !== "number" ||
      !Number.isSafeInteger(occurredAt) ||
      occurredAt < 0)
  )
    throw new BridgeError(400, "invalid occurredAt");
  return {
    eventId,
    type,
    externalProjectKey: source,
    data,
    ...(occurredAt === undefined ? {} : { occurredAt }),
  };
}

function endpointOf(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Host origin must be an absolute HTTP or HTTPS URL");
  }
  const loopback =
    url.hostname === "localhost" ||
    url.hostname === "127.0.0.1" ||
    url.hostname === "[::1]";
  if (
    (url.protocol !== "https:" && (url.protocol !== "http:" || !loopback)) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  )
    throw new Error(
      "Host origin must use HTTPS or loopback HTTP, without a path or credentials",
    );
  return new URL(INTEGRATION_EVENT_PATH, url);
}

/** Standalone bridge. All credentials and the downstream URL are deployment config, never webhook input. */
export function createWebhookBridge(
  options: BridgeOptions,
): (request: Request) => Promise<Response> {
  const endpoint = endpointOf(options.hostOrigin);
  const scope = new Map<string, BridgeRoute>();
  for (const route of options.routes) {
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/u.test(route.name) || scope.has(route.name))
      throw new Error("invalid or duplicate webhook route name");
    if (route.signingSecret.length < 16 || !TOKEN.test(route.integrationToken))
      throw new Error(
        `webhook route ${route.name} needs a signing secret and scoped Host token`,
      );
    text(route.externalProjectKey, "externalProjectKey", 512);
    if (github(route) && !GITHUB_REPOSITORY.test(route.repository))
      throw new Error(
        `webhook route ${route.name} needs an owner/repository identifier`,
      );
    if (
      route.kind === "ci" &&
      (!route.repositoryId.trim() ||
        !route.checkIds.length ||
        route.checkIds.some((id) => !id.trim() || id.length > 256))
    )
      throw new Error(
        `webhook route ${route.name} needs an exact repository and check scope`,
      );
    scope.set(route.name, route);
  }
  if (!scope.size) throw new Error("at least one webhook route is required");
  const now = options.now ?? Date.now;
  return async (request) => {
    const url = new URL(request.url);
    if (url.pathname === "/up" && request.method === "GET")
      return new Response("ok");
    const name = /^\/webhooks\/([a-z0-9][a-z0-9-]{0,63})$/u.exec(
      url.pathname,
    )?.[1];
    const route = name === undefined ? undefined : scope.get(name);
    if (route === undefined) return new Response(null, { status: 404 });
    if (request.method !== "POST")
      return new Response(null, { status: 405, headers: { allow: "POST" } });
    try {
      const bytes = await readBody(request);
      authenticate(request, route, bytes, now);
      const payload = payloadOf(bytes);
      const event = github(route)
        ? githubEnvelope(request, route, bytes, payload)
        : gatewayEnvelope(route, payload);
      if (event === undefined) return new Response(null, { status: 204 });
      const body = JSON.stringify(event);
      if (Buffer.byteLength(body) > MAX_HOST_BODY)
        throw new BridgeError(
          413,
          "normalized webhook is too large for Tavren",
        );
      let result: Response;
      try {
        result = await fetch(endpoint, {
          method: "POST",
          headers: {
            authorization: `Bearer ${route.integrationToken}`,
            "content-type": "application/json",
          },
          body,
          redirect: "error",
          signal: AbortSignal.timeout(7000),
        });
      } catch {
        throw new BridgeError(503, "the Tavren host is unreachable");
      }
      await result.body?.cancel().catch(() => undefined);
      if (result.status === 409)
        throw new BridgeError(409, "event identity already has other content");
      if (result.status !== 202)
        throw new BridgeError(
          502,
          "the Tavren host rejected the forwarded event",
        );
      return new Response(null, { status: 202 });
    } catch (error) {
      if (error instanceof BridgeError)
        return Response.json(
          { error: error.message },
          { status: error.status },
        );
      return Response.json(
        { error: "could not read the webhook" },
        { status: 400 },
      );
    }
  };
}
