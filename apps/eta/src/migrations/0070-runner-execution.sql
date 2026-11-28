CREATE TABLE workbench_runner_binding (
  task_id TEXT PRIMARY KEY REFERENCES task (id) ON DELETE RESTRICT,
  crew_id TEXT NOT NULL,
  workspace TEXT NOT NULL,
  mission_title TEXT NOT NULL UNIQUE,
  mission_id TEXT UNIQUE,
  members TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(members)),
  created_at INTEGER NOT NULL
);

CREATE TABLE workbench_runner_operation (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES workbench_runner_binding (task_id),
  kind TEXT NOT NULL CHECK (kind IN ('start', 'post', 'resume', 'stop')),
  state TEXT NOT NULL CHECK (state IN ('pending', 'unknown', 'confirmed', 'rejected')),
  input TEXT NOT NULL CHECK (json_valid(input)),
  event_id TEXT,
  event_cursor INTEGER,
  error TEXT,
  owner_pid INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  finished_at INTEGER
);

CREATE UNIQUE INDEX workbench_runner_operation_open
ON workbench_runner_operation (task_id) WHERE state IN ('pending', 'unknown');
