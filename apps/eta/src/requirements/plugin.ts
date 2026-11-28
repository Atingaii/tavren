import type {
  RequirementDocumentContent,
  RequirementItemInput,
  RequirementRevisionTarget,
} from "@eta/client-contracts";
import type { CallFrame } from "@eta/client-wire-proto";
import type { RequirementStore } from "./store";
import {
  REQUIREMENT_DOCUMENT_KINDS,
  REQUIREMENT_EVIDENCE_KINDS,
  REQUIREMENT_RUN_KINDS,
} from "@eta/client-contracts";
import { Args, productPlugin, publish } from "../wire";

const EDITABLE_STATUSES = [
  "draft",
  "in_progress",
  "in_review",
  "archived",
] as const;
const EVIDENCE_VERDICTS = ["passed", "failed"] as const;

function choose<T extends string>(
  value: string,
  choices: readonly T[],
  field: string,
): T {
  const match = choices.find((choice) => choice === value);
  if (match === undefined) throw new Error(`invalid ${field}`);
  return match;
}

function positive(value: number): number {
  if (!Number.isSafeInteger(value) || value < 1)
    throw new Error("a version or revision must be a positive integer");
  return value;
}

function expected(args: Args): RequirementRevisionTarget {
  return {
    requirementId: args.string("requirementId"),
    expectedRevision: positive(args.integer("expectedRevision")),
  };
}

function nested(call: CallFrame, field: string): unknown {
  const data = call.args as Record<string, unknown> | undefined;
  return data?.[field];
}

function objectArgs(call: CallFrame, field: string, value: unknown): Args {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw new Error(`${field} must be an object`);
  return new Args({
    ...call,
    action: `${call.action}.${field}`,
    args: value as Record<string, unknown>,
  });
}

function criteria(call: CallFrame): RequirementItemInput[] | undefined {
  const value = nested(call, "items");
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new Error("items must be a list");
  return value.map((item) => {
    const args = objectArgs(call, "items", item);
    const id = args.optionalString("id");
    const description = args.optionalString("description");
    return {
      title: args.string("title"),
      ...(id === undefined ? {} : { id }),
      ...(description === undefined ? {} : { description }),
    };
  });
}

function content(call: CallFrame): RequirementDocumentContent {
  const raw = objectArgs(call, "content", nested(call, "content"));
  const data = raw.optionalString("data");
  if (data === undefined) throw new Error("document content needs data");
  return {
    encoding: choose(
      raw.string("encoding"),
      ["utf8", "base64"],
      "document encoding",
    ),
    data,
  };
}

function derivedFrom(call: CallFrame) {
  const value = nested(call, "derivedFrom");
  if (value === undefined) return undefined;
  const raw = objectArgs(call, "derivedFrom", value);
  return {
    documentId: raw.string("documentId"),
    version: positive(raw.integer("version")),
  };
}

