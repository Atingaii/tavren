import type { Database } from "bun:sqlite";
import type { WorkbenchEventStore } from "../workbench-events/store";
import { Args, productPlugin } from "../wire";

interface PolicyRow {
  version: number;
  runner_delegation: number;
  auto_accept: number;
  inbound_review: number;
  created_at: number;
}

const read = (row?: PolicyRow | null) => ({
  version: row?.version ?? 0,
  runnerDelegation: row?.runner_delegation === 1,
  autoAccept: row?.auto_accept === 1,
  inboundReview: row?.inbound_review === 1,
  createdAt: row?.created_at ?? null,
});

export type ProjectPolicy = ReturnType<typeof read>;

export class WorkbenchPolicies {
  readonly #db: Database;
  readonly #events: WorkbenchEventStore;

  constructor(db: Database, events: WorkbenchEventStore) {
    this.#db = db;
    this.#events = events;
  }

  get(projectId: string): ProjectPolicy {
    const row = this.#db
      .query<PolicyRow, [string]>(
        "SELECT * FROM workbench_project_policy WHERE project_id = ? ORDER BY version DESC LIMIT 1",
      )
      .get(projectId);
    return read(row);
  }

  save(
    projectId: string,
    expectedVersion: number,
    changes: Partial<Omit<ProjectPolicy, "version" | "createdAt">>,
  ) {
    return this.#db.transaction(() => {
      const current = this.get(projectId);
      if (current.version !== expectedVersion)
        throw new Error("Project policy changed. Reload it before saving.");
      if (!this.#db.query("SELECT 1 FROM project WHERE id = ?").get(projectId))
        throw new Error("Project was not found.");
      const next = { ...current, ...changes };
      const row = this.#db
        .query<PolicyRow, [string, number, number, number, number, number]>(
          `INSERT INTO workbench_project_policy (
            project_id, version, runner_delegation, auto_accept, inbound_review, created_at
          ) VALUES (?, ?, ?, ?, ?, ?) RETURNING *`,
        )
        .get(
          projectId,
          current.version + 1,
          Number(next.runnerDelegation),
          Number(next.autoAccept),
          Number(next.inboundReview),
          Date.now(),
        )!;
      const policy = read(row);
      this.#events.append({
        projectId,
        source: "eta.project_policy",
        type: "project.policy_changed",
        payload: { ...policy },
      });
      return policy;
    })();
  }
}

export function workbenchPolicyPlugin(
  policies: WorkbenchPolicies,
  applied: () => void,
) {
  return productPlugin(
    "workbenchPolicy",
    ({ wire }) => {
      const offs = [
        wire.handle("workbenchPolicy", "get", (call) => ({
          result: policies.get(new Args(call).string("projectId")),
        })),
        wire.handle("workbenchPolicy", "save", (call) => {
          const args = new Args(call);
          const runnerDelegation = args.optionalBoolean("runnerDelegation");
          const autoAccept = args.optionalBoolean("autoAccept");
          const inboundReview = args.optionalBoolean("inboundReview");
          return {
            result: policies.save(
              args.string("projectId"),
              args.integer("expectedVersion"),
              {
                ...(runnerDelegation === undefined ? {} : { runnerDelegation }),
                ...(autoAccept === undefined ? {} : { autoAccept }),
                ...(inboundReview === undefined ? {} : { inboundReview }),
              },
            ),
          };
        }),
      ];
      return () => {
        for (const off of offs) off();
      };
    },
    applied,
  );
}
