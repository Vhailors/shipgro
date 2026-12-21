-- Tend's scheduled release checks belong to one project. The API and the worker apply this file before their first
-- monitor read, so it must stay safe to apply again; the advisory lock keeps two processes from applying it at once.
BEGIN;
-- Applying it again raises an "already exists, skipping" notice per statement, which clients would print.
SET LOCAL client_min_messages = warning;
SELECT pg_advisory_xact_lock(hashtextextended('migration 002_runner_monitors', 0));
CREATE TABLE IF NOT EXISTS runner_monitors(id uuid PRIMARY KEY,plan jsonb NOT NULL,due timestamptz NOT NULL DEFAULT now(),cancelled boolean NOT NULL DEFAULT false,machine text,lease uuid,expires timestamptz);
CREATE TABLE IF NOT EXISTS runner_check_results(id uuid PRIMARY KEY,monitor uuid REFERENCES runner_monitors,release text NOT NULL,at timestamptz NOT NULL DEFAULT now(),result jsonb NOT NULL);
ALTER TABLE runner_monitors ADD COLUMN IF NOT EXISTS tenant_id uuid, ADD COLUMN IF NOT EXISTS project_id uuid;
ALTER TABLE runner_check_results ADD COLUMN IF NOT EXISTS tenant_id uuid, ADD COLUMN IF NOT EXISTS project_id uuid;
-- Monitors scheduled before this migration name no project, so no project member could read or cancel them: they
-- stop here, and they and their results stay in the database for the operator.
UPDATE runner_monitors SET cancelled=true,lease=NULL,expires=NULL WHERE tenant_id IS NULL AND NOT cancelled;
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conname='runner_monitors_project') THEN
    ALTER TABLE runner_monitors ADD CONSTRAINT runner_monitors_project FOREIGN KEY(tenant_id,project_id) REFERENCES projects(tenant_id,id) ON DELETE CASCADE;
    ALTER TABLE runner_monitors ADD CONSTRAINT runner_monitors_scoped CHECK((tenant_id IS NULL)=(project_id IS NULL) AND (cancelled OR tenant_id IS NOT NULL));
    ALTER TABLE runner_monitors ADD CONSTRAINT runner_monitors_scope_key UNIQUE(tenant_id,project_id,id);
    ALTER TABLE runner_check_results ADD CONSTRAINT runner_check_results_monitor FOREIGN KEY(tenant_id,project_id,monitor) REFERENCES runner_monitors(tenant_id,project_id,id) ON DELETE CASCADE;
    ALTER TABLE runner_check_results ADD CONSTRAINT runner_check_results_scoped CHECK((tenant_id IS NULL)=(project_id IS NULL));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS runner_check_results_latest ON runner_check_results(tenant_id,project_id,monitor,at DESC);
COMMIT;
