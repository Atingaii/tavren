import type {
  CreateRequirementInput,
  PutRequirementDocumentInput,
  RecordRequirementEvidenceInput,
  RequirementArgs,
  RequirementCandidate,
  RequirementCriterion,
  RequirementDelivery,
  RequirementDetail,
  RequirementDocumentKind,
  RequirementDocumentVersion,
  RequirementEvidence,
  RequirementItemInput,
  RequirementRepository,
  RequirementResults,
  RequirementRevision,
  RequirementRevisionTarget,
  RequirementStatus,
  RequirementSummary,
  RequirementTaskLink,
  ReviseRequirementInput,
} from "@eta/client-contracts";
import type { Database } from "bun:sqlite";
import type { WorkbenchEventInput } from "../workbench-events/store";
import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { ProjectStore } from "../projects/store";
import { WorkbenchEventStore } from "../workbench-events/store";

type RequirementRow = Omit<RequirementSummary, "title" | "acceptance">;
type CriterionRow = Omit<RequirementCriterion, "taskIds" | "state">;
type DocumentRow = Omit<RequirementDocumentVersion, "derivedFrom"> & {
  derivedFromDocument: string | null;
  derivedFromVersion: number | null;
};
type EvidenceRow = Omit<RequirementEvidence, "revoked"> & {
  revokedAt: number | null;
  revokeReason: string | null;
};
type DeliveryRow = Omit<RequirementDelivery, "candidates" | "evidenceIds"> & {
  candidates: string;
  evidenceIds: string;
};

const MAX_SPEC = 256_000;
const MAX_DOCUMENT_BYTES = 4 * 1024 * 1024;
const MAX_ITEMS = 100;
const REQUIREMENT_ROW =
  "SELECT id, number, project_id AS projectId, status, current_revision AS currentRevision, created_at AS createdAt, updated_at AS updatedAt FROM requirement";
const DOCUMENT_COLUMNS =
  "v.document_id AS documentId, v.version, v.revision, v.title, d.kind, v.source, v.source_version AS sourceVersion, v.derived_from_document AS derivedFromDocument, v.derived_from_version AS derivedFromVersion, v.media_type AS mediaType, v.sha256, LENGTH(v.content) AS size, v.created_at AS createdAt";
const EVIDENCE_COLUMNS =
  "e.id, e.revision, e.criterion_id AS acceptanceId, e.task_id AS taskId, e.run_id AS runId, e.run_kind AS runKind, e.repository_id AS repositoryId, e.commit_sha AS commitSha, e.check_id AS checkId, e.kind, e.verdict, e.summary, e.source, e.carried_from AS carriedFrom, e.run_finished_at AS runFinishedAt, e.created_at AS createdAt, r.created_at AS revokedAt, r.reason AS revokeReason";

const allowedStatusTransitions: Readonly<
  Record<RequirementStatus, readonly RequirementStatus[]>
> = {
  draft: ["in_progress", "in_review", "archived"],
  in_progress: ["draft", "in_review", "archived"],
  in_review: ["in_progress", "archived"],
  accepted: ["archived"],
  archived: ["in_progress"],
};

function field(value: string, name: string, limit = 1000): string {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > limit)
    throw new Error(`${name} must contain between 1 and ${limit} characters`);
  return trimmed;
}

function optionalField(
  value: string | undefined,
  name: string,
  limit: number,
): string {
  return value === undefined || !value.trim() ? "" : field(value, name, limit);
}

function sha(value: string): string {
  if (!/^(?:[\da-f]{40}|[\da-f]{64})$/iu.test(value))
    throw new Error("commitSha must be a full Git commit SHA");
  return value.toLowerCase();
}

function documentOf(row: DocumentRow): RequirementDocumentVersion {
  const { derivedFromDocument, derivedFromVersion, ...document } = row;
  return {
    ...document,
    derivedFrom:
      derivedFromDocument === null || derivedFromVersion === null
        ? null
        : { documentId: derivedFromDocument, version: derivedFromVersion },
  };
}

function evidenceOf(row: EvidenceRow): RequirementEvidence {
  const { revokedAt, revokeReason, ...evidence } = row;
  return {
    ...evidence,
    revoked:
      revokedAt === null || revokeReason === null
        ? null
        : { at: revokedAt, reason: revokeReason },
  };
}

/**
 * Requirements hold project delivery history. Existing Task runs, workspace records and
 * the selected Git object remain the identities that an evidence record points to.
 */
export class RequirementStore {
  readonly #db: Database;
  readonly #projects: ProjectStore;
  readonly #events: WorkbenchEventStore;

  constructor(db: Database) {
    this.#db = db;
    this.#projects = new ProjectStore(db);
    this.#events = new WorkbenchEventStore(db);
  }

