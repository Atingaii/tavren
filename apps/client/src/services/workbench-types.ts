import type { RoutineSchedule } from "@eta/client-contracts";

// --- Knowledge & Dreaming (`target: "knowledge"`) ----------------------------------------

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

export interface KnowledgeSource {
  id: string;
  projectId: string;
  title: string;
  origin: string;
  sourceVersion: string;
  body: string;
  sha256: string;
  eventSequence: number;
  createdAt: number;
}

type KnowledgeCandidateState = "pending" | "published" | "rejected";

export interface KnowledgeCandidate {
  id: string;
  projectId: string;
  slug: string;
  title: string;
  body: string;
  rationale: string;
  baseVersion: number;
  sourceIds: string[];
  eventSequences: number[];
  dreamRunId: string | null;
  state: KnowledgeCandidateState;
  createdAt: number;
  reviewedAt: number | null;
  reviewNote: string | null;
  publishedVersion: number | null;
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

export type DreamKind = "daily" | "deep";

export interface DreamSchedule {
  projectId: string;
  kind: DreamKind;
  schedule: RoutineSchedule;
  timezone: string;
  enabled: boolean;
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

export interface KnowledgeStatus {
  available: boolean;
  schedules: DreamSchedule[];
  runs: DreamRun[];
  gitCheckpoint: number | null;
}

export interface EngineeringRetrospective {
  projectId: string;
  from: number;
  to: number;
  runs: { status: string; runs: number; strictResumes: number }[];
  failures: { code: string; count: number }[];
  repeatExecutions: number;
  firstChecks: { kind: string; observed: number; passed: number }[];
  answeredTaskQuestions: number;
  runnerOperations: {
    crewId: string;
    action: string;
    state: string;
    count: number;
  }[];
}

// --- Project Delegation Policy (`target: "workbenchPolicy"`) -----------------------------

export interface ProjectPolicy {
  version: number;
  runnerDelegation: boolean;
  autoAccept: boolean;
  inboundReview: boolean;
  createdAt: number | null;
}

export function isPolicyConflictError(problem: unknown): boolean {
  const message = problem instanceof Error ? problem.message : String(problem);
  return /policy changed|reload it before saving|expectedVersion|version/i.test(
    message,
  );
}

// --- Runner Collaboration (`target: "runner"`) -------------------------------------------

export interface RunnerStatusSection {
  configured: boolean;
}

export interface RunnerMember {
  handle: string;
  slotId: string;
  runtime: string;
  sessionId: string;
  nativeThreadId: string | null;
}

export interface LiveRunnerMember extends RunnerMember {
  status: "running" | "stopped" | "crashed";
}

interface RunnerBinding {
  taskId: string;
  crewId: string;
  workspace: string;
  missionTitle: string;
  missionId: string | null;
  members: RunnerMember[];
  createdAt: number;
}

interface RunnerSnapshot {
  mission: {
    id: string;
    title: string;
    crewId: string;
    workspace: string;
    status: string;
    archived: boolean;
  };
  phase: string | null;
  members: LiveRunnerMember[];
  pendingQuestions: number;
  lastEventOffset: number;
}

export interface RunnerOperation {
  id: string;
  kind: "start" | "post" | "resume" | "stop";
  state: "pending" | "unknown" | "confirmed" | "rejected";
  eventId: string | null;
  error: string | null;
  createdAt: number;
  finishedAt: number | null;
}

export interface RunnerExecutionView {
  binding: RunnerBinding;
  mission: RunnerSnapshot | null;
  operations: RunnerOperation[];
  problem: string | null;
}

export interface RunnerEvent {
  id: string;
  missionId: string;
  kind: string;
  from: string;
  recipients: string[];
  at: string;
  type: string | null;
  payload: unknown;
}

export interface RunnerDelivery {
  id: string;
  kind: "runner_delivery";
  taskId: string;
  projectId: string;
  repositoryId: string;
  missionId: string;
  commitSha: string;
  missionPhase: "settled" | "ended";
  eventCursor: number;
  observedAt: number;
}

export interface RunnerTerminalOpenResult {
  terminalId: string;
  taskId: string;
  sessionId: string;
  snapshot: string;
  cursor: number;
  cols: number;
  rows: number;
}

export interface RunnerTerminalReadResult {
  cursor: number;
  data: string;
  closed: boolean;
  reset: boolean;
}

export interface RunnerCrewOption {
  id: string;
  name: string;
  description?: string;
  roles: string[];
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function stringField(record: Record<string, unknown>, ...keys: string[]) {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

/**
 * Normalizes upstream `runner.listCrews` output without inventing entries.
 * Supports array payloads or `{ crews | items | data }` envelopes.
 */
export function parseRunnerCrews(raw: unknown): RunnerCrewOption[] {
  const envelope = asRecord(raw);
  const candidates = Array.isArray(raw)
    ? raw
    : Array.isArray(envelope?.crews)
      ? envelope.crews
      : Array.isArray(envelope?.items)
        ? envelope.items
        : Array.isArray(envelope?.data)
          ? envelope.data
          : [];
  const parsed: RunnerCrewOption[] = [];
  for (const item of candidates) {
    if (typeof item === "string" && item.trim()) {
      parsed.push({ id: item.trim(), name: item.trim(), roles: [] });
      continue;
    }
    const row = asRecord(item);
    if (!row) continue;
    const id = stringField(row, "id", "crew_id", "crewId", "name");
    if (!id) continue;
    const name = stringField(row, "name", "title", "id", "crew_id") ?? id;
    const description = stringField(row, "description", "summary");
    const rawMembers = Array.isArray(row.members)
      ? row.members
      : Array.isArray(row.roles)
        ? row.roles
        : Array.isArray(row.slots)
          ? row.slots
          : [];
    const roles = rawMembers
      .map((member) => {
        if (typeof member === "string") return member;
        const m = asRecord(member);
        if (!m) return "";
        return stringField(m, "handle", "role", "name", "id") ?? "";
      })
      .filter(Boolean);
    parsed.push({ id, name, description, roles });
  }
  return parsed;
}
