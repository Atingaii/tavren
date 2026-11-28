CREATE TABLE workbench_project_policy (
  project_id TEXT NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  version INTEGER NOT NULL CHECK (version > 0),
  runner_delegation INTEGER NOT NULL CHECK (runner_delegation IN (0, 1)),
  auto_accept INTEGER NOT NULL CHECK (auto_accept IN (0, 1)),
  inbound_review INTEGER NOT NULL CHECK (inbound_review IN (0, 1)),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, version)
);
