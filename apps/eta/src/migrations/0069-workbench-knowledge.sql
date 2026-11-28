-- The durable event log doubles as the local outbox. Producers can append in the same
-- transaction as their state change. Consumers own their independent progress.
CREATE TABLE workbench_event (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  project_id TEXT NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  source TEXT NOT NULL,
  requirement_id TEXT,
  task_id TEXT,
  run_id TEXT,
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
  occurred_at INTEGER NOT NULL,
  dedupe_key TEXT,
  UNIQUE (project_id, source, dedupe_key)
);

CREATE INDEX workbench_event_project_sequence ON workbench_event (project_id, sequence);

CREATE TABLE workbench_event_checkpoint (
  consumer TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  sequence INTEGER NOT NULL CHECK (sequence >= 0),
  PRIMARY KEY (consumer, project_id)
);

-- Source snapshots and published revisions are append-only at the service boundary.
CREATE TABLE knowledge_source (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  origin TEXT NOT NULL,
  source_version TEXT NOT NULL,
  body TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  event_sequence INTEGER NOT NULL REFERENCES workbench_event (sequence) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  UNIQUE (project_id, origin, source_version)
);

CREATE INDEX knowledge_source_project_sequence ON knowledge_source (project_id, event_sequence);

CREATE TABLE dream_schedule (
  project_id TEXT NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('daily', 'deep')),
  schedule_json TEXT NOT NULL CHECK (json_valid(schedule_json)),
  timezone TEXT NOT NULL,
  enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
  next_due_at INTEGER NOT NULL,
  retry_after INTEGER,
  last_sequence INTEGER NOT NULL DEFAULT 0 CHECK (last_sequence >= 0),
  PRIMARY KEY (project_id, kind)
);

CREATE INDEX dream_schedule_due ON dream_schedule (enabled, next_due_at);

CREATE TABLE dream_run (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('running', 'completed', 'failed')),
  due_at INTEGER NOT NULL,
  from_sequence INTEGER NOT NULL,
  through_sequence INTEGER NOT NULL,
  has_more INTEGER NOT NULL CHECK (has_more IN (0, 1)),
  schedule_json TEXT NOT NULL,
  timezone TEXT NOT NULL,
  lease_until INTEGER NOT NULL,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  report TEXT,
  error TEXT,
  FOREIGN KEY (project_id, kind) REFERENCES dream_schedule (project_id, kind) ON DELETE CASCADE
);

CREATE UNIQUE INDEX dream_project_active ON dream_run (project_id) WHERE state = 'running';
CREATE INDEX dream_run_project_time ON dream_run (project_id, started_at);

CREATE TABLE knowledge_candidate (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  rationale TEXT NOT NULL,
  base_version INTEGER NOT NULL CHECK (base_version >= 0),
  source_ids_json TEXT NOT NULL CHECK (json_valid(source_ids_json)),
  event_sequences_json TEXT NOT NULL CHECK (json_valid(event_sequences_json)),
  dream_run_id TEXT REFERENCES dream_run (id) ON DELETE SET NULL,
  state TEXT NOT NULL CHECK (state IN ('pending', 'published', 'rejected')),
  created_at INTEGER NOT NULL,
  reviewed_at INTEGER,
  review_note TEXT,
  published_version INTEGER
);

CREATE INDEX knowledge_candidate_project ON knowledge_candidate (project_id, created_at);

CREATE TABLE knowledge_revision (
  project_id TEXT NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  source_ids_json TEXT NOT NULL CHECK (json_valid(source_ids_json)),
  event_sequences_json TEXT NOT NULL CHECK (json_valid(event_sequences_json)),
  candidate_id TEXT REFERENCES knowledge_candidate (id) ON DELETE SET NULL,
  rollback_from INTEGER,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, slug, version)
);
