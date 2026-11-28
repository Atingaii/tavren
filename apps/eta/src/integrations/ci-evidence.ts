import type { RequirementStore } from "../requirements/store";
import type { WorkbenchEvent } from "../workbench-events/store";
import { Type } from "typebox";
import { Value } from "typebox/value";

export const ciEvidenceTrace = Type.Object({
  requirementId: Type.String(),
  expectedRevision: Type.Integer({ minimum: 1 }),
  acceptanceId: Type.String(),
  taskId: Type.String(),
  runId: Type.String(),
  runKind: Type.Optional(
    Type.Union([Type.Literal("eta_run"), Type.Literal("runner_delivery")]),
  ),
  repositoryId: Type.String(),
  commitSha: Type.String(),
  checkId: Type.String(),
  verdict: Type.Union([Type.Literal("passed"), Type.Literal("failed")]),
  summary: Type.String(),
});

/** A check can contribute proof only through the same revision and Git validation as the UI. */
export function attachCiEvidence(
  requirements: RequirementStore,
  event: WorkbenchEvent,
): boolean {
  if (
    event.type !== "check.completed" ||
    !event.source.startsWith("integration.ci.")
  )
    return false;
  const payload = event.payload.evidence;
  if (!Value.Check(ciEvidenceTrace, payload)) return false;
  if (requirements.get(payload.requirementId).projectId !== event.projectId)
    throw new Error("CI evidence belongs to a different project.");
  requirements.recordEvidence({
    ...payload,
    kind: "test",
    source: event.source,
  });
  return true;
}
