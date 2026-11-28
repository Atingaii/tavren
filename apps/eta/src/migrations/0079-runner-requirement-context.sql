CREATE TABLE workbench_runner_operation_requirement (
  operation_id TEXT PRIMARY KEY REFERENCES workbench_runner_operation (id),
  requirement_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  UNIQUE (operation_id, requirement_id, revision),
  FOREIGN KEY (requirement_id, revision) REFERENCES requirement_revision (requirement_id, version)
);

CREATE TABLE workbench_runner_delivery_requirement (
  delivery_id TEXT NOT NULL REFERENCES workbench_runner_delivery (id),
  requirement_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  operation_id TEXT NOT NULL,
  mission_phase TEXT NOT NULL CHECK (mission_phase IN ('settled', 'ended')),
  event_cursor INTEGER NOT NULL CHECK (event_cursor > 0),
  observed_at INTEGER NOT NULL,
  PRIMARY KEY (delivery_id, requirement_id, revision),
  FOREIGN KEY (operation_id, requirement_id, revision)
    REFERENCES workbench_runner_operation_requirement (operation_id, requirement_id, revision)
);
