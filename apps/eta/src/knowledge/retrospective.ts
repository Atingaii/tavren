import type { Database } from "bun:sqlite";

const DAY_MS = 24 * 60 * 60_000;
export const RETROSPECTIVE_WEEK_MS = 7 * DAY_MS;

export function projectRetrospective(
  db: Database,
  projectId: string,
  from: number,
  to: number,
) {
  if (
    !Number.isSafeInteger(from) ||
    !Number.isSafeInteger(to) ||
    from < 0 ||
    to < from ||
    to - from > 366 * DAY_MS
  )
    throw new Error("retrospective needs a window of at most 366 days");
  const range: [string, number, number] = [projectId, from, to];
  const runs = db
    .query<
      { status: string; runs: number; strictResumes: number },
      typeof range
    >(
      `SELECT r.status, count(*) AS runs, count(r.resume_input) AS strictResumes
     FROM task_run r JOIN task t ON t.id = r.task_id
     WHERE t.project_id = ? AND r.agent_id IS NULL
       AND r.finished_at BETWEEN ? AND ? AND r.status IN ('completed', 'failed', 'interrupted')
     GROUP BY r.status ORDER BY r.status`,
    )
    .all(...range);
  const failures = db
    .query<{ code: string; count: number }, typeof range>(
      `SELECT COALESCE(r.error_code, 'uncategorized') AS code, count(*) AS count
     FROM task_run r JOIN task t ON t.id = r.task_id
     WHERE t.project_id = ? AND r.agent_id IS NULL AND r.status = 'failed' AND r.finished_at BETWEEN ? AND ?
     GROUP BY code ORDER BY count DESC, code LIMIT 15`,
    )
    .all(...range);
  const repeatExecutions = db
    .query<{ tasks: number }, typeof range>(
      `SELECT count(*) AS tasks FROM (
       SELECT r.task_id FROM task_run r JOIN task t ON t.id = r.task_id
       WHERE t.project_id = ? AND r.agent_id IS NULL AND r.finished_at BETWEEN ? AND ?
         AND r.status IN ('completed', 'failed', 'interrupted')
       GROUP BY r.task_id HAVING count(*) > 1
     )`,
    )
    .get(...range)!.tasks;
  const firstChecks = db
    .query<{ kind: string; observed: number; passed: number }, typeof range>(
      `WITH first_check AS (
       SELECT e.kind, e.verdict, e.created_at, row_number() OVER (
         PARTITION BY e.requirement_id, e.revision, e.criterion_id, e.repository_id, e.check_id
         ORDER BY e.created_at, e.rowid
       ) AS attempt
       FROM requirement_evidence e JOIN requirement req ON req.id = e.requirement_id
       WHERE req.project_id = ? AND e.carried_from IS NULL
         AND NOT EXISTS (SELECT 1 FROM requirement_evidence_revocation x WHERE x.evidence_id = e.id)
     )
     SELECT kind, count(*) AS observed, sum(verdict = 'passed') AS passed
     FROM first_check WHERE attempt = 1 AND created_at BETWEEN ? AND ? GROUP BY kind ORDER BY kind`,
    )
    .all(...range);
  const interventions = db
    .query<{ answered: number }, typeof range>(
      `SELECT count(*) AS answered FROM interaction i
     WHERE EXISTS (
       SELECT 1 FROM task_run r JOIN task t ON t.id = r.task_id
       WHERE r.session_id = i.session_id AND t.project_id = ?
     ) AND i.status = 'answered' AND i.updated_at BETWEEN ? AND ?`,
    )
    .get(...range)!.answered;
  const crews = db
    .query<
      { crewId: string; action: string; state: string; count: number },
      typeof range
    >(
      `SELECT b.crew_id AS crewId, op.kind AS action, op.state, count(*) AS count
     FROM workbench_runner_operation op JOIN workbench_runner_binding b ON b.task_id = op.task_id
     JOIN task t ON t.id = b.task_id
     WHERE t.project_id = ? AND op.created_at BETWEEN ? AND ?
     GROUP BY crewId, action, op.state ORDER BY crewId, action, op.state LIMIT 150`,
    )
    .all(...range);
  return {
    projectId,
    from,
    to,
    runs,
    failures,
    repeatExecutions,
    firstChecks,
    answeredTaskQuestions: interventions,
    runnerOperations: crews,
  };
}

export type Retrospective = ReturnType<typeof projectRetrospective>;
