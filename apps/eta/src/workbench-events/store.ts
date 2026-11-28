import type { Database } from "bun:sqlite";
import { isDeepStrictEqual } from "node:util";

export interface WorkbenchEventInput {
  projectId: string;
  type: string;
  source: string;
  requirementId?: string | undefined;
  taskId?: string | undefined;
  runId?: string | undefined;
  payload?: Record<string, unknown> | undefined;
  occurredAt?: number | undefined;
  dedupeKey?: string | undefined;
}

export interface WorkbenchEvent {
  sequence: number;
  id: string;
  projectId: string;
  type: string;
  source: string;
  requirementId: string | null;
  taskId: string | null;
  runId: string | null;
  payload: Record<string, unknown>;
  occurredAt: number;
  dedupeKey: string | null;
}

interface EventRow {
  sequence: number;
  id: string;
  project_id: string;
  type: string;
  source: string;
  requirement_id: string | null;
  task_id: string | null;
  run_id: string | null;
  payload_json: string;
  occurred_at: number;
  dedupe_key: string | null;
}

const eventOf = (row: EventRow): WorkbenchEvent => ({
  sequence: row.sequence,
  id: row.id,
  projectId: row.project_id,
  type: row.type,
  source: row.source,
  requirementId: row.requirement_id,
  taskId: row.task_id,
  runId: row.run_id,
  payload: JSON.parse(row.payload_json) as Record<string, unknown>,
  occurredAt: row.occurred_at,
  dedupeKey: row.dedupe_key,
});

export class WorkbenchEventStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  /** Append synchronously so a producer can commit the event in its own transaction. */
  append(input: WorkbenchEventInput): WorkbenchEvent {
    const payload = JSON.stringify(input.payload ?? {});
    if (payload.length > 64_000) throw new Error("event payload is too large");
    if (
      !input.type.trim() ||
      !input.source.trim() ||
      (input.dedupeKey !== undefined && !input.dedupeKey.trim())
    )
      throw new Error(
        "event needs a type, source and nonblank dedupe key when provided",
      );
    const occurredAt = input.occurredAt ?? Date.now();
    if (!Number.isSafeInteger(occurredAt) || occurredAt < 0)
      throw new Error("event timestamp must be an epoch millisecond");
    const row = this.#db
      .query<
        EventRow,
        [
          string,
          string,
          string,
          string,
          string | null,
          string | null,
          string | null,
          string,
          number,
          string | null,
        ]
      >(
        `INSERT INTO workbench_event (
          id, project_id, type, source, requirement_id, task_id, run_id, payload_json,
          occurred_at, dedupe_key
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (project_id, source, dedupe_key) DO NOTHING RETURNING *`,
      )
      .get(
        crypto.randomUUID(),
        input.projectId,
        input.type,
        input.source,
        input.requirementId ?? null,
        input.taskId ?? null,
        input.runId ?? null,
        payload,
        occurredAt,
        input.dedupeKey ?? null,
      );
    if (row !== null) return eventOf(row);
    const prior = this.#db
      .query<EventRow, [string, string, string]>(
        "SELECT * FROM workbench_event WHERE project_id = ? AND source = ? AND dedupe_key = ?",
      )
      .get(input.projectId, input.source, input.dedupeKey!);
    if (
      prior === null ||
      prior.type !== input.type ||
      prior.requirement_id !== (input.requirementId ?? null) ||
      prior.task_id !== (input.taskId ?? null) ||
      prior.run_id !== (input.runId ?? null) ||
      !isDeepStrictEqual(JSON.parse(prior.payload_json), JSON.parse(payload)) ||
      (input.occurredAt !== undefined && prior.occurred_at !== occurredAt)
    )
      throw new Error("event dedupe key already identifies a different event");
    return eventOf(prior);
  }

  get(projectId: string, sequence: number): WorkbenchEvent | undefined {
    const row = this.#db
      .query<EventRow, [string, number]>(
        "SELECT * FROM workbench_event WHERE project_id = ? AND sequence = ?",
      )
      .get(projectId, sequence);
    return row === null ? undefined : eventOf(row);
  }

  after(
    projectId: string,
    sequence = 0,
    limit = 100,
    type?: string,
  ): WorkbenchEvent[] {
    if (!Number.isSafeInteger(sequence) || sequence < 0)
      throw new Error("event sequence must be a nonnegative integer");
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500)
      throw new Error("event limit must be between 1 and 500");
    return this.#db
      .query<EventRow, [string, number, string | null, string | null, number]>(
        "SELECT * FROM workbench_event WHERE project_id = ? AND sequence > ? AND (? IS NULL OR type = ?) ORDER BY sequence LIMIT ?",
      )
      .all(projectId, sequence, type ?? null, type ?? null, limit)
      .map(eventOf);
  }

  pendingProjects(consumer: string, type: string): string[] {
    return this.#db
      .query<{ project_id: string }, [string, string]>(
        `SELECT DISTINCT event.project_id
         FROM workbench_event event LEFT JOIN workbench_event_checkpoint checkpoint
           ON checkpoint.project_id = event.project_id AND checkpoint.consumer = ?
         WHERE event.type = ? AND event.sequence > COALESCE(checkpoint.sequence, 0)
         ORDER BY event.project_id`,
      )
      .all(consumer, type)
      .map((row) => row.project_id);
  }

  checkpoint(consumer: string, projectId: string): number {
    return (
      this.#db
        .query<{ sequence: number }, [string, string]>(
          "SELECT sequence FROM workbench_event_checkpoint WHERE consumer = ? AND project_id = ?",
        )
        .get(consumer, projectId)?.sequence ?? 0
    );
  }

  /** Acknowledge alongside a consumer's effects. An outdated consumer cannot advance the cursor. */
  acknowledge(
    consumer: string,
    projectId: string,
    expected: number,
    through: number,
  ): boolean {
    if (!consumer.trim() || !Number.isSafeInteger(expected) || expected < 0)
      throw new Error("invalid event consumer or checkpoint");
    if (
      !Number.isSafeInteger(through) ||
      through < expected ||
      (through > 0 && this.get(projectId, through) === undefined)
    )
      throw new Error("checkpoint does not name an event in this project");
    return this.#db
      .transaction(() => {
        if (this.checkpoint(consumer, projectId) !== expected) return false;
        this.#db
          .query(
            `INSERT INTO workbench_event_checkpoint (consumer, project_id, sequence) VALUES (?, ?, ?)
           ON CONFLICT (consumer, project_id) DO UPDATE SET sequence = excluded.sequence`,
          )
          .run(consumer, projectId, through);
        return true;
      })
      .immediate();
  }
}
