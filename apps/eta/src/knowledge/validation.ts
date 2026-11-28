import type { DreamKind, Proposal } from "./types";

export function limitedText(
  value: string,
  name: string,
  limit: number,
): string {
  if (typeof value !== "string" || !value.trim() || value.length > limit)
    throw new Error(`${name} needs 1–${limit} characters`);
  return value;
}

export function slugOf(value: string): string {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(value) || value.length > 100)
    throw new Error(
      "knowledge slug must use up to 100 lowercase letters, numbers and hyphens",
    );
  return value;
}

export function dreamKind(value: string): DreamKind {
  if (value !== "daily" && value !== "deep")
    throw new Error("dream kind must be daily or deep");
  return value;
}

export function boundedLimit(limit: number): number {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200)
    throw new Error("limit must be between 1 and 200");
  return limit;
}

export function normalizedProposal(proposal: Proposal): Required<Proposal> {
  const sourceIds = [...new Set(proposal.sourceIds ?? [])].sort();
  const eventSequences = [...new Set(proposal.eventSequences ?? [])].sort(
    (a, b) => a - b,
  );
  if (sourceIds.length + eventSequences.length === 0)
    throw new Error("a knowledge proposal needs a source or event citation");
  if (sourceIds.length + eventSequences.length > 32)
    throw new Error("too many knowledge citations");
  if (
    eventSequences.some(
      (sequence) => !Number.isSafeInteger(sequence) || sequence < 1,
    )
  )
    throw new Error("event citations must be positive integers");
  return {
    slug: slugOf(proposal.slug),
    title: limitedText(proposal.title, "knowledge title", 200).trim(),
    body: limitedText(proposal.body, "knowledge body", 64_000),
    rationale: limitedText(proposal.rationale, "proposal rationale", 4_000),
    sourceIds,
    eventSequences,
  };
}
