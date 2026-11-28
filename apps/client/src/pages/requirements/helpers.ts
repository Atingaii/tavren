import type {
  RequirementCandidate,
  RequirementCriterion,
  RequirementDetail,
  RequirementDocumentKind,
  RequirementEditableStatus,
  RequirementEvidence,
  RequirementEvidenceKind,
  RequirementStatus,
  RequirementSummary,
} from "@eta/client-contracts";
import { uiText } from "../../i18n";

export type BadgeTone = "neutral" | "blue" | "green" | "warning" | "red";

type MessageKey = Parameters<typeof uiText>[0];

export const requirementStatusMeta: Record<
  RequirementStatus,
  { labelKey: MessageKey; tone: BadgeTone }
> = {
  draft: { labelKey: "requirementStatusDraft", tone: "neutral" },
  in_progress: { labelKey: "requirementStatusInProgress", tone: "blue" },
  in_review: { labelKey: "requirementStatusInReview", tone: "warning" },
  accepted: { labelKey: "requirementStatusAccepted", tone: "green" },
  archived: { labelKey: "requirementStatusArchived", tone: "neutral" },
};

/** Mirrors RequirementStore status transition rules so the UI only offers valid transitions. */
export const allowedStatusTransitions: Readonly<
  Record<RequirementStatus, readonly RequirementEditableStatus[]>
> = {
  draft: ["in_progress", "in_review", "archived"],
  in_progress: ["draft", "in_review", "archived"],
  in_review: ["in_progress", "archived"],
  accepted: ["archived"],
  archived: ["in_progress"],
};

export const criterionStateMeta: Record<
  RequirementCriterion["state"],
  { labelKey: MessageKey; tone: BadgeTone }
> = {
  unlinked: { labelKey: "requirementCriterionUnlinked", tone: "neutral" },
  pending: { labelKey: "requirementCriterionPending", tone: "warning" },
  failed: { labelKey: "requirementCriterionFailed", tone: "red" },
  passed: { labelKey: "requirementCriterionPassed", tone: "green" },
};

export const documentKindLabelKey: Record<RequirementDocumentKind, MessageKey> =
  {
    source: "requirementDocKindSource",
    engineering: "requirementDocKindEngineering",
    delivery: "requirementDocKindDelivery",
  };

export const evidenceKindLabelKey: Record<RequirementEvidenceKind, MessageKey> =
  {
    test: "requirementEvidenceKindTest",
    review: "requirementEvidenceKindReview",
    manual: "requirementEvidenceKindManual",
  };

export function shortSha(sha: string): string {
  return sha.length > 10 ? sha.slice(0, 10) : sha;
}

export function requirementStatusLabel(status: RequirementStatus): string {
  return uiText(requirementStatusMeta[status].labelKey);
}

export function criterionStateLabel(
  state: RequirementCriterion["state"],
): string {
  return uiText(criterionStateMeta[state].labelKey);
}

/**
 * The host orders candidate history newest first (`ordinal DESC`), so the first entry per
 * repository is the active candidate commit for that revision.
 */
export function activeCandidatesByRepo(
  candidates: readonly RequirementCandidate[],
): Map<string, RequirementCandidate> {
  const current = new Map<string, RequirementCandidate>();
  for (const candidate of candidates) {
    if (!current.has(candidate.repositoryId))
      current.set(candidate.repositoryId, candidate);
  }
  return current;
}

export type EvidenceFreshness =
  | { state: "current" }
  | { state: "revoked"; reason: string; at: number }
  | {
      state: "stale_revision";
      recordedRevision: number;
      currentRevision: number;
    }
  | {
      state: "stale_commit";
      recordedCommit: string;
      currentCommit: string | null;
    };

/**
 * Evaluates whether an evidence record still counts for the current requirement revision
 * and active candidate commit, or needs re-verification.
 */
export function evidenceFreshness(
  evidence: RequirementEvidence,
  detail: Pick<RequirementDetail, "currentRevision" | "candidates">,
): EvidenceFreshness {
  if (evidence.revoked) {
    return {
      state: "revoked",
      reason: evidence.revoked.reason,
      at: evidence.revoked.at,
    };
  }
  if (evidence.revision < detail.currentRevision) {
    return {
      state: "stale_revision",
      recordedRevision: evidence.revision,
      currentRevision: detail.currentRevision,
    };
  }
  const active = activeCandidatesByRepo(detail.candidates).get(
    evidence.repositoryId,
  );
  if (!active || active.commitSha !== evidence.commitSha) {
    return {
      state: "stale_commit",
      recordedCommit: evidence.commitSha,
      currentCommit: active?.commitSha ?? null,
    };
  }
  return { state: "current" };
}

export function isEvidenceStale(freshness: EvidenceFreshness): boolean {
  return (
    freshness.state === "stale_revision" || freshness.state === "stale_commit"
  );
}

export function evidenceStaleReason(freshness: EvidenceFreshness): string {
  if (freshness.state === "stale_revision") {
    return uiText("requirementEvidenceStaleRevision", {
      recorded: freshness.recordedRevision,
      current: freshness.currentRevision,
    });
  }
  if (freshness.state === "stale_commit") {
    return uiText("requirementEvidenceStaleCommit", {
      recorded: shortSha(freshness.recordedCommit),
      candidate: freshness.currentCommit
        ? shortSha(freshness.currentCommit)
        : uiText("none"),
    });
  }
  return "";
}

export function canAcceptRequirement(detail: RequirementDetail): boolean {
  return (
    detail.revision.version === detail.currentRevision &&
    detail.status === "in_review" &&
    detail.items.length > 0 &&
    detail.items.every((item) => item.state === "passed")
  );
}

export function isDetailWritable(detail: RequirementDetail): boolean {
  return (
    detail.revision.version === detail.currentRevision &&
    detail.status !== "accepted" &&
    detail.status !== "archived"
  );
}

export function filterRequirements(
  list: readonly RequirementSummary[],
  filters: {
    query: string;
    status: RequirementStatus | "";
    projectId: string;
  },
): RequirementSummary[] {
  const words = filters.query.trim().toLowerCase();
  return list.filter((item) => {
    if (filters.status && item.status !== filters.status) return false;
    if (filters.projectId && item.projectId !== filters.projectId) return false;
    if (!words) return true;
    const haystack =
      `req-${item.number} #${item.number} ${item.title}`.toLowerCase();
    return haystack.includes(words);
  });
}

export function formatRequirementDate(at: number, locale: string): string {
  return new Date(at).toLocaleString(locale, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}
