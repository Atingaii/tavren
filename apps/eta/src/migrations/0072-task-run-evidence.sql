-- Existing and non-Git runs have no observable commit to attest.
ALTER TABLE task_run ADD COLUMN commit_sha TEXT;
ALTER TABLE task_run ADD COLUMN commit_repository_id TEXT;
ALTER TABLE requirement_evidence ADD COLUMN run_finished_at INTEGER NOT NULL DEFAULT 0;
