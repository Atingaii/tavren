import type { RequirementStore } from "../requirements/store";
import type { WorkbenchEvent } from "../workbench-events/store";
import type { DreamingDocument } from "./types";
import { createHash } from "node:crypto";

export function requirementEvidenceFor(requirements: RequirementStore) {
  return (event: WorkbenchEvent): DreamingDocument | undefined => {
    if (event.source !== "requirements" || event.requirementId === null)
      return undefined;
    const { documentId, version, revision, revisionId, sha256 } = event.payload;
    if (typeof revision !== "number" || !Number.isSafeInteger(revision))
      return undefined;
    if (
      event.type !== "document.version_added" &&
      event.type !== "requirement.created" &&
      event.type !== "requirement.revised"
    )
      return undefined;
    const requirement = requirements.get(event.requirementId, revision);
    if (requirement.projectId !== event.projectId) return undefined;
    if (event.type !== "document.version_added") {
      const spec = requirement.revision;
      if (spec.id !== revisionId) return undefined;
      return {
        eventSequence: event.sequence,
        title: spec.title,
        version: spec.version,
        sha256: createHash("sha256").update(spec.spec).digest("hex"),
        excerpt: spec.spec.slice(0, 1_200),
      };
    }
    if (
      typeof documentId !== "string" ||
      typeof version !== "number" ||
      typeof sha256 !== "string"
    )
      return undefined;
    const { document, content } = requirements.getDocument({
      requirementId: event.requirementId,
      documentId,
      version,
    });
    if (
      content.encoding !== "utf8" ||
      document.sha256 !== sha256 ||
      document.revision !== revision
    )
      return undefined;
    return {
      eventSequence: event.sequence,
      title: document.title,
      version,
      sha256,
      excerpt: content.data.slice(0, 1_200),
    };
  };
}
