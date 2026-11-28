ALTER TABLE requirement_evidence ADD COLUMN run_kind TEXT NOT NULL
  DEFAULT 'eta_run' CHECK (run_kind IN ('eta_run', 'runner_delivery'));
