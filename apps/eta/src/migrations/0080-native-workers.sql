-- A discovered runtime fills a stable worker slot. Deleting the worker leaves the slot empty;
-- repeated probes must not recreate an agent the user chose to remove.
CREATE TABLE native_worker (
  machine_id TEXT NOT NULL REFERENCES machine (id) ON DELETE CASCADE,
  runtime TEXT NOT NULL CHECK (runtime IN ('codex', 'antigravity')),
  agent_id TEXT REFERENCES agent (id) ON DELETE SET NULL,
  PRIMARY KEY (machine_id, runtime)
);
