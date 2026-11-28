import type { RoutineSchedule } from "@eta/client-contracts";
import type { WorkbenchEvent } from "../workbench-events/store";
import type { Retrospective } from "./retrospective";

export interface SourceInput {
  projectId: string;
  title: string;
  origin: string;
  sourceVersion: string;
  body: string;
}

export interface KnowledgeSource extends SourceInput {
  id: string;
  sha256: string;
  eventSequence: number;
  createdAt: number;
}

/** Citation fields name immutable sources or events in the same project. */
export interface Proposal {
  slug: string;
  title: string;
  body: string;
  rationale: string;
  sourceIds?: readonly string[];
  eventSequences?: readonly number[];
}

export interface KnowledgeCandidate extends Proposal {
  id: string;
  projectId: string;
  baseVersion: number;
  sourceIds: string[];
  eventSequences: number[];
  dreamRunId: string | null;
  state: "pending" | "published" | "rejected";
  createdAt: number;
  reviewedAt: number | null;
  reviewNote: string | null;
  publishedVersion: number | null;
}

export interface KnowledgeRevision {
  projectId: string;
  slug: string;
  version: number;
  title: string;
  body: string;
  sourceIds: string[];
  eventSequences: number[];
  candidateId: string | null;
  rollbackFrom: number | null;
  createdAt: number;
}

export type DreamKind = "daily" | "deep";

export interface DreamScheduleInput {
  projectId: string;
  kind: DreamKind;
  schedule: RoutineSchedule;
  timezone: string;
  enabled: boolean;
}

export interface DreamSchedule extends DreamScheduleInput {
  nextDueAt: number;
  retryAfter: number | null;
  lastSequence: number;
}

export interface DreamRun {
  id: string;
  projectId: string;
  kind: DreamKind;
  state: "running" | "completed" | "failed";
  dueAt: number;
  fromSequence: number;
  throughSequence: number;
  hasMore: boolean;
  leaseUntil: number;
  startedAt: number;
  endedAt: number | null;
  report: string | null;
  error: string | null;
}

export interface DreamingBatch {
  run: DreamRun;
  events: WorkbenchEvent[];
  sources: KnowledgeSource[];
  /** Text excerpts loaded from immutable requirement-document versions in the batch. */
  documents: DreamingDocument[];
  /** Current revisions observed when the batch was claimed. */
  knowledge: KnowledgeRevision[];
  retrospective: Retrospective | null;
}

export interface DreamingDocument {
  eventSequence: number;
  title: string;
  version: number;
  sha256: string;
  excerpt: string;
}

export interface DreamingResult {
  proposals: readonly Proposal[];
  report: string;
}

export type DreamingProcessor = (
  batch: DreamingBatch,
  signal: AbortSignal,
) => Promise<DreamingResult>;
