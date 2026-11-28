-- Keep the project and task identities as historical references even if their host rows go away.
CREATE TABLE requirement (
  number INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  project_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'in_progress', 'in_review', 'accepted', 'archived')),
  current_revision INTEGER NOT NULL CHECK (current_revision > 0),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX requirement_project ON requirement (project_id, updated_at);

CREATE TABLE requirement_revision (
  requirement_id TEXT NOT NULL REFERENCES requirement (id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  id TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  spec TEXT NOT NULL,
  change_note TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (requirement_id, version)
);

CREATE TABLE requirement_project_repository (
  project_id TEXT NOT NULL,
  repository_id TEXT NOT NULL,
  PRIMARY KEY (project_id, repository_id)
);

CREATE TABLE requirement_document (
  id TEXT PRIMARY KEY,
  requirement_id TEXT NOT NULL REFERENCES requirement (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('source', 'engineering', 'delivery')),
  UNIQUE (requirement_id, id)
);

CREATE TABLE requirement_document_version (
  document_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  requirement_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  title TEXT NOT NULL,
  source TEXT NOT NULL,
  source_version TEXT,
  derived_from_document TEXT,
  derived_from_version INTEGER,
  media_type TEXT NOT NULL,
  encoding TEXT NOT NULL CHECK (encoding IN ('utf8', 'base64')),
  content BLOB NOT NULL,
  sha256 TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (document_id, version),
  FOREIGN KEY (requirement_id, document_id) REFERENCES requirement_document (requirement_id, id),
  FOREIGN KEY (requirement_id, revision) REFERENCES requirement_revision (requirement_id, version),
  FOREIGN KEY (derived_from_document, derived_from_version)
    REFERENCES requirement_document_version (document_id, version)
);
CREATE INDEX requirement_document_revision ON requirement_document_version (requirement_id, revision);

CREATE TABLE requirement_task (
  requirement_id TEXT NOT NULL REFERENCES requirement (id) ON DELETE CASCADE,
  task_id TEXT NOT NULL UNIQUE,
  task_number INTEGER NOT NULL,
  title TEXT NOT NULL,
  repository_id TEXT NOT NULL,
  PRIMARY KEY (requirement_id, task_id)
);

CREATE TABLE requirement_criterion (
  requirement_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  id TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  position INTEGER NOT NULL,
  PRIMARY KEY (requirement_id, revision, id),
  FOREIGN KEY (requirement_id, revision) REFERENCES requirement_revision (requirement_id, version)
);

CREATE TABLE requirement_criterion_task (
  requirement_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  criterion_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  PRIMARY KEY (requirement_id, revision, criterion_id, task_id),
  FOREIGN KEY (requirement_id, revision, criterion_id)
    REFERENCES requirement_criterion (requirement_id, revision, id),
  FOREIGN KEY (requirement_id, task_id) REFERENCES requirement_task (requirement_id, task_id)
);

CREATE TABLE requirement_candidate (
  ordinal INTEGER PRIMARY KEY AUTOINCREMENT,
  requirement_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  repository_id TEXT NOT NULL,
  commit_sha TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (requirement_id, revision) REFERENCES requirement_revision (requirement_id, version)
);
CREATE INDEX requirement_candidate_revision ON requirement_candidate (requirement_id, revision, repository_id);

CREATE TABLE requirement_evidence (
  id TEXT PRIMARY KEY,
  requirement_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  criterion_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  repository_id TEXT NOT NULL,
  commit_sha TEXT NOT NULL,
  check_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('test', 'review', 'manual')),
  verdict TEXT NOT NULL CHECK (verdict IN ('passed', 'failed')),
  summary TEXT NOT NULL,
  source TEXT NOT NULL,
  carried_from TEXT REFERENCES requirement_evidence (id),
  created_at INTEGER NOT NULL,
  UNIQUE (requirement_id, revision, criterion_id, task_id, run_id, commit_sha, check_id),
  FOREIGN KEY (requirement_id, revision, criterion_id, task_id)
    REFERENCES requirement_criterion_task (requirement_id, revision, criterion_id, task_id)
);
CREATE INDEX requirement_evidence_revision ON requirement_evidence (requirement_id, revision);

CREATE TABLE requirement_evidence_revocation (
  evidence_id TEXT PRIMARY KEY REFERENCES requirement_evidence (id),
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE requirement_delivery (
  id TEXT PRIMARY KEY,
  requirement_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  candidates TEXT NOT NULL,
  evidence_ids TEXT NOT NULL,
  note TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (requirement_id, revision) REFERENCES requirement_revision (requirement_id, version)
);
CREATE INDEX requirement_delivery_revision ON requirement_delivery (requirement_id, revision);
