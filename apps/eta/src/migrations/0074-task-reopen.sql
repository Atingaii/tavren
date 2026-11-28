-- Persist the exact preparation before Git changes any worktree or creates a new branch. The
-- ledger survives a Host crash between Git and the transaction that queues the continued run.
CREATE TABLE task_reopen (
  task_id TEXT NOT NULL REFERENCES task (id) ON DELETE CASCADE,
  previous_run_id TEXT NOT NULL,
  previous_branch TEXT NOT NULL,
  previous_sha TEXT NOT NULL,
  base_sha TEXT NOT NULL,
  branch TEXT NOT NULL,
  input TEXT NOT NULL,
  run_id TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (task_id, previous_run_id),
  UNIQUE (task_id, branch)
);
CREATE UNIQUE INDEX task_reopen_pending ON task_reopen (task_id) WHERE run_id IS NULL;
