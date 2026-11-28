CREATE TABLE workbench_integration (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES project(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('wecom', 'github', 'ci')),
  title TEXT NOT NULL,
  external_project_key TEXT NOT NULL,
  secret_sha256 TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  revoked_at INTEGER
);

CREATE INDEX workbench_integration_project
  ON workbench_integration(project_id, created_at);
