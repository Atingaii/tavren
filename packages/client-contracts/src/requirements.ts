/** The durable project requirement and the specifications and evidence bound to it. */
export const REQUIREMENT_STATUSES = [
  "draft",
  "in_progress",
  "in_review",
  "accepted",
  "archived",
] as const;
export type RequirementStatus = (typeof REQUIREMENT_STATUSES)[number];
export type RequirementEditableStatus = Exclude<RequirementStatus, "accepted">;

export const REQUIREMENT_DOCUMENT_KINDS = [
  "source",
  "engineering",
  "delivery",
] as const;
export type RequirementDocumentKind =
  (typeof REQUIREMENT_DOCUMENT_KINDS)[number];
export const REQUIREMENT_EVIDENCE_KINDS = ["test", "review", "manual"] as const;
export type RequirementEvidenceKind =
  (typeof REQUIREMENT_EVIDENCE_KINDS)[number];
export type RequirementEvidenceVerdict = "passed" | "failed";
export const REQUIREMENT_RUN_KINDS = ["eta_run", "runner_delivery"] as const;
export type RequirementRunKind = (typeof REQUIREMENT_RUN_KINDS)[number];

export interface RequirementSummary {
  id: string;
  number: number;
  projectId: string;
  title: string;
  status: RequirementStatus;
  currentRevision: number;
  acceptance: { met: number; total: number };
  createdAt: number;
  updatedAt: number;
}

export interface RequirementRevision {
  id: string;
  version: number;
  title: string;
  spec: string;
  changeNote: string;
  createdAt: number;
}

export interface RequirementCriterion {
  id: string;
  title: string;
  description: string;
  taskIds: string[];
  state: "unlinked" | "pending" | "failed" | "passed";
}

export interface RequirementTaskLink {
  taskId: string;
  taskNumber: number;
  title: string;
  repositoryId: string;
}

export interface RequirementRepository {
  id: string;
  name: string;
  path: string;
  machineId: string;
}

export interface RequirementDocumentVersion {
  documentId: string;
  version: number;
  revision: number;
  title: string;
  kind: RequirementDocumentKind;
  source: string;
  sourceVersion: string | null;
  derivedFrom: { documentId: string; version: number } | null;
  mediaType: string;
  sha256: string;
  size: number;
  createdAt: number;
}

export type RequirementDocumentContent =
  | { encoding: "utf8"; data: string }
  | { encoding: "base64"; data: string };

export interface RequirementCandidate {
  repositoryId: string;
  commitSha: string;
  createdAt: number;
}

export interface RequirementEvidence {
  id: string;
  revision: number;
  acceptanceId: string;
  taskId: string;
  runId: string;
  runKind: RequirementRunKind;
  repositoryId: string;
  commitSha: string;
  checkId: string;
  kind: RequirementEvidenceKind;
  verdict: RequirementEvidenceVerdict;
  summary: string;
  source: string;
  /** Prior evidence explicitly reused for an unchanged criterion in a newer requirement revision. */
  carriedFrom: string | null;
  runFinishedAt: number;
  createdAt: number;
  revoked: { reason: string; at: number } | null;
}

export interface RequirementDelivery {
  id: string;
  revision: number;
  candidates: RequirementCandidate[];
  evidenceIds: string[];
  note: string;
  acceptedAt: number;
}

export interface RequirementDetail extends RequirementSummary {
  revision: RequirementRevision;
  revisions: Omit<RequirementRevision, "spec">[];
  items: RequirementCriterion[];
  tasks: RequirementTaskLink[];
  repositories: RequirementRepository[];
  documents: RequirementDocumentVersion[];
  candidates: RequirementCandidate[];
  evidence: RequirementEvidence[];
  deliveries: RequirementDelivery[];
}

export interface RequirementItemInput {
  /** Keep a previous criterion's id when it remains the same criterion. */
  id?: string;
  title: string;
  description?: string;
}

export interface CreateRequirementInput {
  projectId: string;
  title: string;
  spec: string;
  changeNote?: string;
  items?: RequirementItemInput[];
}

export interface ReviseRequirementInput {
  requirementId: string;
  expectedRevision: number;
  title: string;
  spec: string;
  changeNote: string;
  /** Absent keeps the prior criteria. An empty array removes them from the new spec. */
  items?: RequirementItemInput[];
  /** Only unchanged criteria may carry the previous revision's evidence. */
  carryEvidenceFor?: string[];
}

export interface RequirementRevisionTarget {
  requirementId: string;
  expectedRevision: number;
}

export interface PutRequirementDocumentInput extends RequirementRevisionTarget {
  documentId?: string;
  expectedVersion?: number;
  title: string;
  kind: RequirementDocumentKind;
  source: string;
  sourceVersion?: string;
  derivedFrom?: { documentId: string; version: number };
  mediaType: string;
  content: RequirementDocumentContent;
}

export interface RecordRequirementEvidenceInput
  extends RequirementRevisionTarget {
  acceptanceId: string;
  taskId: string;
  runId: string;
  runKind?: RequirementRunKind | undefined;
  repositoryId: string;
  commitSha: string;
  /** Stable identifier for this check across reruns. */
  checkId: string;
  kind: RequirementEvidenceKind;
  verdict: RequirementEvidenceVerdict;
  summary: string;
  source: string;
}

export interface RequirementArgs {
  list: { projectId?: string };
  get: { requirementId: string; revision?: number };
  create: CreateRequirementInput;
  revise: ReviseRequirementInput;
  setStatus: RequirementRevisionTarget & { status: RequirementEditableStatus };
  addRepository: { projectId: string; repositoryId: string };
  putDocument: PutRequirementDocumentInput;
  getDocument: { requirementId: string; documentId: string; version: number };
  linkTask: RequirementRevisionTarget & { taskId: string };
  linkCriterion: RequirementRevisionTarget & {
    acceptanceId: string;
    taskId: string;
  };
  setCandidate: RequirementRevisionTarget & {
    repositoryId: string;
    commitSha: string;
  };
  recordEvidence: RecordRequirementEvidenceInput;
  revokeEvidence: { requirementId: string; evidenceId: string; reason: string };
  accept: RequirementRevisionTarget & { note: string };
}

export interface RequirementResults {
  list: RequirementSummary[];
  get: RequirementDetail;
  create: RequirementDetail;
  revise: RequirementDetail;
  setStatus: RequirementDetail;
  addRepository: RequirementRepository[];
  putDocument: RequirementDocumentVersion;
  getDocument: {
    document: RequirementDocumentVersion;
    content: RequirementDocumentContent;
  };
  linkTask: RequirementDetail;
  linkCriterion: RequirementDetail;
  setCandidate: RequirementDetail;
  recordEvidence: RequirementEvidence;
  revokeEvidence: RequirementEvidence;
  accept: RequirementDelivery;
}