export function requirementsPlugin(
  store: RequirementStore,
  applied: () => void,
) {
  return productPlugin(
    "requirements",
    ({ wire }) => {
      const changed = () => wire.pushNow("requirements");
      const handler = (
        action: string,
        read: (args: Args, call: CallFrame) => unknown,
        writes = false,
      ) =>
        wire.handle("requirements", action, (call) => {
          const result = read(new Args(call), call);
          if (writes) changed();
          return { result };
        });
      const off = [
        publish(
          wire,
          "requirements",
          { list: () => store.list() },
          { eager: true },
        ),
        handler("list", (args) => store.list(args.optionalString("projectId"))),
        handler("get", (args) => {
          const version = args.optionalInteger("revision");
          return store.get(
            args.string("requirementId"),
            version === undefined ? undefined : positive(version),
          );
        }),
        handler(
          "create",
          (args, call) => {
            const changeNote = args.optionalString("changeNote");
            const items = criteria(call);
            return store.create({
              projectId: args.string("projectId"),
              title: args.string("title"),
              spec: args.string("spec"),
              ...(changeNote === undefined ? {} : { changeNote }),
              ...(items === undefined ? {} : { items }),
            });
          },
          true,
        ),
        handler(
          "revise",
          (args, call) => {
            const items = criteria(call);
            return store.revise({
              ...expected(args),
              title: args.string("title"),
              spec: args.string("spec"),
              changeNote: args.string("changeNote"),
              carryEvidenceFor: args.strings("carryEvidenceFor"),
              ...(items === undefined ? {} : { items }),
            });
          },
          true,
        ),
        handler(
          "setStatus",
          (args) =>
            store.setStatus({
              ...expected(args),
              status: choose(
                args.string("status"),
                EDITABLE_STATUSES,
                "requirement status",
              ),
            }),
          true,
        ),
        handler(
          "addRepository",
          (args) =>
            store.addRepository(
              args.string("projectId"),
              args.string("repositoryId"),
            ),
          true,
        ),
        handler(
          "putDocument",
          (args, call) => {
            const documentId = args.optionalString("documentId");
            const expectedVersion = args.optionalInteger("expectedVersion");
            const sourceVersion = args.optionalString("sourceVersion");
            const sourceMaterial = derivedFrom(call);
            return store.putDocument({
              ...expected(args),
              title: args.string("title"),
              kind: choose(
                args.string("kind"),
                REQUIREMENT_DOCUMENT_KINDS,
                "document kind",
              ),
              source: args.string("source"),
              mediaType: args.string("mediaType"),
              content: content(call),
              ...(documentId === undefined ? {} : { documentId }),
              ...(expectedVersion === undefined
                ? {}
                : { expectedVersion: positive(expectedVersion) }),
              ...(sourceVersion === undefined ? {} : { sourceVersion }),
              ...(sourceMaterial === undefined
                ? {}
                : { derivedFrom: sourceMaterial }),
            });
          },
          true,
        ),
        handler("getDocument", (args) =>
          store.getDocument({
            requirementId: args.string("requirementId"),
            documentId: args.string("documentId"),
            version: positive(args.integer("version")),
          }),
        ),
        handler(
          "linkTask",
          (args) =>
            store.linkTask({
              ...expected(args),
              taskId: args.string("taskId"),
            }),
          true,
        ),
        handler(
          "linkCriterion",
          (args) =>
            store.linkCriterion({
              ...expected(args),
              acceptanceId: args.string("acceptanceId"),
              taskId: args.string("taskId"),
            }),
          true,
        ),
        handler(
          "setCandidate",
          (args) =>
            store.setCandidate({
              ...expected(args),
              repositoryId: args.string("repositoryId"),
              commitSha: args.string("commitSha"),
            }),
          true,
        ),
        handler(
          "recordEvidence",
          (args) =>
            store.recordEvidence({
              ...expected(args),
              acceptanceId: args.string("acceptanceId"),
              taskId: args.string("taskId"),
              runId: args.string("runId"),
              runKind: choose(
                args.optionalString("runKind") ?? "eta_run",
                REQUIREMENT_RUN_KINDS,
                "run evidence kind",
              ),
              repositoryId: args.string("repositoryId"),
              commitSha: args.string("commitSha"),
              checkId: args.string("checkId"),
              kind: choose(
                args.string("kind"),
                REQUIREMENT_EVIDENCE_KINDS,
                "evidence kind",
              ),
              verdict: choose(
                args.string("verdict"),
                EVIDENCE_VERDICTS,
                "evidence verdict",
              ),
              summary: args.string("summary"),
              source: args.string("source"),
            }),
          true,
        ),
        handler(
          "revokeEvidence",
          (args) =>
            store.revokeEvidence({
              requirementId: args.string("requirementId"),
              evidenceId: args.string("evidenceId"),
              reason: args.string("reason"),
            }),
          true,
        ),
        // Owner WebSocket writes are behind the host's access gate. Neither Agent nor Captain tools
        // are registered here, so they cannot attest delivery via this path.
        handler(
          "accept",
          (args) =>
            store.accept({ ...expected(args), note: args.string("note") }),
          true,
        ),
      ];
      return () => {
        for (const dispose of off) dispose();
      };
    },
    applied,
  );
}
