CREATE TABLE workbench_runner_delivery (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES workbench_runner_binding (task_id),
  project_id TEXT NOT NULL,
  repository_id TEXT NOT NULL,
  mission_id TEXT NOT NULL REFERENCES workbench_runner_binding (mission_id),
  commit_sha TEXT NOT NULL,
  mission_phase TEXT NOT NULL CHECK (mission_phase IN ('settled', 'ended')),
  event_cursor INTEGER NOT NULL CHECK (event_cursor > 0),
  observed_at INTEGER NOT NULL,
  UNIQUE (task_id, repository_id, mission_id, commit_sha)
);
