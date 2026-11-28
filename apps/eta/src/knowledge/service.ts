import type { Database } from "bun:sqlite";
import type {
  WorkbenchEvent,
  WorkbenchEventStore,
} from "../workbench-events/store";
import type {
  DreamingBatch,
  DreamingDocument,
  DreamingResult,
  DreamKind,
  DreamRun,
  DreamSchedule,
  DreamScheduleInput,
  KnowledgeCandidate,
  KnowledgeRevision,
  KnowledgeSource,
  Proposal,
  SourceInput,
} from "./types";
import { createHash } from "node:crypto";
import { checkSchedule, nextRunAfter } from "../routines/schedule";
import { projectRetrospective, RETROSPECTIVE_WEEK_MS } from "./retrospective";
import {
  boundedLimit,
  dreamKind,
  limitedText,
  normalizedProposal,
  slugOf,
} from "./validation";

interface SourceRow {
  id: string;
  project_id: string;
  title: string;
  origin: string;
  source_version: string;
  body: string;
  sha256: string;
  event_sequence: number;
  created_at: number;
}

interface RevisionRow {
  project_id: string;
  slug: string;
  version: number;
  title: string;
  body: string;
  source_ids_json: string;
  event_sequences_json: string;
  candidate_id: string | null;
  rollback_from: number | null;
  created_at: number;
}

interface CandidateRow {
  id: string;
  project_id: string;
  slug: string;
  title: string;
  body: string;
  rationale: string;
  base_version: number;
  source_ids_json: string;
  event_sequences_json: string;
  dream_run_id: string | null;
  state: KnowledgeCandidate["state"];
  created_at: number;
  reviewed_at: number | null;
  review_note: string | null;
  published_version: number | null;
}

interface ScheduleRow {
  project_id: string;
  kind: DreamKind;
  schedule_json: string;
  timezone: string;
  enabled: number;
  next_due_at: number;
  retry_after: number | null;
  last_sequence: number;
}

interface DreamRunRow {
  id: string;
  project_id: string;
  kind: DreamKind;
  state: DreamRun["state"];
  due_at: number;
  from_sequence: number;
  through_sequence: number;
  has_more: number;
  schedule_json: string;
  timezone: string;
  lease_until: number;
  started_at: number;
  ended_at: number | null;
  report: string | null;
  error: string | null;
}

const sourceOf = (row: SourceRow): KnowledgeSource => ({
  id: row.id,
  projectId: row.project_id,
  title: row.title,
  origin: row.origin,
  sourceVersion: row.source_version,
  body: row.body,
  sha256: row.sha256,
  eventSequence: row.event_sequence,
  createdAt: row.created_at,
});

const revisionOf = (row: RevisionRow): KnowledgeRevision => ({
  projectId: row.project_id,
  slug: row.slug,
  version: row.version,
  title: row.title,
  body: row.body,
  sourceIds: JSON.parse(row.source_ids_json) as string[],
  eventSequences: JSON.parse(row.event_sequences_json) as number[],
  candidateId: row.candidate_id,
  rollbackFrom: row.rollback_from,
  createdAt: row.created_at,
});

const candidateOf = (row: CandidateRow): KnowledgeCandidate => ({
  id: row.id,
  projectId: row.project_id,
  slug: row.slug,
  title: row.title,
  body: row.body,
  rationale: row.rationale,
  baseVersion: row.base_version,
  sourceIds: JSON.parse(row.source_ids_json) as string[],
  eventSequences: JSON.parse(row.event_sequences_json) as number[],
  dreamRunId: row.dream_run_id,
  state: row.state,
  createdAt: row.created_at,
  reviewedAt: row.reviewed_at,
  reviewNote: row.review_note,
  publishedVersion: row.published_version,
});

const scheduleOf = (row: ScheduleRow): DreamSchedule => ({
  projectId: row.project_id,
  kind: row.kind,
  schedule: JSON.parse(row.schedule_json) as DreamScheduleInput["schedule"],
  timezone: row.timezone,
  enabled: row.enabled === 1,
  nextDueAt: row.next_due_at,
  retryAfter: row.retry_after,
  lastSequence: row.last_sequence,
});

const dreamRunOf = (row: DreamRunRow): DreamRun => ({
  id: row.id,
  projectId: row.project_id,
  kind: row.kind,
  state: row.state,
  dueAt: row.due_at,
  fromSequence: row.from_sequence,
  throughSequence: row.through_sequence,
  hasMore: row.has_more === 1,
  leaseUntil: row.lease_until,
  startedAt: row.started_at,
  endedAt: row.ended_at,
  report: row.report,
  error: row.error,
});

