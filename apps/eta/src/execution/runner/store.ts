import type { Database } from "bun:sqlite";
import type { RunnerMember } from "./mission";
import { randomUUID } from "node:crypto";
import process from "node:process";

export interface RunnerBinding {
  taskId: string;
  crewId: string;
  workspace: string;
  missionTitle: string;
  missionId: string | null;
  members: RunnerMember[];
  createdAt: number;
}

export type RunnerOperationKind = "start" | "post" | "resume" | "stop";
export type RunnerOperationState =
  | "pending"
  | "unknown"
  | "confirmed"
  | "rejected";

export interface RunnerOperation {
  id: string;
  kind: RunnerOperationKind;
  state: RunnerOperationState;
  eventId: string | null;
  error: string | null;
  createdAt: number;
  finishedAt: number | null;
}

type BindingRow = Omit<RunnerBinding, "members"> & { members: string };
type OperationRow = RunnerOperation & {
  taskId: string;
  input: string;
  ownerPid: number;
  eventCursor: number | null;
};

const bindingColumns = `task_id AS taskId, crew_id AS crewId, workspace, mission_title AS missionTitle,
  mission_id AS missionId, members, created_at AS createdAt`;
const operationColumns = `id, task_id AS taskId, kind, state, input, event_id AS eventId, error,
  owner_pid AS ownerPid, event_cursor AS eventCursor, created_at AS createdAt, finished_at AS finishedAt`;
const SPEC_EXCERPT_LIMIT = 6000;

export class RunnerStore {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  binding(taskId: string): RunnerBinding | undefined {
    const row = this.db
      .query<BindingRow, [string]>(
        `SELECT ${bindingColumns} FROM workbench_runner_binding WHERE task_id = ?`,
      )
      .get(taskId);
    return row === null
      ? undefined
      : { ...row, members: JSON.parse(row.members) as RunnerMember[] };
  }

  operation(id: string): OperationRow | undefined {
    return (
      this.db
        .query<OperationRow, [string]>(
          `SELECT ${operationColumns} FROM workbench_runner_operation WHERE id = ?`,
        )
        .get(id) ?? undefined
    );
  }

  outstanding(taskId: string): OperationRow | undefined {
    return (
      this.db
        .query<OperationRow, [string]>(
          `SELECT ${operationColumns} FROM workbench_runner_operation WHERE task_id = ? AND state IN ('pending', 'unknown')`,
        )
        .get(taskId) ?? undefined
    );
  }

  history(taskId: string): RunnerOperation[] {
    return this.db
      .query<RunnerOperation, [string]>(
        `SELECT id, kind, state, event_id AS eventId, error, created_at AS createdAt, finished_at AS finishedAt
        FROM workbench_runner_operation WHERE task_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 50`,
      )
      .all(taskId);
  }

  dispatchText(operationId: string, text: string): string {
    const brief = this.db
      .query<
        { requirementId: string; version: number; title: string; spec: string },
        [string]
      >(
        `SELECT revision.requirement_id AS requirementId, revision.version, revision.title, revision.spec
           FROM workbench_runner_operation_requirement AS context
           JOIN requirement_revision AS revision
             ON revision.requirement_id = context.requirement_id AND revision.version = context.revision
          WHERE context.operation_id = ?`,
      )
      .get(operationId);
    if (brief === null) return text;
    const spec =
      brief.spec.length > SPEC_EXCERPT_LIMIT
        ? `${brief.spec.slice(0, SPEC_EXCERPT_LIMIT)}\n[Specification excerpt]`
        : brief.spec;
    return `${text}\n\n[Workbench requirement ${brief.requirementId}, revision ${brief.version}]\n${brief.title}\n${spec}`;
  }

  start(
    taskId: string,
    crewId: string,
    workspace: string,
    title: string,
    goal: string,
  ): string | undefined {
    const id = randomUUID();
    return this.db
      .transaction(() => {
        if (this.binding(taskId) !== undefined) return undefined;
        const local = this.db
          .query<{ id: string }, [string]>(
            `SELECT id FROM task_run WHERE task_id = ? AND status IN ('queued', 'starting', 'running') LIMIT 1`,
          )
          .get(taskId);
        if (local !== null)
          throw new Error("the task already has an active Eta run");
        this.db.run(
          `INSERT INTO workbench_runner_binding (task_id, crew_id, workspace, mission_title, created_at)
          VALUES (?, ?, ?, ?, ?)`,
          [taskId, crewId, workspace, `${title} [workbench:${id}]`, Date.now()],
        );
        this.insert(taskId, id, "start", JSON.stringify({ goal }));
        return id;
      })
      .immediate();
  }

  begin(
    taskId: string,
    id: string,
    kind: RunnerOperationKind,
    input: object,
  ): boolean {
    const encoded = JSON.stringify(input);
    return this.db
      .transaction(() => {
        const prior = this.operation(id);
        if (prior !== undefined) {
          if (
            prior.taskId !== taskId ||
            prior.kind !== kind ||
            prior.input !== encoded
          )
            throw new Error(
              "Runner request ID has already been used for different work",
            );
          return false;
        }
        if (this.outstanding(taskId) !== undefined)
          throw new Error("a Runner operation has an unresolved outcome");
        this.insert(taskId, id, kind, encoded);
        return true;
      })
      .immediate();
  }

  private insert(
    taskId: string,
    id: string,
    kind: RunnerOperationKind,
    input: string,
  ): void {
    this.db.run(
      `INSERT INTO workbench_runner_operation (id, task_id, kind, state, input, owner_pid, created_at)
        VALUES (?, ?, ?, 'pending', ?, ?, ?)`,
      [id, taskId, kind, input, process.pid, Date.now()],
    );
    if (kind === "start" || kind === "post") {
      this.db.run(
        `INSERT INTO workbench_runner_operation_requirement (operation_id, requirement_id, revision)
         SELECT ?, requirement.id, requirement.current_revision
           FROM requirement_task JOIN requirement ON requirement.id = requirement_task.requirement_id
          WHERE requirement_task.task_id = ?`,
        [id, taskId],
      );
    }
  }

  bind(taskId: string, operationId: string, missionId: string): void {
    this.db
      .transaction(() => {
        const result = this.db.run(
          `UPDATE workbench_runner_binding SET mission_id = ? WHERE task_id = ? AND mission_id IS NULL`,
          [missionId, taskId],
        );
        if (
          result.changes === 0 &&
          this.binding(taskId)?.missionId !== missionId
        )
          throw new Error("the task already owns a different Runner mission");
        this.finish(operationId, "confirmed");
      })
      .immediate();
  }

  remember(
    taskId: string,
    previous: RunnerMember[],
    current: RunnerMember[],
  ): boolean {
    return (
      this.db.run(
        `UPDATE workbench_runner_binding SET members = ? WHERE task_id = ? AND members = ?`,
        [JSON.stringify(current), taskId, JSON.stringify(previous)],
      ).changes === 1
    );
  }

  cursor(id: string, offset: number): void {
    this.db.run(
      `UPDATE workbench_runner_operation SET event_cursor = ?
        WHERE id = ? AND state IN ('pending', 'unknown') AND COALESCE(event_cursor, 0) <= ?`,
      [offset, id, offset],
    );
  }

  finish(
    id: string,
    state: RunnerOperationState,
    error: string | null = null,
    eventId: string | null = null,
  ): void {
    this.db.run(
      `UPDATE workbench_runner_operation SET state = ?, error = ?, event_id = ?, finished_at = ?
        WHERE id = ? AND state IN ('pending', 'unknown')`,
      [state, error, eventId, state === "unknown" ? null : Date.now(), id],
    );
  }
}
