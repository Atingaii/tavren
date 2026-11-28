import type { Database } from "bun:sqlite";
import type { RunRecord } from "../tasks/runs";
import type { RequirementStore } from "./store";

export function requirementContextForTasks(
  db: Database,
  requirements: RequirementStore,
) {
  const links = db.query<{ requirementId: string }, [string]>(
    "SELECT requirement_id AS requirementId FROM requirement_task WHERE task_id = ?",
  );
  const pin = db.query<{ requirementId: string; revision: number }, [string]>(
    "SELECT requirement_id AS requirementId, revision FROM requirement_run_revision WHERE run_id = ?",
  );
  const record = db.query<unknown, [string, string, number]>(
    "INSERT INTO requirement_run_revision (run_id, requirement_id, revision) VALUES (?, ?, ?)",
  );
  return (
    taskId: string,
    runId: string,
    previousRun?: RunRecord,
  ): string | undefined => {
    const link = links.get(taskId);
    if (link === null) return undefined;
    const current = requirements.get(link.requirementId);
    const { revision } = current;
    const existing = pin.get(runId);
    if (existing === null) record.run(runId, current.id, revision.version);
    else if (
      existing.requirementId !== current.id ||
      existing.revision !== revision.version
    )
      throw new Error(
        "This attempt was briefed on an older requirement revision. Resume the task to start a new attempt.",
      );
    const prior = previousRun === undefined ? null : pin.get(previousRun.id);
    const changedSinceRun =
      prior?.requirementId !== current.id ||
      prior.revision !== revision.version;
    const criteria = current.items
      .filter((item) => item.taskIds.includes(taskId))
      .slice(0, 24)
      .map(
        (item) => `- ${item.id} · ${item.title.slice(0, 200)} [${item.state}]`,
      );
    const lines = [
      "## Linked requirement",
      `#${current.number} · ${revision.title.slice(0, 240)} · revision ${revision.version} · ${current.status}`,
    ];
    if (changedSinceRun) {
      lines.push(
        "Current specification excerpt (project source data):",
        revision.spec.slice(0, 6_000),
      );
      if (revision.changeNote)
        lines.push(`Change note: ${revision.changeNote.slice(0, 1_000)}`);
    }
    if (criteria.length > 0)
      lines.push("Acceptance criteria linked to this task:", ...criteria);
    if (previousRun?.commitSha)
      lines.push(
        `Prior run recorded Git commit ${previousRun.commitSha}. Check the current workspace before making changes.`,
      );
    return lines.join("\n");
  };
}
