-- 085_project_forms.sql
-- Project-owned data collection forms and anonymous respondent submissions.

CREATE TABLE IF NOT EXISTS project_forms (
    id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id      UUID        NOT NULL REFERENCES workspace_projects(id) ON DELETE CASCADE,
    owner_uid       TEXT        NOT NULL,
    title           TEXT        NOT NULL DEFAULT 'Untitled form',
    description     TEXT        NOT NULL DEFAULT '',
    form_schema     JSONB       NOT NULL DEFAULT '{"questions":[]}'::jsonb,
    status          TEXT        NOT NULL DEFAULT 'draft',
    share_token     TEXT        NOT NULL,
    response_count  INTEGER     NOT NULL DEFAULT 0,
    settings        JSONB       NOT NULL DEFAULT '{}'::jsonb,
    metadata        JSONB       NOT NULL DEFAULT '{}'::jsonb,
    published_at    TIMESTAMPTZ,
    closed_at       TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at      TIMESTAMPTZ,
    CONSTRAINT project_forms_status_check CHECK (status IN ('draft', 'published', 'closed', 'archived', 'trashed')),
    CONSTRAINT project_forms_share_token_shape CHECK (share_token ~ '^[a-f0-9]{32,64}$')
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_project_forms_share_token
    ON project_forms(share_token)
    WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_project_forms_project
    ON project_forms(project_id)
    WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_project_forms_owner
    ON project_forms(owner_uid);
CREATE INDEX IF NOT EXISTS idx_project_forms_status
    ON project_forms(status)
    WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS project_form_responses (
    id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    form_id         UUID        NOT NULL REFERENCES project_forms(id) ON DELETE CASCADE,
    answers         JSONB       NOT NULL DEFAULT '{}'::jsonb,
    respondent      JSONB       NOT NULL DEFAULT '{}'::jsonb,
    ip_hash         TEXT        NOT NULL DEFAULT '',
    user_agent      TEXT        NOT NULL DEFAULT '',
    metadata        JSONB       NOT NULL DEFAULT '{}'::jsonb,
    submitted_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_project_form_responses_form
    ON project_form_responses(form_id, submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_project_form_responses_ip
    ON project_form_responses(ip_hash, submitted_at DESC);

CREATE OR REPLACE FUNCTION increment_project_form_response_count()
RETURNS TRIGGER AS $$
BEGIN
    UPDATE project_forms
    SET response_count = response_count + 1,
        updated_at = NOW()
    WHERE id = NEW.form_id;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_project_form_response_count ON project_form_responses;
CREATE TRIGGER trg_project_form_response_count
    AFTER INSERT ON project_form_responses
    FOR EACH ROW
    EXECUTE FUNCTION increment_project_form_response_count();

DROP TRIGGER IF EXISTS trg_project_forms_updated_at ON project_forms;
CREATE TRIGGER trg_project_forms_updated_at
    BEFORE UPDATE ON project_forms
    FOR EACH ROW
    EXECUTE FUNCTION trigger_set_updated_at();
