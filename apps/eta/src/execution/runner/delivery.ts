import type { Database } from "bun:sqlite";
import type { RunnerExecutionView } from "./index";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { realpath } from "node:fs/promises";
import { isAbsolute, relative, sep } from "node:path";
import { promisify } from "node:util";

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

interface TaskRepository {
  projectId: string;
  worktree: string;
  branch: string;
  repository: string;
}

interface RequirementExecution {
  requirementId: string;
  revision: number;
  operationId: string;
}

const gitCommand = promisify(execFile);

async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await gitCommand(
    "git",
    ["-c", "core.fsmonitor=false", "-c", "core.untrackedCache=false", ...args],
    { cwd, encoding: "utf8", timeout: 10_000, maxBuffer: 1024 * 1024 },
  );
  return stdout.trim();
}

function repositoryFor(
  db: Database,
  taskId: string,
  repositoryId: string,
): TaskRepository {
  const row = db
    .query<TaskRepository, [string, string]>(
      `SELECT task.project_id AS projectId, task.worktree_path AS worktree,
      task.worktree_branch AS branch, repository.path AS repository
    FROM task JOIN project AS repository ON repository.id = ?
    JOIN machine ON machine.id = repository.machine_id AND machine.kind = 'primary'
    WHERE task.id = ? AND task.workspace_mode = 'worktree' AND task.project_id IS NOT NULL
      AND task.worktree_path IS NOT NULL AND task.worktree_branch IS NOT NULL
      AND (task.project_id = repository.id OR EXISTS (
        SELECT 1 FROM requirement_project_repository AS linked
        WHERE linked.project_id = task.project_id AND linked.repository_id = repository.id))`,
    )
    .get(repositoryId, taskId);
  if (row === null)
    throw new Error(
      "Runner delivery requires a worktree in the task's registered local repository",
    );
  return row;
}

function settled(view: RunnerExecutionView | undefined) {
  if (view === undefined) throw new Error("the task has no Runner Mission");
  if (view.problem !== null) throw new Error(view.problem);
  const snapshot = view.mission;
  if (
    snapshot === null ||
    view.binding.members.length === 0 ||
    view.binding.members.some((member) => member.nativeThreadId === null) ||
    snapshot.pendingQuestions > 0 ||
    snapshot.members.some((member) => member.status === "crashed") ||
    snapshot.lastEventOffset < 1
  )
    throw new Error("Runner has no complete settled Mission evidence yet");
  const phase = snapshot.phase;
  if (
    phase !== "settled" &&
    !(phase === "ended" && snapshot.mission.status === "completed")
  )
    throw new Error(
      "the Runner Mission must be settled or completed before capture",
    );
  return {
    workspace: view.binding.workspace,
    missionId: snapshot.mission.id,
    missionPhase: phase,
    eventCursor: snapshot.lastEventOffset,
  } as const;
}

async function verifyWorkspace(
  repo: TaskRepository,
  workspace: string,
): Promise<void> {
  const [worktree, cwd] = await Promise.all([
    realpath(repo.worktree),
    realpath(workspace),
  ]);
  const fromRoot = relative(worktree, cwd);
  if (
    worktree === (await realpath(repo.repository)) ||
    isAbsolute(fromRoot) ||
    fromRoot === ".." ||
    fromRoot.startsWith(`..${sep}`)
  )
    throw new Error(
      "the Runner workspace is no longer the task's isolated Git worktree",
    );

  const [root, worktreeGit, projectGit, branch] = await Promise.all([
    git(cwd, "rev-parse", "--show-toplevel"),
    git(cwd, "rev-parse", "--path-format=absolute", "--git-common-dir"),
    git(
      repo.repository,
      "rev-parse",
      "--path-format=absolute",
      "--git-common-dir",
    ),
    git(cwd, "symbolic-ref", "--short", "HEAD"),
  ]);
  if (
    (await realpath(root)) !== worktree ||
    (await realpath(worktreeGit)) !== (await realpath(projectGit)) ||
    branch !== repo.branch
  )
    throw new Error(
      "the Runner worktree repository or branch differs from the task's binding",
    );
}

async function cleanCommit(workspace: string): Promise<string> {
  if (
    (await git(
      workspace,
      "status",
      "--porcelain=v1",
      "--untracked-files=all",
    )) !== ""
  )
    throw new Error(
      "commit all Runner worktree changes before capturing delivery",
    );
  const sha = await git(workspace, "rev-parse", "--verify", "HEAD^{commit}");
  if (!/^(?:[a-f\d]{40}|[a-f\d]{64})$/.test(sha))
    throw new Error("the Runner worktree has no verifiable Git commit");
  return sha;
}