  list(projectId?: string): RequirementSummary[] {
    const rows =
      projectId === undefined
        ? this.#db
            .query<RequirementRow, []>(
              `${REQUIREMENT_ROW} ORDER BY updated_at DESC, number DESC`,
            )
            .all()
        : this.#db
            .query<RequirementRow, [string]>(
              `${REQUIREMENT_ROW} WHERE project_id = ? ORDER BY updated_at DESC, number DESC`,
            )
            .all(projectId);
    return rows.map((row) => this.#summary(row));
  }

  get(requirementId: string, version?: number): RequirementDetail {
    const row = this.#row(requirementId);
    const revision = this.#revision(row.id, version ?? row.currentRevision);
    return {
      ...this.#summary(row),
      revision,
      revisions: this.#db
        .query<Omit<RequirementRevision, "spec">, [string]>(
          "SELECT id, version, title, change_note AS changeNote, created_at AS createdAt FROM requirement_revision WHERE requirement_id = ? ORDER BY version DESC",
        )
        .all(row.id),
      items: this.#criteria(row.id, revision.version),
      tasks: this.#db
        .query<RequirementTaskLink, [string]>(
          "SELECT task_id AS taskId, task_number AS taskNumber, title, repository_id AS repositoryId FROM requirement_task WHERE requirement_id = ? ORDER BY task_number",
        )
        .all(row.id),
      repositories: this.repositories(row.projectId),
      documents: this.#db
        .query<DocumentRow, [string, number]>(
          `SELECT ${DOCUMENT_COLUMNS} FROM requirement_document_version v JOIN requirement_document d ON d.id = v.document_id
         WHERE v.requirement_id = ? AND v.revision <= ? ORDER BY v.revision DESC, v.created_at DESC, v.version DESC`,
        )
        .all(row.id, revision.version)
        .map(documentOf),
      candidates: this.#candidateHistory(row.id, revision.version),
      evidence: this.#evidence(row.id, revision.version),
      deliveries: this.#deliveries(row.id),
    };
  }

  create(input: CreateRequirementInput): RequirementDetail {
    return this.#db
      .transaction(() => {
        this.#project(input.projectId);
        const id = crypto.randomUUID();
        const now = Date.now();
        this.#db
          .query(
            "INSERT INTO requirement (id, project_id, status, current_revision, created_at, updated_at) VALUES (?, ?, 'draft', 1, ?, ?)",
          )
          .run(id, input.projectId, now, now);
        const row = this.#row(id);
        const revision = this.#insertRevision(
          row,
          1,
          input.title,
          input.spec,
          input.changeNote ?? "Initial specification",
        );
        this.#insertItems(row.id, 1, input.items ?? [], [], 0);
        this.#emit(row, "requirement.created", {
          revision: 1,
          revisionId: revision.id,
          title: revision.title,
        });
        return this.get(id);
      })
      .immediate();
  }

  revise(input: ReviseRequirementInput): RequirementDetail {
    return this.#db
      .transaction(() => {
        const row = this.#current(input, false);
        const version = row.currentRevision + 1;
        const prior = this.#itemRows(row.id, row.currentRevision);
        const revision = this.#insertRevision(
          row,
          version,
          input.title,
          input.spec,
          input.changeNote,
        );
        const unchanged = this.#insertItems(
          row.id,
          version,
          input.items ?? prior,
          prior,
          row.currentRevision,
        );
        const carry = new Set(input.carryEvidenceFor ?? []);
        for (const id of carry)
          if (!unchanged.has(id))
            throw new Error(
              "only unchanged acceptance criteria can carry evidence",
            );
        this.#carryEvidence(row, version, carry);
        const status = row.status === "draft" ? "draft" : "in_progress";
        this.#db
          .query(
            "UPDATE requirement SET current_revision = ?, status = ?, updated_at = MAX(updated_at + 1, ?) WHERE id = ?",
          )
          .run(version, status, Date.now(), row.id);
        this.#emit(row, "requirement.revised", {
          revision: version,
          revisionId: revision.id,
          title: revision.title,
        });
        return this.get(row.id);
      })
      .immediate();
  }

  setStatus(input: RequirementArgs["setStatus"]): RequirementDetail {
    return this.#db
      .transaction(() => {
        const row = this.#current(input, false);
        if (row.status === input.status) return this.get(row.id);
        if (!allowedStatusTransitions[row.status].includes(input.status))
          throw new Error(
            `cannot move requirement from ${row.status} to ${input.status}`,
          );
        this.#setStatus(row, input.status);
        return this.get(row.id);
      })
      .immediate();
  }

  repositories(projectId: string): RequirementRepository[] {
    return this.#db
      .query<RequirementRepository, [string, string]>(
        `SELECT id, name, path, machine_id AS machineId FROM project WHERE id = ?
       OR id IN (SELECT repository_id FROM requirement_project_repository WHERE project_id = ?)
       ORDER BY name COLLATE NOCASE, id`,
      )
      .all(projectId, projectId);
  }

  addRepository(
    projectId: string,
    repositoryId: string,
  ): RequirementRepository[] {
    return this.#db
      .transaction(() => {
        this.#project(projectId);
        this.#project(repositoryId);
        if (repositoryId !== projectId) {
          const linked = this.#db
            .query(
              "INSERT OR IGNORE INTO requirement_project_repository (project_id, repository_id) VALUES (?, ?)",
            )
            .run(projectId, repositoryId);
          if (linked.changes > 0)
            this.#events.append({
              projectId,
              type: "project.repository_added",
              source: "requirements",
              payload: { repositoryId },
            });
        }
        return this.repositories(projectId);
      })
      .immediate();
  }

  linkTask(input: RequirementArgs["linkTask"]): RequirementDetail {
    return this.#db
      .transaction(() => {
        const row = this.#current(input);
        const task = this.#db
          .query<
            { number: number; title: string; repositoryId: string | null },
            [string]
          >(
            "SELECT number, title, project_id AS repositoryId FROM task WHERE id = ?",
          )
          .get(input.taskId);
        if (task?.repositoryId == null)
          throw new Error("task is unavailable or has no project");
        this.#repository(row, task.repositoryId);
        const owner = this.#db
          .query<{ requirementId: string }, [string]>(
            "SELECT requirement_id AS requirementId FROM requirement_task WHERE task_id = ?",
          )
          .get(input.taskId);
        if (owner !== null) {
          if (owner.requirementId !== row.id)
            throw new Error("task already belongs to another requirement");
          return this.get(row.id);
        }
        this.#db
          .query(
            "INSERT INTO requirement_task (requirement_id, task_id, task_number, title, repository_id) VALUES (?, ?, ?, ?, ?)",
          )
          .run(
            row.id,
            input.taskId,
            task.number,
            task.title,
            task.repositoryId,
          );
        this.#touch(row);
        this.#emit(
          row,
          "requirement.task_linked",
          { revision: row.currentRevision },
          { taskId: input.taskId },
        );
        return this.get(row.id);
      })
      .immediate();
  }

  linkCriterion(input: RequirementArgs["linkCriterion"]): RequirementDetail {
    return this.#db
      .transaction(() => {
        const row = this.#current(input);
        if (
          !this.#itemRows(row.id, row.currentRevision).some(
            (criterion) => criterion.id === input.acceptanceId,
          )
        )
          throw new Error(
            "acceptance criterion is unavailable in this revision",
          );
        if (!this.#linkedTask(row.id, input.taskId))
          throw new Error("link the task to the requirement first");
        const linked = this.#db
          .query(
            "INSERT OR IGNORE INTO requirement_criterion_task (requirement_id, revision, criterion_id, task_id) VALUES (?, ?, ?, ?)",
          )
          .run(row.id, row.currentRevision, input.acceptanceId, input.taskId);
        if (linked.changes > 0) {
          this.#touch(row);
          this.#emit(
            row,
            "requirement.criterion_linked",
            { revision: row.currentRevision, acceptanceId: input.acceptanceId },
            { taskId: input.taskId },
          );
        }
        return this.get(row.id);
      })
      .immediate();
  }

  putDocument(input: PutRequirementDocumentInput): RequirementDocumentVersion {
    const title = field(input.title, "document title");
    const source = field(input.source, "document source", 4000);
    const mediaType = field(input.mediaType, "mediaType", 200);
    if (!/^[\w!#$&^.+-]+\/[\w!#$&^.+-]+$/u.test(mediaType))
      throw new Error("mediaType must be a MIME type");
    const data = input.content.data;
    if (data.length > Math.ceil((MAX_DOCUMENT_BYTES * 4) / 3) + 2)
      throw new Error("document exceeds the 4 MiB limit");
    const bytes = Buffer.from(data, input.content.encoding);
    if (bytes.length === 0 || bytes.length > MAX_DOCUMENT_BYTES)
      throw new Error("document must contain between 1 byte and 4 MiB");
    if (
      input.content.encoding === "base64" &&
      bytes.toString("base64") !== data
    )
      throw new Error("document content must be canonical Base64");
    const hash = createHash("sha256").update(bytes).digest("hex");
    const sourceVersion =
      optionalField(input.sourceVersion, "source version", 1000) || null;
    return this.#db
      .transaction(() => {
        const row = this.#current(input, input.kind !== "delivery");
        const documentId = input.documentId ?? crypto.randomUUID();
        let priorVersion = 0;
        if (input.documentId === undefined) {
          if (input.expectedVersion !== undefined)
            throw new Error("a new document has no previous version");
          this.#db
            .query(
              "INSERT INTO requirement_document (id, requirement_id, kind) VALUES (?, ?, ?)",
            )
            .run(documentId, row.id, input.kind);
        } else {
          const prior = this.#db
            .query<
              { kind: RequirementDocumentKind; version: number },
              [string, string]
            >(
              `SELECT d.kind, v.version FROM requirement_document_version v JOIN requirement_document d ON d.id = v.document_id
           WHERE d.requirement_id = ? AND d.id = ? ORDER BY v.version DESC LIMIT 1`,
            )
            .get(row.id, documentId);
          if (prior === null)
            throw new Error("document does not belong to this requirement");
          if (prior.kind !== input.kind)
            throw new Error("a document's source kind cannot change");
          if (prior.version !== input.expectedVersion)
            throw new Error("document version changed");
          priorVersion = prior.version;
        }
        if (input.derivedFrom !== undefined) {
          if (
            input.kind === "source" ||
            input.derivedFrom.documentId === documentId
          )
            throw new Error("derived material needs a separate document");
          this.#document(
            row.id,
            input.derivedFrom.documentId,
            input.derivedFrom.version,
          );
        }
        const version = priorVersion + 1;
        this.#db
          .query(
            `INSERT INTO requirement_document_version
         (document_id, version, requirement_id, revision, title, source, source_version, derived_from_document, derived_from_version, media_type, encoding, content, sha256, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            documentId,
            version,
            row.id,
            row.currentRevision,
            title,
            source,
            sourceVersion,
            input.derivedFrom?.documentId ?? null,
            input.derivedFrom?.version ?? null,
            mediaType,
            input.content.encoding,
            bytes,
            hash,
            Date.now(),
          );
        this.#touch(row);
        this.#emit(row, "document.version_added", {
          documentId,
          version,
          revision: row.currentRevision,
          title,
          sha256: hash,
          kind: input.kind,
        });
        return documentOf(this.#document(row.id, documentId, version));
      })
      .immediate();
  }

  getDocument(
    input: RequirementArgs["getDocument"],
  ): RequirementResults["getDocument"] {
    const document = documentOf(
      this.#document(input.requirementId, input.documentId, input.version),
    );
    const row = this.#db
      .query<
        { encoding: "utf8" | "base64"; content: Uint8Array },
        [string, number]
      >(
        "SELECT encoding, content FROM requirement_document_version WHERE document_id = ? AND version = ?",
      )
      .get(input.documentId, input.version)!;
    return {
      document,
      content: {
        encoding: row.encoding,
        data: Buffer.from(row.content).toString(row.encoding),
      },
    };
  }

  setCandidate(input: RequirementArgs["setCandidate"]): RequirementDetail {
    const commitSha = sha(input.commitSha);
    const initial = this.#current(input);
    const repo = this.#repository(initial, input.repositoryId);
    const machine = this.#db
      .query<{ kind: string }, [string]>(
        "SELECT kind FROM machine WHERE id = ?",
      )
      .get(repo.machineId);
    if (machine?.kind !== "primary")
      throw new Error(
        "commit verification requires a repository on the host machine",
      );
    this.#verifyCommit(repo.path, commitSha);
    return this.#db
      .transaction(() => {
        const row = this.#current(input);
        this.#repository(row, input.repositoryId);
        const current = this.#candidates(row.id, row.currentRevision).get(
          repo.id,
        );
        if (current?.commitSha !== commitSha) {
          this.#insertCandidate(
            row.id,
            row.currentRevision,
            repo.id,
            commitSha,
          );
          this.#touch(row);
          this.#emit(row, "requirement.candidate_set", {
            revision: row.currentRevision,
            repositoryId: repo.id,
            commitSha,
          });
        }
        return this.get(row.id);
      })
      .immediate();
  }

  recordEvidence(input: RecordRequirementEvidenceInput): RequirementEvidence {
    const commitSha = sha(input.commitSha);
    const checkId = field(input.checkId, "check ID", 256);
    const summary = field(input.summary, "evidence summary", 10_000);
    const source = field(input.source, "evidence source", 4000);
    return this.#db
      .transaction(() => {
        const row = this.#current(input);
        const task = this.#linkedTask(row.id, input.taskId);
        if (task?.repositoryId !== input.repositoryId)
          throw new Error(
            "evidence repository must match the linked task workspace",
          );
        if (
          !this.#db
            .query(
              "SELECT 1 FROM requirement_criterion_task WHERE requirement_id = ? AND revision = ? AND criterion_id = ? AND task_id = ?",
            )
            .get(row.id, row.currentRevision, input.acceptanceId, input.taskId)
        )
          throw new Error(
            "link the task to the acceptance criterion before recording evidence",
          );
        if (
          this.#candidates(row.id, row.currentRevision).get(input.repositoryId)
            ?.commitSha !== commitSha
        )
          throw new Error("evidence must match the current Git candidate");
        const run = this.#db
          .query<
            {
              status: string;
              commitSha: string | null;
              repositoryId: string | null;
              finishedAt: number | null;
              requirementRevision: number | null;
            },
            [string, number, string, string, string]
          >(
            input.runKind === "runner_delivery"
              ? `SELECT 'completed' AS status, d.commit_sha AS commitSha,
                         d.repository_id AS repositoryId, COALESCE(p.observed_at, d.observed_at) AS finishedAt,
                         p.revision AS requirementRevision
                    FROM workbench_runner_delivery d JOIN task t ON t.id = d.task_id
                    LEFT JOIN workbench_runner_delivery_requirement p ON p.delivery_id = d.id
                         AND p.requirement_id = ? AND p.revision = ?
                   WHERE d.id = ? AND t.id = ? AND t.project_id = d.repository_id AND d.repository_id = ?`
              : `SELECT r.status, r.commit_sha AS commitSha, r.commit_repository_id AS repositoryId,
                        r.finished_at AS finishedAt, p.revision AS requirementRevision
              FROM task_run r JOIN task t ON t.id = r.task_id
              LEFT JOIN requirement_run_revision p ON p.run_id = r.id AND p.requirement_id = ? AND p.revision = ?
         WHERE r.id = ? AND t.id = ? AND t.project_id = ? AND r.agent_id IS NULL`,
          )
          .get(
            row.id,
            row.currentRevision,
            input.runId,
            input.taskId,
            input.repositoryId,
          );
        if (
          run === null ||
          run.finishedAt === null ||
          !["completed", "failed"].includes(run.status)
        )
          throw new Error(
            "evidence requires an ended executor run of the linked task",
          );
        if (input.verdict === "passed" && run.status !== "completed")
          throw new Error("passing evidence requires a completed executor run");
        if (
          run.commitSha !== commitSha ||
          run.repositoryId !== input.repositoryId
        )
          throw new Error(
            "the executor run did not record this clean Git commit",
          );
        const existing = this.#evidence(row.id, row.currentRevision).find(
          (evidence) =>
            evidence.acceptanceId === input.acceptanceId &&
            evidence.taskId === input.taskId &&
            evidence.runId === input.runId &&
            evidence.runKind === (input.runKind ?? "eta_run") &&
            evidence.commitSha === commitSha &&
            evidence.checkId === checkId,
        );
        if (existing !== undefined) {
          if (
            existing.kind === input.kind &&
            existing.verdict === input.verdict &&
            existing.summary === summary &&
            existing.source === source
          )
            return existing;
          throw new Error(
            "this check already has immutable evidence for the run and commit",
          );
        }
        if (run.requirementRevision !== row.currentRevision)
          throw new Error(
            `The executor run did not verify requirement revision ${row.currentRevision}. Resume the task and verify the current revision.`,
          );
        const id = this.#insertEvidence(
          row.id,
          row.currentRevision,
          { ...input, commitSha, checkId, summary, source },
          run.finishedAt,
        );
        this.#touch(row);
        this.#emit(
          row,
          "requirement.evidence_recorded",
          {
            evidenceId: id,
            revision: row.currentRevision,
            acceptanceId: input.acceptanceId,
            repositoryId: input.repositoryId,
            commitSha,
            verdict: input.verdict,
            kind: input.kind,
          },
          { taskId: input.taskId, runId: input.runId },
        );
        return this.#evidence(row.id, row.currentRevision).find(
          (evidence) => evidence.id === id,
        )!;
      })
      .immediate();
  }

  revokeEvidence(
    input: RequirementArgs["revokeEvidence"],
  ): RequirementEvidence {
    const reason = field(input.reason, "revocation reason", 4000);
    return this.#db
      .transaction(() => {
        const row = this.#row(input.requirementId);
        const lookup = this.#db
          .query<{ revision: number }, [string, string]>(
            "SELECT revision FROM requirement_evidence WHERE requirement_id = ? AND id = ?",
          )
          .get(row.id, input.evidenceId);
        if (lookup === null)
          throw new Error("evidence does not belong to this requirement");
        const now = Date.now();
        const changed = this.#db
          .query(
            `WITH RECURSIVE invalid(id) AS (
           SELECT ? UNION ALL SELECT e.id FROM requirement_evidence e JOIN invalid i ON e.carried_from = i.id
         )
         INSERT OR IGNORE INTO requirement_evidence_revocation (evidence_id, reason, created_at)
           SELECT id, ?, ? FROM invalid`,
          )
          .run(input.evidenceId, reason, now);
        if (changed.changes > 0) {
          const latest = this.#deliveries(row.id).find(
            (delivery) => delivery.revision === row.currentRevision,
          );
          const revoked = this.#evidence(row.id, row.currentRevision).filter(
            (evidence) => evidence.revoked !== null,
          );
          if (
            row.status === "accepted" &&
            latest?.evidenceIds.some((id) =>
              revoked.some((evidence) => evidence.id === id),
            )
          )
            this.#setStatus(row, "in_review");
          else this.#touch(row);
          this.#emit(row, "requirement.evidence_revoked", {
            evidenceId: input.evidenceId,
            revision: lookup.revision,
          });
        }
        return this.#evidence(row.id, lookup.revision).find(
          (evidence) => evidence.id === input.evidenceId,
        )!;
      })
      .immediate();
  }

  accept(input: RequirementArgs["accept"]): RequirementDelivery {
    const note = field(input.note, "acceptance note", 10_000);
    return this.#db
      .transaction(() => {
        const row = this.#current(input, false);
        if (row.status === "accepted") {
          const latest = this.#deliveries(row.id).find(
            (delivery) => delivery.revision === row.currentRevision,
          );
          if (latest?.note === note) return latest;
          throw new Error("this revision is already accepted");
        }
        if (row.status !== "in_review")
          throw new Error("a requirement must be in review before acceptance");
        const items = this.#criteria(row.id, row.currentRevision);
        if (items.length === 0 || items.some((item) => item.state !== "passed"))
          throw new Error(
            "all acceptance criteria need current passing evidence",
          );
        const candidates = [
          ...this.#candidates(row.id, row.currentRevision).values(),
        ];
        const active = this.#activeEvidence(row.id, row.currentRevision);
        const delivery: RequirementDelivery = {
          id: crypto.randomUUID(),
          revision: row.currentRevision,
          candidates,
          evidenceIds: active.map((evidence) => evidence.id),
          note,
          acceptedAt: Date.now(),
        };
        this.#db
          .query(
            "INSERT INTO requirement_delivery (id, requirement_id, revision, candidates, evidence_ids, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
          )
          .run(
            delivery.id,
            row.id,
            row.currentRevision,
            JSON.stringify(candidates),
            JSON.stringify(delivery.evidenceIds),
            note,
            delivery.acceptedAt,
          );
        this.#setStatus(row, "accepted");
        this.#emit(row, "requirement.accepted", {
          revision: row.currentRevision,
          deliveryId: delivery.id,
        });
        return delivery;
      })
      .immediate();
  }

  #row(id: string): RequirementRow {
    const row = this.#db
      .query<RequirementRow, [string]>(`${REQUIREMENT_ROW} WHERE id = ?`)
      .get(id);
    if (row === null) throw new Error("no such requirement");
    return row;
  }

  #current(input: RequirementRevisionTarget, writable = true): RequirementRow {
    const row = this.#row(input.requirementId);
    if (row.currentRevision !== input.expectedRevision)
      throw new Error(`requirement revision changed to ${row.currentRevision}`);
    if (writable && (row.status === "accepted" || row.status === "archived"))
      throw new Error(
        "revise the requirement before changing its accepted or archived work",
      );
    return row;
  }

  #summary(row: RequirementRow): RequirementSummary {
    const items = this.#criteria(row.id, row.currentRevision);
    return {
      ...row,
      title: this.#revision(row.id, row.currentRevision).title,
      acceptance: {
        met: items.filter((item) => item.state === "passed").length,
        total: items.length,
      },
    };
  }

  #revision(id: string, version: number): RequirementRevision {
    const revision = this.#db
      .query<RequirementRevision, [string, number]>(
        "SELECT id, version, title, spec, change_note AS changeNote, created_at AS createdAt FROM requirement_revision WHERE requirement_id = ? AND version = ?",
      )
      .get(id, version);
    if (revision === null) throw new Error("no such requirement revision");
    return revision;
  }

  #insertRevision(
    row: RequirementRow,
    version: number,
    rawTitle: string,
    spec: string,
    changeNote: string,
  ): RequirementRevision {
    const title = field(rawTitle, "requirement title", 240);
    if (!spec.trim() || spec.length > MAX_SPEC)
      throw new Error(`spec must contain between 1 and ${MAX_SPEC} characters`);
    this.#db
      .query(
        "INSERT INTO requirement_revision (requirement_id, version, id, title, spec, change_note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        row.id,
        version,
        crypto.randomUUID(),
        title,
        spec,
        field(changeNote, "change note", 10_000),
        Date.now(),
      );
    return this.#revision(row.id, version);
  }

  #itemRows(id: string, version: number): CriterionRow[] {
    return this.#db
      .query<CriterionRow, [string, number]>(
        "SELECT id, title, description FROM requirement_criterion WHERE requirement_id = ? AND revision = ? ORDER BY position",
      )
      .all(id, version);
  }

  #insertItems(
    id: string,
    version: number,
    inputs: RequirementItemInput[],
    previous: CriterionRow[],
    previousVersion: number,
  ): Set<string> {
    if (inputs.length > MAX_ITEMS)
      throw new Error(
        `a requirement supports at most ${MAX_ITEMS} acceptance criteria`,
      );
    const priorItems = new Map(previous.map((item) => [item.id, item]));
    const unchanged = new Set<string>();
    const used = new Set<string>();
    for (const [position, input] of inputs.entries()) {
      const itemId = input.id ?? crypto.randomUUID();
      const prior = priorItems.get(itemId);
      if (input.id !== undefined && prior === undefined)
        throw new Error(
          "criterion ID must identify a criterion in the previous revision",
        );
      if (used.has(itemId))
        throw new Error("a criterion ID may occur once per revision");
      used.add(itemId);
      const title = field(input.title, "criterion title", 500);
      const description = optionalField(
        input.description,
        "criterion description",
        10_000,
      );
      this.#db
        .query(
          "INSERT INTO requirement_criterion (requirement_id, revision, id, title, description, position) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .run(id, version, itemId, title, description, position);
      if (prior === undefined) continue;
      this.#db
        .query(
          `INSERT INTO requirement_criterion_task (requirement_id, revision, criterion_id, task_id)
          SELECT requirement_id, ?, criterion_id, task_id FROM requirement_criterion_task
          WHERE requirement_id = ? AND revision = ? AND criterion_id = ?`,
        )
        .run(version, id, previousVersion, itemId);
      if (prior.title === title && prior.description === description)
        unchanged.add(itemId);
    }
    return unchanged;
  }

  #carryEvidence(
    row: RequirementRow,
    version: number,
    carry: Set<string>,
  ): void {
    if (carry.size === 0) return;
    const passing = new Set(
      this.#criteria(row.id, row.currentRevision)
        .filter((item) => item.state === "passed")
        .map((item) => item.id),
    );
    for (const id of carry)
      if (!passing.has(id))
        throw new Error("only current passing evidence may be carried");
    const candidates = new Set<string>();
    for (const evidence of this.#activeEvidence(row.id, row.currentRevision)) {
      if (!carry.has(evidence.acceptanceId)) continue;
      if (!candidates.has(evidence.repositoryId)) {
        this.#insertCandidate(
          row.id,
          version,
          evidence.repositoryId,
          evidence.commitSha,
        );
        candidates.add(evidence.repositoryId);
      }
      this.#insertEvidence(
        row.id,
        version,
        evidence,
        evidence.runFinishedAt,
        evidence.id,
      );
    }
  }

  #criteria(id: string, version: number): RequirementCriterion[] {
    const links = this.#db
      .query<{ criterionId: string; taskId: string }, [string, number]>(
        `SELECT criterion_id AS criterionId, task_id AS taskId FROM requirement_criterion_task
       WHERE requirement_id = ? AND revision = ? ORDER BY task_id`,
      )
      .all(id, version);
    const evidence = this.#activeEvidence(id, version);
    return this.#itemRows(id, version).map((item) => {
      const taskIds = links
        .filter((link) => link.criterionId === item.id)
        .map((link) => link.taskId);
      const checks = evidence.filter((entry) => entry.acceptanceId === item.id);
      let state: RequirementCriterion["state"] = "pending";
      if (taskIds.length === 0) state = "unlinked";
      else if (checks.some((check) => check.verdict === "failed"))
        state = "failed";
      else if (
        taskIds.every((taskId) =>
          checks.some(
            (check) => check.taskId === taskId && check.verdict === "passed",
          ),
        )
      )
        state = "passed";
      return { ...item, taskIds, state };
    });
  }

  #project(id: string) {
    const project = this.#projects.get(id);
    if (project?.kind !== "project")
      throw new Error("no such project workspace");
    return project;
  }

  #repository(row: RequirementRow, repositoryId: string) {
    if (
      row.projectId !== repositoryId &&
      !this.#db
        .query(
          "SELECT 1 FROM requirement_project_repository WHERE project_id = ? AND repository_id = ?",
        )
        .get(row.projectId, repositoryId)
    )
      throw new Error("repository is not linked to the requirement's project");
    return this.#project(repositoryId);
  }

  #linkedTask(id: string, taskId: string): RequirementTaskLink | null {
    return this.#db
      .query<RequirementTaskLink, [string, string]>(
        `SELECT task_id AS taskId, task_number AS taskNumber, title, repository_id AS repositoryId
       FROM requirement_task WHERE requirement_id = ? AND task_id = ?`,
      )
      .get(id, taskId);
  }

  #document(id: string, documentId: string, version: number): DocumentRow {
    const row = this.#db
      .query<DocumentRow, [string, string, number]>(
        `SELECT ${DOCUMENT_COLUMNS} FROM requirement_document_version v JOIN requirement_document d ON d.id = v.document_id
       WHERE v.requirement_id = ? AND v.document_id = ? AND v.version = ?`,
      )
      .get(id, documentId, version);
    if (row === null)
      throw new Error("no such document version in this requirement");
    return row;
  }

  #candidateHistory(id: string, version: number): RequirementCandidate[] {
    return this.#db
      .query<RequirementCandidate, [string, number]>(
        `SELECT repository_id AS repositoryId, commit_sha AS commitSha, created_at AS createdAt
       FROM requirement_candidate WHERE requirement_id = ? AND revision = ? ORDER BY ordinal DESC`,
      )
      .all(id, version);
  }

  #candidates(id: string, version: number): Map<string, RequirementCandidate> {
    const current = new Map<string, RequirementCandidate>();
    for (const candidate of this.#candidateHistory(id, version))
      if (!current.has(candidate.repositoryId))
        current.set(candidate.repositoryId, candidate);
    return current;
  }

  #insertCandidate(
    id: string,
    version: number,
    repositoryId: string,
    commitSha: string,
  ): void {
    this.#db
      .query(
        "INSERT INTO requirement_candidate (requirement_id, revision, repository_id, commit_sha, created_at) VALUES (?, ?, ?, ?, ?)",
      )
      .run(id, version, repositoryId, commitSha, Date.now());
  }

  #verifyCommit(path: string, commitSha: string): void {
    let got: string;
    try {
      got = execFileSync(
        "git",
        [
          "--no-replace-objects",
          "-C",
          path,
          "rev-parse",
          "--verify",
          "--end-of-options",
          `${commitSha}^{commit}`,
        ],
        {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
          timeout: 3000,
        },
      ).trim();
    } catch {
      throw new Error("commit does not exist in the linked Git repository");
    }
    if (got !== commitSha)
      throw new Error("commit SHA must identify the Git commit object");
  }

  #evidence(id: string, version: number): RequirementEvidence[] {
    return this.#db
      .query<EvidenceRow, [string, number]>(
        `SELECT ${EVIDENCE_COLUMNS} FROM requirement_evidence e
       LEFT JOIN requirement_evidence_revocation r ON r.evidence_id = e.id
       WHERE e.requirement_id = ? AND e.revision = ? ORDER BY e.rowid DESC`,
      )
      .all(id, version)
      .map(evidenceOf);
  }

  #activeEvidence(id: string, version: number): RequirementEvidence[] {
    const candidates = this.#candidates(id, version);
    const checks = new Set<string>();
    const active: RequirementEvidence[] = [];
    const ordered = this.#evidence(id, version).sort(
      (a, b) => b.runFinishedAt - a.runFinishedAt,
    );
    for (const evidence of ordered) {
      if (
        evidence.runFinishedAt === 0 ||
        candidates.get(evidence.repositoryId)?.commitSha !== evidence.commitSha
      )
        continue;
      const key = JSON.stringify([
        evidence.acceptanceId,
        evidence.taskId,
        evidence.checkId,
      ]);
      if (checks.has(key)) continue;
      checks.add(key);
      if (evidence.revoked === null) active.push(evidence);
    }
    return active;
  }

  #insertEvidence(
    requirementId: string,
    version: number,
    evidence: Omit<
      RecordRequirementEvidenceInput,
      keyof RequirementRevisionTarget
    >,
    runFinishedAt: number,
    carriedFrom: string | null = null,
  ): string {
    const id = crypto.randomUUID();
    this.#db
      .query(
        `INSERT INTO requirement_evidence
        (id, requirement_id, revision, criterion_id, task_id, run_id, run_kind, repository_id, commit_sha, check_id, kind, verdict, summary, source, carried_from, run_finished_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        requirementId,
        version,
        evidence.acceptanceId,
        evidence.taskId,
        evidence.runId,
        evidence.runKind ?? "eta_run",
        evidence.repositoryId,
        evidence.commitSha,
        evidence.checkId,
        evidence.kind,
        evidence.verdict,
        evidence.summary,
        evidence.source,
        carriedFrom,
        runFinishedAt,
        Date.now(),
      );
    return id;
  }

  #deliveries(id: string): RequirementDelivery[] {
    return this.#db
      .query<DeliveryRow, [string]>(
        `SELECT id, revision, candidates, evidence_ids AS evidenceIds, note, created_at AS acceptedAt FROM requirement_delivery
       WHERE requirement_id = ? ORDER BY rowid DESC`,
      )
      .all(id)
      .map((delivery) => ({
        ...delivery,
        candidates: JSON.parse(delivery.candidates) as RequirementCandidate[],
        evidenceIds: JSON.parse(delivery.evidenceIds) as string[],
      }));
  }

  #setStatus(row: RequirementRow, status: RequirementStatus): void {
    this.#db
      .query(
        "UPDATE requirement SET status = ?, updated_at = MAX(updated_at + 1, ?) WHERE id = ?",
      )
      .run(status, Date.now(), row.id);
    this.#emit(row, "requirement.status_changed", {
      from: row.status,
      to: status,
      revision: row.currentRevision,
    });
  }

  #touch(row: RequirementRow): void {
    this.#db
      .query(
        "UPDATE requirement SET updated_at = MAX(updated_at + 1, ?) WHERE id = ?",
      )
      .run(Date.now(), row.id);
  }

  #emit(
    row: RequirementRow,
    type: string,
    payload: Record<string, unknown>,
    refs: Pick<WorkbenchEventInput, "taskId" | "runId"> = {},
  ): void {
    this.#events.append({
      projectId: row.projectId,
      requirementId: row.id,
      type,
      source: "requirements",
      payload,
      ...refs,
    });
  }
}