const DREAM_BATCH_SIZE = 30;
const RETRY_DELAY_MS = 5 * 60_000;

export class KnowledgeService {
  readonly #db: Database;
  readonly #events: WorkbenchEventStore;
  readonly #now: () => number;
  readonly #evidence:
    | ((event: WorkbenchEvent) => DreamingDocument | undefined)
    | undefined;

  constructor(
    db: Database,
    options: {
      events: WorkbenchEventStore;
      now?: () => number;
      evidence?:
        | ((event: WorkbenchEvent) => DreamingDocument | undefined)
        | undefined;
    },
  ) {
    this.#db = db;
    this.#events = options.events;
    this.#now = options.now ?? Date.now;
    this.#evidence = options.evidence;
  }

  addSource(input: SourceInput): KnowledgeSource {
    const title = limitedText(input.title, "source title", 200).trim();
    const origin = limitedText(input.origin, "source origin", 2_000).trim();
    const sourceVersion = limitedText(
      input.sourceVersion,
      "source version",
      200,
    ).trim();
    const body = limitedText(input.body, "source body", 256_000);
    const sha256 = createHash("sha256").update(body).digest("hex");
    return this.#db
      .transaction(() => {
        this.#activeProject(input.projectId);
        const prior = this.#db
          .query<SourceRow, [string, string, string]>(
            "SELECT * FROM knowledge_source WHERE project_id = ? AND origin = ? AND source_version = ?",
          )
          .get(input.projectId, origin, sourceVersion);
        if (prior !== null) {
          if (prior.sha256 !== sha256 || prior.title !== title)
            throw new Error(
              "this source version is already recorded with different content",
            );
          return sourceOf(prior);
        }
        const id = crypto.randomUUID();
        const createdAt = this.#now();
        const event = this.#events.append({
          projectId: input.projectId,
          type: "knowledge.source_added",
          source: "knowledge",
          payload: { id, title, origin, sourceVersion, sha256 },
          occurredAt: createdAt,
        });
        const row = this.#db
          .query<
            SourceRow,
            [
              string,
              string,
              string,
              string,
              string,
              string,
              string,
              number,
              number,
            ]
          >(
            `INSERT INTO knowledge_source (
          id, project_id, title, origin, source_version, body, sha256, event_sequence, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
          )
          .get(
            id,
            input.projectId,
            title,
            origin,
            sourceVersion,
            body,
            sha256,
            event.sequence,
            createdAt,
          );
        return sourceOf(row!);
      })
      .immediate();
  }

  source(projectId: string, sourceId: string): KnowledgeSource | undefined {
    const row = this.#db
      .query<SourceRow, [string, string]>(
        "SELECT * FROM knowledge_source WHERE project_id = ? AND id = ?",
      )
      .get(projectId, sourceId);
    return row === null ? undefined : sourceOf(row);
  }

  sources(projectId: string, limit = 50): KnowledgeSource[] {
    return this.#db
      .query<SourceRow, [string, number]>(
        "SELECT * FROM knowledge_source WHERE project_id = ? ORDER BY event_sequence DESC LIMIT ?",
      )
      .all(projectId, boundedLimit(limit))
      .map(sourceOf);
  }

  current(projectId: string, search = "", limit = 50): KnowledgeRevision[] {
    const term = search.trim();
    if (term.length > 500) throw new Error("knowledge search is too long");
    return this.#db
      .query<RevisionRow, [string, string, string, string, number]>(
        `SELECT current.* FROM knowledge_revision current
       WHERE current.project_id = ? AND current.version = (
         SELECT MAX(version) FROM knowledge_revision
         WHERE project_id = current.project_id AND slug = current.slug
       ) AND (? = '' OR instr(lower(current.title), lower(?)) > 0 OR instr(lower(current.body), lower(?)) > 0)
       ORDER BY current.created_at DESC, current.slug LIMIT ?`,
      )
      .all(projectId, term, term, term, boundedLimit(limit))
      .map(revisionOf);
  }

  history(projectId: string, slug: string, limit = 50): KnowledgeRevision[] {
    return this.#db
      .query<RevisionRow, [string, string, number]>(
        "SELECT * FROM knowledge_revision WHERE project_id = ? AND slug = ? ORDER BY version DESC LIMIT ?",
      )
      .all(projectId, slugOf(slug), boundedLimit(limit))
      .map(revisionOf);
  }

  revision(
    projectId: string,
    slug: string,
    version: number,
  ): KnowledgeRevision | undefined {
    if (!Number.isSafeInteger(version) || version < 1)
      throw new Error("knowledge version must be a positive integer");
    const row = this.#db
      .query<RevisionRow, [string, string, number]>(
        "SELECT * FROM knowledge_revision WHERE project_id = ? AND slug = ? AND version = ?",
      )
      .get(projectId, slugOf(slug), version);
    return row === null ? undefined : revisionOf(row);
  }

  candidates(projectId: string, limit = 50): KnowledgeCandidate[] {
    return this.#db
      .query<CandidateRow, [string, number]>(
        "SELECT * FROM knowledge_candidate WHERE project_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?",
      )
      .all(projectId, boundedLimit(limit))
      .map(candidateOf);
  }

  propose(projectId: string, proposal: Proposal): KnowledgeCandidate {
    return this.#db
      .transaction(() => {
        this.#activeProject(projectId);
        return this.#stage(projectId, normalizedProposal(proposal), null);
      })
      .immediate();
  }

  /** Publication is exclusive to a review call; a processor can only stage candidates. */
  publish(
    projectId: string,
    candidateId: string,
    note = "",
  ): KnowledgeRevision {
    this.#checkNote(note);
    return this.#db
      .transaction(() => {
        this.#activeProject(projectId);
        const candidate = this.#candidate(projectId, candidateId);
        if (candidate.publishedVersion !== null)
          return this.revision(
            projectId,
            candidate.slug,
            candidate.publishedVersion,
          )!;
        if (candidate.state !== "pending")
          throw new Error("knowledge candidate was rejected");
        const latest = this.history(projectId, candidate.slug, 1)[0];
        if ((latest?.version ?? 0) !== candidate.baseVersion)
          throw new Error(
            "knowledge changed since this candidate was proposed",
          );
        const now = this.#now();
        const result = this.#writeRevision({
          ...candidate,
          version: candidate.baseVersion + 1,
          candidateId,
          rollbackFrom: null,
          createdAt: now,
        });
        this.#db
          .query(
            "UPDATE knowledge_candidate SET state = 'published', reviewed_at = ?, review_note = ?, published_version = ? WHERE id = ?",
          )
          .run(now, note.trim() || null, result.version, candidateId);
        return result;
      })
      .immediate();
  }

  reject(
    projectId: string,
    candidateId: string,
    note = "",
  ): KnowledgeCandidate {
    this.#checkNote(note);
    return this.#db
      .transaction(() => {
        this.#activeProject(projectId);
        const candidate = this.#candidate(projectId, candidateId);
        if (candidate.state === "rejected") return candidate;
        if (candidate.state !== "pending")
          throw new Error("knowledge candidate was published");
        this.#db
          .query(
            "UPDATE knowledge_candidate SET state = 'rejected', reviewed_at = ?, review_note = ? WHERE id = ?",
          )
          .run(this.#now(), note.trim() || null, candidateId);
        return this.#candidate(projectId, candidateId);
      })
      .immediate();
  }

  rollback(
    projectId: string,
    slug: string,
    version: number,
    expectedVersion: number,
  ): KnowledgeRevision {
    return this.#db
      .transaction(() => {
        this.#activeProject(projectId);
        const prior = this.revision(projectId, slug, version);
        const latest = this.history(projectId, slug, 1)[0];
        if (prior === undefined || latest === undefined)
          throw new Error("unknown knowledge revision");
        if (latest.version !== expectedVersion)
          throw new Error("knowledge changed since review");
        if (version === expectedVersion)
          throw new Error("the selected revision is already current");
        return this.#writeRevision({
          ...prior,
          version: latest.version + 1,
          candidateId: null,
          rollbackFrom: version,
          createdAt: this.#now(),
        });
      })
      .immediate();
  }

  schedules(projectId: string): DreamSchedule[] {
    return this.#db
      .query<ScheduleRow, [string]>(
        "SELECT * FROM dream_schedule WHERE project_id = ? ORDER BY kind",
      )
      .all(projectId)
      .map(scheduleOf);
  }

  configure(input: DreamScheduleInput): DreamSchedule {
    const now = this.#now();
    dreamKind(input.kind);
    checkSchedule(input.schedule, input.timezone, now);
    const dueAt = nextRunAfter(input.schedule, input.timezone, now)!;
    return this.#db
      .transaction(() => {
        this.#activeProject(input.projectId);
        const row = this.#db
          .query<ScheduleRow, [string, DreamKind]>(
            "SELECT * FROM dream_schedule WHERE project_id = ? AND kind = ?",
          )
          .get(input.projectId, input.kind);
        const scheduleJson = JSON.stringify(input.schedule);
        if (
          row !== null &&
          row.schedule_json === scheduleJson &&
          row.timezone === input.timezone &&
          row.enabled === Number(input.enabled)
        )
          return scheduleOf(row);
        const saved = this.#db
          .query<
            ScheduleRow,
            [string, DreamKind, string, string, number, number]
          >(
            `INSERT INTO dream_schedule (project_id, kind, schedule_json, timezone, enabled, next_due_at)
         VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (project_id, kind) DO UPDATE SET
         schedule_json = excluded.schedule_json, timezone = excluded.timezone,
         enabled = excluded.enabled, next_due_at = excluded.next_due_at, retry_after = NULL RETURNING *`,
          )
          .get(
            input.projectId,
            input.kind,
            scheduleJson,
            input.timezone,
            Number(input.enabled),
            dueAt,
          );
        return scheduleOf(saved!);
      })
      .immediate();
  }

  /** The operator can make an enabled schedule due now without changing its cron expression. */
  requestRun(projectId: string, kind: DreamKind): DreamSchedule {
    return this.#db
      .transaction(() => {
        this.#activeProject(projectId);
        const schedule = this.#dreamSchedule(projectId, kind);
        if (schedule.enabled !== 1)
          throw new Error("Dreaming schedule is disabled");
        const active = this.#db
          .query(
            "SELECT 1 FROM dream_run WHERE project_id = ? AND kind = ? AND state = 'running'",
          )
          .get(projectId, kind);
        if (active !== null) return scheduleOf(schedule);
        const saved = this.#db
          .query<ScheduleRow, [number, string, DreamKind]>(
            "UPDATE dream_schedule SET next_due_at = min(next_due_at, ?), retry_after = NULL WHERE project_id = ? AND kind = ? RETURNING *",
          )
          .get(this.#now(), projectId, kind);
        return scheduleOf(saved!);
      })
      .immediate();
  }

  dreamRuns(projectId: string, limit = 30): DreamRun[] {
    return this.#db
      .query<DreamRunRow, [string, number]>(
        "SELECT * FROM dream_run WHERE project_id = ? ORDER BY started_at DESC, rowid DESC LIMIT ?",
      )
      .all(projectId, boundedLimit(limit))
      .map(dreamRunOf);
  }

  retrospective(projectId: string, from?: number, to = this.#now()) {
    return projectRetrospective(
      this.#db,
      projectId,
      from ?? Math.max(0, to - RETROSPECTIVE_WEEK_MS),
      to,
    );
  }

  expireRuns(now: number): void {
    this.#db
      .query(
        `UPDATE dream_run SET state = 'failed', ended_at = ?, error = 'Dreaming lease expired before completion'
       WHERE state = 'running' AND lease_until <= ?`,
      )
      .run(now, now);
  }

  /** Persist a bounded range and a lease before processing. Old leases cannot publish late results. */
  claim(now: number, leaseMs: number): DreamingBatch | undefined {
    if (
      !Number.isSafeInteger(now) ||
      !Number.isSafeInteger(leaseMs) ||
      leaseMs <= 0
    )
      throw new Error("invalid Dreaming time or lease");
    return this.#db
      .transaction(() => {
        this.expireRuns(now);
        const scheduleRow = this.#db
          .query<ScheduleRow, [number, number]>(
            `SELECT dream_schedule.* FROM dream_schedule JOIN project ON project.id = dream_schedule.project_id
         WHERE project.kind = 'project' AND project.archived = 0
           AND dream_schedule.enabled = 1 AND dream_schedule.next_due_at <= ?
           AND (dream_schedule.retry_after IS NULL OR dream_schedule.retry_after <= ?)
           AND NOT EXISTS (
             SELECT 1 FROM dream_run WHERE state = 'running' AND project_id = dream_schedule.project_id
           )
         ORDER BY dream_schedule.next_due_at, dream_schedule.project_id, dream_schedule.kind LIMIT 1`,
          )
          .get(now, now);
        if (scheduleRow === null) return undefined;
        const schedule = scheduleOf(scheduleRow);
        const events = this.#events.after(
          schedule.projectId,
          schedule.lastSequence,
          DREAM_BATCH_SIZE + 1,
        );
        const hasMore = events.length > DREAM_BATCH_SIZE;
        if (hasMore) events.pop();
        const through = events.at(-1)?.sequence ?? schedule.lastSequence;
        const row = this.#db
          .query<
            DreamRunRow,
            [
              string,
              string,
              DreamKind,
              number,
              number,
              number,
              number,
              string,
              string,
              number,
              number,
            ]
          >(
            `INSERT INTO dream_run (
          id, project_id, kind, state, due_at, from_sequence, through_sequence, has_more,
          schedule_json, timezone, lease_until, started_at
        ) VALUES (?, ?, ?, 'running', ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
          )
          .get(
            crypto.randomUUID(),
            schedule.projectId,
            schedule.kind,
            schedule.nextDueAt,
            schedule.lastSequence,
            through,
            Number(hasMore),
            scheduleRow.schedule_json,
            schedule.timezone,
            now + leaseMs,
            now,
          );
        return {
          run: dreamRunOf(row!),
          events,
          documents: events.flatMap((event) => {
            const evidence = this.#evidence?.(event);
            return evidence === undefined ? [] : [evidence];
          }),
          sources: this.#db
            .query<SourceRow, [string, number, number]>(
              "SELECT * FROM knowledge_source WHERE project_id = ? AND event_sequence > ? AND event_sequence <= ? ORDER BY event_sequence",
            )
            .all(schedule.projectId, schedule.lastSequence, through)
            .map(sourceOf),
          knowledge: this.current(schedule.projectId, "", 30),
          retrospective:
            schedule.kind === "deep"
              ? this.retrospective(schedule.projectId, undefined, now)
              : null,
        };
      })
      .immediate();
  }

  complete(
    batch: DreamingBatch,
    result: DreamingResult,
    now: number,
  ): DreamRun {
    if (!Array.isArray(result.proposals) || result.proposals.length > 8)
      throw new Error("a Dreaming batch may propose up to eight changes");
    const report = limitedText(result.report, "Dreaming report", 16_000);
    const proposals = result.proposals.map(normalizedProposal);
    if (
      new Set(proposals.map((proposal) => proposal.slug)).size !==
      proposals.length
    )
      throw new Error(
        "Dreaming may propose only one change per knowledge page in each batch",
      );
    return this.#db
      .transaction(() => {
        const run = this.#liveRun(batch.run.id, now);
        this.#activeProject(run.project_id);
        const scheduleRow = this.#dreamSchedule(run.project_id, run.kind);
        if (
          !scheduleRow.enabled ||
          scheduleRow.schedule_json !== run.schedule_json ||
          scheduleRow.timezone !== run.timezone ||
          scheduleRow.next_due_at !== run.due_at
        )
          throw new Error(
            "Dreaming schedule changed while this batch was running",
          );
        const sources = new Set(batch.sources.map((source) => source.id));
        const sequences = new Set(batch.events.map((event) => event.sequence));
        for (const proposal of proposals) {
          if (
            proposal.sourceIds.some((id) => !sources.has(id)) ||
            proposal.eventSequences.some((sequence) => !sequences.has(sequence))
          )
            throw new Error(
              "Dreaming can only cite sources and events from its captured batch",
            );
          const current = this.history(run.project_id, proposal.slug, 1)[0];
          if (
            current !== undefined &&
            current.title === proposal.title &&
            current.body === proposal.body
          )
            continue;
          const baseVersion =
            batch.knowledge.find((entry) => entry.slug === proposal.slug)
              ?.version ?? 0;
          this.#stage(run.project_id, proposal, run.id, baseVersion);
        }
        const dueAt =
          run.has_more === 1
            ? run.due_at
            : nextRunAfter(
                scheduleOf(scheduleRow).schedule,
                scheduleRow.timezone,
                now,
              );
        if (dueAt === undefined)
          throw new Error("Dreaming schedule no longer has a next occurrence");
        this.#db
          .query(
            `UPDATE dream_schedule SET last_sequence = ?, next_due_at = ?, retry_after = NULL
         WHERE project_id = ? AND kind = ?`,
          )
          .run(run.through_sequence, dueAt, run.project_id, run.kind);
        const row = this.#db
          .query<DreamRunRow, [string, number, string]>(
            "UPDATE dream_run SET state = 'completed', report = ?, ended_at = ? WHERE id = ? RETURNING *",
          )
          .get(report, now, run.id);
        // A Dreaming completion is itself durable in dream_run. Keep it out of the input feed.
        return dreamRunOf(row!);
      })
      .immediate();
  }

  fail(runId: string, reason: string, now: number): void {
    this.#db
      .transaction(() => {
        const run = this.#db
          .query<DreamRunRow, [number, string, string]>(
            `UPDATE dream_run SET state = 'failed', ended_at = ?, error = ?
         WHERE id = ? AND state = 'running' RETURNING *`,
          )
          .get(now, reason.slice(0, 4_000), runId);
        if (run === null) return;
        this.#db
          .query(
            `UPDATE dream_schedule SET retry_after = ?
         WHERE project_id = ? AND kind = ? AND next_due_at = ? AND schedule_json = ? AND timezone = ?`,
          )
          .run(
            now + RETRY_DELAY_MS,
            run.project_id,
            run.kind,
            run.due_at,
            run.schedule_json,
            run.timezone,
          );
      })
      .immediate();
  }

  #activeProject(projectId: string): void {
    if (
      this.#db
        .query(
          "SELECT 1 FROM project WHERE id = ? AND kind = 'project' AND archived = 0",
        )
        .get(projectId) === null
    )
      throw new Error(
        "project is missing, archived or an agent's private workspace",
      );
  }

  #liveRun(id: string, now: number): DreamRunRow {
    const row = this.#db
      .query<DreamRunRow, [string, number]>(
        "SELECT * FROM dream_run WHERE id = ? AND state = 'running' AND lease_until > ?",
      )
      .get(id, now);
    if (row === null) throw new Error("Dreaming run is no longer active");
    return row;
  }

  #dreamSchedule(projectId: string, kind: DreamKind): ScheduleRow {
    const row = this.#db
      .query<ScheduleRow, [string, DreamKind]>(
        "SELECT * FROM dream_schedule WHERE project_id = ? AND kind = ?",
      )
      .get(projectId, kind);
    if (row === null) throw new Error("Dreaming schedule is missing");
    return row;
  }

  #checkNote(note: string): void {
    if (note.length > 4_000)
      throw new Error("knowledge review note is too long");
  }

  #candidate(projectId: string, candidateId: string): KnowledgeCandidate {
    const row = this.#db
      .query<CandidateRow, [string, string]>(
        "SELECT * FROM knowledge_candidate WHERE project_id = ? AND id = ?",
      )
      .get(projectId, candidateId);
    if (row === null) throw new Error("unknown knowledge candidate");
    return candidateOf(row);
  }

  #stage(
    projectId: string,
    proposal: Required<Proposal>,
    dreamId: string | null,
    baseVersion = this.history(projectId, proposal.slug, 1)[0]?.version ?? 0,
  ): KnowledgeCandidate {
    if (
      proposal.sourceIds.some(
        (id) => this.source(projectId, id) === undefined,
      ) ||
      proposal.eventSequences.some(
        (sequence) => this.#events.get(projectId, sequence) === undefined,
      )
    )
      throw new Error("unknown knowledge citation in this project");
    const row = this.#db
      .query<
        CandidateRow,
        [
          string,
          string,
          string,
          string,
          string,
          string,
          number,
          string,
          string,
          string | null,
          number,
        ]
      >(
        `INSERT INTO knowledge_candidate (
          id, project_id, slug, title, body, rationale, base_version, source_ids_json,
          event_sequences_json, dream_run_id, state, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?) RETURNING *`,
      )
      .get(
        crypto.randomUUID(),
        projectId,
        proposal.slug,
        proposal.title,
        proposal.body,
        proposal.rationale,
        baseVersion,
        JSON.stringify(proposal.sourceIds),
        JSON.stringify(proposal.eventSequences),
        dreamId,
        this.#now(),
      );
    return candidateOf(row!);
  }

  #writeRevision(revision: KnowledgeRevision): KnowledgeRevision {
    this.#db
      .query(
        `INSERT INTO knowledge_revision (
        project_id, slug, version, title, body, source_ids_json, event_sequences_json, candidate_id, rollback_from, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        revision.projectId,
        revision.slug,
        revision.version,
        revision.title,
        revision.body,
        JSON.stringify(revision.sourceIds),
        JSON.stringify(revision.eventSequences),
        revision.candidateId,
        revision.rollbackFrom,
        revision.createdAt,
      );
    this.#events.append({
      projectId: revision.projectId,
      type: "knowledge.updated",
      source: "knowledge",
      payload: {
        slug: revision.slug,
        version: revision.version,
        rollbackFrom: revision.rollbackFrom,
      },
      occurredAt: revision.createdAt,
    });
    return this.revision(revision.projectId, revision.slug, revision.version)!;
  }
}