function operationWatermark(db: Database, taskId: string): number {
  const row = db
    .query<{ last: number | null; unresolved: number | null }, [string]>(
      `SELECT MAX(rowid) AS last, SUM(state IN ('pending', 'unknown')) AS unresolved
    FROM workbench_runner_operation WHERE task_id = ?`,
    )
    .get(taskId);
  if (row?.unresolved)
    throw new Error(
      "reconcile the unresolved Runner operation before capturing delivery",
    );
  return row?.last ?? 0;
}

function requirementExecution(
  db: Database,
  taskId: string,
): RequirementExecution | null {
  const current = db
    .query<Omit<RequirementExecution, "operationId">, [string]>(
      `SELECT requirement.id AS requirementId, requirement.current_revision AS revision
         FROM requirement_task JOIN requirement ON requirement.id = requirement_task.requirement_id
        WHERE requirement_task.task_id = ?`,
    )
    .get(taskId);
  if (current === null) return null;
  const dispatched = db
    .query<
      {
        operationId: string;
        requirementId: string | null;
        revision: number | null;
      },
      [string]
    >(
      `SELECT operation.id AS operationId, context.requirement_id AS requirementId, context.revision
         FROM workbench_runner_operation AS operation
         LEFT JOIN workbench_runner_operation_requirement AS context ON context.operation_id = operation.id
        WHERE operation.task_id = ? AND operation.state = 'confirmed' AND operation.kind IN ('start', 'post')
        ORDER BY operation.rowid DESC LIMIT 1`,
    )
    .get(taskId);
  if (
    dispatched?.requirementId !== current.requirementId ||
    dispatched.revision !== current.revision
  )
    throw new Error(
      "the current requirement revision needs a new Runner dispatch before capturing delivery",
    );
  return { ...current, operationId: dispatched.operationId };
}

export async function captureRunnerDelivery(
  db: Database,
  inspect: () => Promise<RunnerExecutionView | undefined>,
  taskId: string,
  repositoryId: string,
): Promise<RunnerDelivery> {
  const current = settled(await inspect());
  const marker = operationWatermark(db, taskId);
  const repo = repositoryFor(db, taskId, repositoryId);
  const context = requirementExecution(db, taskId);
  await verifyWorkspace(repo, current.workspace);
  const commitSha = await cleanCommit(current.workspace);
  const after = settled(await inspect());
  if (
    JSON.stringify(current) !== JSON.stringify(after) ||
    commitSha !== (await cleanCommit(current.workspace))
  )
    throw new Error(
      "the Runner Mission or Git commit changed during delivery capture",
    );

  return db
    .transaction(() => {
      if (
        marker !== operationWatermark(db, taskId) ||
        JSON.stringify(repo) !==
          JSON.stringify(repositoryFor(db, taskId, repositoryId)) ||
        JSON.stringify(context) !==
          JSON.stringify(requirementExecution(db, taskId))
      )
        throw new Error(
          "the Runner execution or repository changed during delivery capture",
        );
      db.run(
        `INSERT INTO workbench_runner_delivery (id, task_id, project_id, repository_id, mission_id, commit_sha, mission_phase, event_cursor, observed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (task_id, repository_id, mission_id, commit_sha) DO NOTHING`,
        [
          randomUUID(),
          taskId,
          repo.projectId,
          repositoryId,
          current.missionId,
          commitSha,
          current.missionPhase,
          current.eventCursor,
          Date.now(),
        ],
      );
      const proof = db
        .query<RunnerDelivery, [string, string, string, string]>(
          `SELECT id, 'runner_delivery' AS kind, task_id AS taskId, project_id AS projectId, repository_id AS repositoryId,
        mission_id AS missionId, commit_sha AS commitSha, mission_phase AS missionPhase, event_cursor AS eventCursor, observed_at AS observedAt
      FROM workbench_runner_delivery WHERE task_id = ? AND repository_id = ? AND mission_id = ? AND commit_sha = ?`,
        )
        .get(taskId, repositoryId, current.missionId, commitSha)!;
      if (context !== null) {
        db.run(
          `INSERT INTO workbench_runner_delivery_requirement
             (delivery_id, requirement_id, revision, operation_id, mission_phase, event_cursor, observed_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (delivery_id, requirement_id, revision) DO NOTHING`,
          [
            proof.id,
            context.requirementId,
            context.revision,
            context.operationId,
            current.missionPhase,
            current.eventCursor,
            Date.now(),
          ],
        );
      }
      return proof;
    })
    .immediate();
}
