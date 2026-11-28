-- Capture the specification used to brief an executor. An older run keeps its original revision.
CREATE TABLE requirement_run_revision (
  run_id TEXT PRIMARY KEY REFERENCES task_run(id) ON DELETE CASCADE,
  requirement_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  FOREIGN KEY (requirement_id, revision) REFERENCES requirement_revision(requirement_id, version)
);
