import type { Database } from "bun:sqlite";
import type {
  WorkbenchEvent,
  WorkbenchEventStore,
} from "../workbench-events/store";
import { Buffer } from "node:buffer";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

const eventsByKind = {
  wecom: ["message.received", "document.published", "document.revised"],
  github: ["pull_request.updated", "commit.updated"],
  ci: ["check.completed"],
} as const;

type IntegrationKind = keyof typeof eventsByKind;

interface SourceRow {
  id: string;
  project_id: string;
  kind: IntegrationKind;
  title: string;
  external_project_key: string;
  secret_sha256: string;
  created_at: number;
  revoked_at: number | null;
}

const sourceOf = (row: SourceRow) => ({
  id: row.id,
  projectId: row.project_id,
  kind: row.kind,
  title: row.title,
  externalProjectKey: row.external_project_key,
  createdAt: row.created_at,
  revokedAt: row.revoked_at,
});

const digest = (value: string) => createHash("sha256").update(value).digest();

export class IngestError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function bounded(value: unknown, field: string, length: number): string {
  if (typeof value !== "string" || value.trim() === "" || value.length > length)
    throw new IngestError(400, `invalid ${field}`);
  return value.trim();
}

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new IngestError(400, "expected an event object");
  return value as Record<string, unknown>;
}

export class IntegrationInbox {
  readonly #db: Database;
  readonly #events: WorkbenchEventStore;
  readonly #onEvent: ((event: WorkbenchEvent) => void) | undefined;

  constructor(
    db: Database,
    events: WorkbenchEventStore,
    onEvent?: (event: WorkbenchEvent) => void,
  ) {
    this.#db = db;
    this.#events = events;
    this.#onEvent = onEvent;
  }

  list() {
    return this.#db
      .query<SourceRow, []>(
        "SELECT * FROM workbench_integration ORDER BY created_at DESC, id",
      )
      .all()
      .map(sourceOf);
  }

  create(input: {
    projectId: string;
    kind: string;
    title: string;
    externalProjectKey: string;
  }) {
    if (!Object.hasOwn(eventsByKind, input.kind))
      throw new IngestError(400, "unsupported integration kind");
    const projectId = bounded(input.projectId, "projectId", 192);
    if (!this.#db.query("SELECT id FROM project WHERE id = ?").get(projectId))
      throw new IngestError(404, "project was not found");
    const id = crypto.randomUUID();
    const secret = randomBytes(32).toString("base64url");
    const source = this.#db
      .query<
        SourceRow,
        [string, string, string, string, string, string, number]
      >(
        `INSERT INTO workbench_integration (id, project_id, kind, title, external_project_key,
          secret_sha256, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING *`,
      )
      .get(
        id,
        projectId,
        input.kind,
        bounded(input.title, "title", 192),
        bounded(input.externalProjectKey, "externalProjectKey", 512),
        digest(secret).toString("hex"),
        Date.now(),
      )!;
    return { source: sourceOf(source), token: `${id}.${secret}` };
  }

  revoke(id: string): boolean {
    return (
      this.#db
        .query(
          "UPDATE workbench_integration SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL",
        )
        .run(Date.now(), id).changes > 0
    );
  }

  ingest(authorization: string | null, raw: unknown) {
    const match = /^Bearer ([\da-f-]{36})\.([\w-]{43})$/i.exec(
      authorization ?? "",
    );
    const source =
      match === null
        ? null
        : this.#db
            .query<SourceRow, [string]>(
              "SELECT * FROM workbench_integration WHERE id = ? AND revoked_at IS NULL",
            )
            .get(match[1]!);
    if (
      source === null ||
      match === null ||
      !timingSafeEqual(
        digest(match[2]!),
        Buffer.from(source.secret_sha256, "hex"),
      )
    )
      throw new IngestError(401, "invalid integration credential");

    const input = object(raw);
    if (
      bounded(input.externalProjectKey, "externalProjectKey", 512) !==
      source.external_project_key
    )
      throw new IngestError(403, "event is outside this integration's project");
    const type = bounded(input.type, "type", 96);
    if (!(eventsByKind[source.kind] as readonly string[]).includes(type))
      throw new IngestError(400, "event type is outside this integration");
    const data = object(input.data);
    const occurredAt = input.occurredAt;
    if (
      occurredAt !== undefined &&
      (typeof occurredAt !== "number" ||
        !Number.isSafeInteger(occurredAt) ||
        occurredAt < 0)
    )
      throw new IngestError(400, "invalid occurredAt");
    try {
      const event = this.#db.transaction(() => {
        const saved = this.#events.append({
          projectId: source.project_id,
          type,
          source: `integration.${source.kind}.${source.id}`,
          dedupeKey: bounded(input.eventId, "eventId", 192),
          payload: data,
          occurredAt,
        });
        this.#onEvent?.(saved);
        return saved;
      })();
      return { id: event.id, sequence: event.sequence };
    } catch (error) {
      if (
        error instanceof Error &&
        error.message.includes("dedupe key already")
      )
        throw new IngestError(
          409,
          "event identifier was already used by different data",
        );
      throw error;
    }
  }
}
