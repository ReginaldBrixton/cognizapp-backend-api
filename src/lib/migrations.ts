import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import postgres, { type Sql } from "postgres";

import { env } from "../config/env";

const __dirname = dirname(fileURLToPath(import.meta.url));
const MAX_MIGRATION_ATTEMPTS = 3;

function assertCognizapDatabase(databaseUrl: string) {
  const databaseName = new URL(databaseUrl).pathname.replace(/^\//, "");
  if (databaseName !== "cognizap") {
    throw new Error(
      `Migration database URL must point to the cognizap database, not ${databaseName || "an empty database name"}`,
    );
  }
}

function directNeonUrl(databaseUrl: string) {
  const parsed = new URL(databaseUrl);
  parsed.hostname = parsed.hostname.replace(/-pooler(?=\.)/, "");
  return parsed.toString();
}

function migrationDatabaseUrl() {
  const configuredUrl =
    process.env.MIGRATION_DATABASE_URL?.trim() ?? process.env.DATABASE_URL_DIRECT?.trim();
  const databaseUrl = configuredUrl || directNeonUrl(env.databaseUrl);
  assertCognizapDatabase(databaseUrl);
  return databaseUrl;
}

function createMigrationDb() {
  return postgres(migrationDatabaseUrl(), {
    max: 1,
    idle_timeout: 5,
    connect_timeout: 30,
    prepare: false,
    onnotice: (notice) => {
      if (!["42P06", "42P07", "42710"].includes(notice.code ?? "")) {
        console.warn("[pg notice]", notice.message);
      }
    },
    transform: {
      undefined: null,
    },
  });
}

function isConnectionClosedError(error: unknown) {
  const candidate = error as { code?: string; errno?: string; message?: string };
  return (
    candidate.code === "CONNECTION_CLOSED" ||
    candidate.errno === "CONNECTION_CLOSED" ||
    candidate.message?.includes("CONNECTION_CLOSED")
  );
}

function isConcurrentMigrationConflict(error: unknown) {
  const candidate = error as { code?: string; message?: string };
  return (
    candidate.code === "XX000" &&
    /tuple concurrently updated/i.test(candidate.message ?? "")
  );
}

function statementsForMigration(sql: string) {
  if (!/CREATE\s+INDEX\s+CONCURRENTLY/i.test(sql)) {
    return [sql];
  }

  return sql
    .split(";")
    .map((statement) => statement.trim())
    .filter(Boolean);
}

// ── Inline migrations ─────────────────────────────────────────────────────
// On Vercel serverless, dynamically-read SQL files (via readdir) may not be
// included in the function bundle. Inline migrations guarantee they run.
// Keys must match the filenames in src/sql/migrations/.
const INLINE_MIGRATIONS: Record<string, string> = {
  "085_project_forms.sql": `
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
`,
  "084_complete_foreign_key_indexes.sql": "-- Complete foreign-key index coverage for high-value relational integrity paths.\n-- Audit of 107 foreign keys found 15 FK columns without any supporting index\n-- whose leading column matches the constraint. These indexes accelerate JOINs,\n-- cascading deletes, and SET NULL referential checks as support/referral data grows.\n-- CONCURRENTLY avoids write blocking. Each statement is executed individually by\n-- the migration runner when CONCURRENTLY is present.\n\nCREATE INDEX CONCURRENTLY IF NOT EXISTS idx_role_permissions_permission\n  ON app.role_permissions(permission);\n\nCREATE INDEX CONCURRENTLY IF NOT EXISTS idx_support_payments_proof_file\n  ON app.support_payments(proof_file_id);\n\nCREATE INDEX CONCURRENTLY IF NOT EXISTS idx_support_preview_assets_source_file\n  ON app.support_preview_assets(source_file_id);\n\nCREATE INDEX CONCURRENTLY IF NOT EXISTS idx_support_referral_reward_events_referral\n  ON app.support_referral_reward_events(referral_id);\n\nCREATE INDEX CONCURRENTLY IF NOT EXISTS idx_support_referral_reward_events_request\n  ON app.support_referral_reward_events(request_id);\n\nCREATE INDEX CONCURRENTLY IF NOT EXISTS idx_support_referrals_last_payment\n  ON app.support_referrals(last_payment_id);\n\nCREATE INDEX CONCURRENTLY IF NOT EXISTS idx_support_referrals_referred_client\n  ON app.support_referrals(referred_client_id);\n\nCREATE INDEX CONCURRENTLY IF NOT EXISTS idx_support_requests_discount_code\n  ON app.support_requests(discount_code_id);\n\nCREATE INDEX CONCURRENTLY IF NOT EXISTS idx_support_requests_payment_proof_file\n  ON app.support_requests(payment_proof_file_id);\n\nCREATE INDEX CONCURRENTLY IF NOT EXISTS idx_support_wallet_transactions_payment\n  ON app.support_wallet_transactions(payment_id);\n\nCREATE INDEX CONCURRENTLY IF NOT EXISTS idx_support_wallet_transactions_referral\n  ON app.support_wallet_transactions(referral_id);\n\nCREATE INDEX CONCURRENTLY IF NOT EXISTS idx_support_wallet_transactions_reward_event\n  ON app.support_wallet_transactions(reward_event_id);\n\nCREATE INDEX CONCURRENTLY IF NOT EXISTS idx_tasks_document\n  ON app.tasks(document_id);\n\nCREATE INDEX CONCURRENTLY IF NOT EXISTS idx_users_referred_by_user\n  ON auth.users(referred_by_user_id);\n\nCREATE INDEX CONCURRENTLY IF NOT EXISTS idx_workspace_subscriptions_plan\n  ON app.workspace_subscriptions(plan_id);\n",
  "082_missing_foreign_key_indexes.sql": "-- Add missing indexes on foreign-key columns used in hot lookup paths.\n-- Verified against src/sql/migrations 001-081: these FK columns have no index\n-- whose first column is the FK, no UNIQUE constraint, and no PK coverage.\n--\n-- Each index is created inside its own exception-handling block: in the Vercel\n-- serverless fallback path only a subset of migrations run inline, so a table\n-- may not exist yet on a fresh database. Skipping a missing table keeps the\n-- remaining indexes (and cold start) intact; the index is created on a later\n-- boot once the table exists.\n\nDO $$\nDECLARE\n  stmts text[] := ARRAY[\n    -- Support desk: lookups of orders/quotes/deliveries/previews by request\n    'CREATE INDEX IF NOT EXISTS idx_support_orders_request ON app.support_orders(request_id)',\n    'CREATE INDEX IF NOT EXISTS idx_support_orders_quote ON app.support_orders(quote_id)',\n    'CREATE INDEX IF NOT EXISTS idx_support_quotes_request ON app.support_quotes(request_id)',\n    'CREATE INDEX IF NOT EXISTS idx_support_requests_client ON app.support_requests(client_id)',\n    'CREATE INDEX IF NOT EXISTS idx_support_wallet_transactions_request ON app.support_wallet_transactions(request_id)',\n    'CREATE INDEX IF NOT EXISTS idx_support_deliveries_file ON app.support_deliveries(file_id)',\n    'CREATE INDEX IF NOT EXISTS idx_support_preview_assets_file ON app.support_preview_assets(file_id)',\n    'CREATE INDEX IF NOT EXISTS idx_support_preview_pages_file ON app.support_preview_pages(file_id)',\n    'CREATE INDEX IF NOT EXISTS idx_milestone_file_events_file ON app.milestone_file_events(file_id)',\n    -- Referrals: payout and commission lookups by user/request\n    'CREATE INDEX IF NOT EXISTS idx_referral_payouts_user ON app.referral_payouts(user_id)',\n    'CREATE INDEX IF NOT EXISTS idx_referral_payouts_profile ON app.referral_payouts(payout_profile_id)',\n    'CREATE INDEX IF NOT EXISTS idx_referral_commissions_referred_user ON app.referral_commissions(referred_user_id)',\n    'CREATE INDEX IF NOT EXISTS idx_referral_commissions_relationship ON app.referral_commissions(relationship_id)',\n    'CREATE INDEX IF NOT EXISTS idx_referral_commissions_request ON app.referral_commissions(request_id)',\n    -- Project entities: lookups of tasks by linked document/note/slide\n    'CREATE INDEX IF NOT EXISTS idx_pt_document ON app.project_tasks(document_id) WHERE deleted_at IS NULL',\n    'CREATE INDEX IF NOT EXISTS idx_pt_note ON app.project_tasks(note_id) WHERE deleted_at IS NULL',\n    'CREATE INDEX IF NOT EXISTS idx_pt_slide ON app.project_tasks(slide_id) WHERE deleted_at IS NULL',\n    -- Document tree traversal\n    'CREATE INDEX IF NOT EXISTS idx_documents_parent ON app.documents(parent_id)',\n    'CREATE INDEX IF NOT EXISTS idx_pd_parent ON app.project_documents(parent_id) WHERE deleted_at IS NULL',\n    -- Billing reconciliation\n    'CREATE INDEX IF NOT EXISTS idx_paystack_transactions_support_payment ON app.paystack_transactions(support_payment_id)',\n    'CREATE INDEX IF NOT EXISTS idx_paystack_transactions_plan ON app.paystack_transactions(plan_id)',\n    -- Notifications by actor (admin/system fan-in queries)\n    'CREATE INDEX IF NOT EXISTS idx_notifications_actor ON auth.notifications(actor_id)'\n  ];\n  stmt text;\nBEGIN\n  FOREACH stmt IN ARRAY stmts LOOP\n    BEGIN\n      EXECUTE stmt;\n    EXCEPTION WHEN undefined_table OR undefined_column THEN\n      RAISE NOTICE 'skipping index for missing table/column: %', stmt;\n    END;\n  END LOOP;\nEND $$;\n",
  "081_notification_whatsapp_delivery.sql": "ALTER TABLE auth.notifications\n  ADD COLUMN IF NOT EXISTS delivered_whatsapp BOOLEAN NOT NULL DEFAULT FALSE;\n",
  "080_persistent_session_cleanup.sql": "CREATE OR REPLACE FUNCTION app.cleanup_old_sessions()\n RETURNS integer\n LANGUAGE plpgsql\nAS $function$\nDECLARE\n    v_expired INTEGER;\n    v_revoked INTEGER;\nBEGIN\n    -- Delete sessions whose refresh window ended more than 1 hour ago\n    DELETE FROM auth.sessions\n    WHERE COALESCE(refresh_expires_at, expires_at) < NOW() - INTERVAL '1 hour';\n    GET DIAGNOSTICS v_expired = ROW_COUNT;\n\n    -- Also delete revoked sessions older than 1 hour\n    DELETE FROM auth.sessions\n    WHERE is_revoked = TRUE\n      AND (revoked_at IS NULL OR revoked_at < NOW() - INTERVAL '1 hour');\n    GET DIAGNOSTICS v_revoked = ROW_COUNT;\n\n    RETURN v_expired + v_revoked;\nEND;\n$function$;\n\nCREATE OR REPLACE FUNCTION app.fn_cleanup_user_sessions_on_revoke()\n RETURNS trigger\n LANGUAGE plpgsql\nAS $function$\nBEGIN\n    -- Only run when a session is being revoked\n    IF NEW.is_revoked = TRUE AND (OLD.is_revoked = FALSE OR OLD.is_revoked IS NULL) THEN\n        -- Clean up all expired sessions for this user\n        DELETE FROM auth.sessions\n        WHERE user_id = NEW.user_id\n          AND (\n            COALESCE(refresh_expires_at, expires_at) < NOW()\n            OR (is_revoked = TRUE AND revoked_at < NOW() - INTERVAL '1 hour')\n          )\n          AND id != NEW.id;\n    END IF;\n    RETURN NEW;\nEND;\n$function$;\n\nCREATE OR REPLACE FUNCTION app.get_active_sessions(p_user_id uuid)\n RETURNS TABLE(id uuid, device_name text, device_type text, browser text, os text, ip_address text, country text, city text, created_at timestamp with time zone, last_active timestamp with time zone, expires_at timestamp with time zone, is_current boolean)\n LANGUAGE plpgsql\nAS $function$\nBEGIN\n    -- First clean up expired sessions for this user\n    DELETE FROM auth.sessions AS stale\n    WHERE stale.user_id = p_user_id AND COALESCE(stale.refresh_expires_at, stale.expires_at) < NOW();\n\n    -- Return active sessions\n    RETURN QUERY\n    SELECT \n        s.id, s.device_name, s.device_type, s.browser, s.os,\n        s.ip_address, s.country, s.city,\n        s.created_at, s.last_active, s.expires_at,\n        FALSE AS is_current\n    FROM auth.sessions s\n    WHERE s.user_id = p_user_id\n      AND s.is_revoked = FALSE\n      AND COALESCE(s.refresh_expires_at, s.expires_at) > NOW()\n    ORDER BY s.last_active DESC;\nEND;\n$function$;\n\nCREATE OR REPLACE FUNCTION app.revoke_all_sessions(p_user_id uuid, p_keep_current uuid DEFAULT NULL::uuid)\n RETURNS integer\n LANGUAGE plpgsql\nAS $function$\nDECLARE\n    v_count INTEGER;\nBEGIN\n    UPDATE auth.sessions\n    SET is_revoked = TRUE,\n        revoked_at = NOW(),\n        revoked_reason = 'logout_all',\n        updated_at = NOW()\n    WHERE user_id = p_user_id\n      AND is_revoked = FALSE\n      AND (p_keep_current IS NULL OR id != p_keep_current);\n\n    GET DIAGNOSTICS v_count = ROW_COUNT;\n\n    -- Also delete all expired sessions for this user\n    DELETE FROM auth.sessions\n    WHERE user_id = p_user_id AND COALESCE(refresh_expires_at, expires_at) < NOW();\n\n    RETURN v_count;\nEND;\n$function$;\n\nCREATE OR REPLACE FUNCTION app.revoke_all_sessions(p_user_id uuid, p_keep_current uuid DEFAULT NULL::uuid, p_reason text DEFAULT 'logout_all'::text)\n RETURNS integer\n LANGUAGE plpgsql\nAS $function$\nDECLARE\n    v_count INTEGER;\nBEGIN\n    UPDATE auth.sessions\n    SET is_revoked = TRUE,\n        revoked_at = NOW(),\n        revoked_reason = p_reason,\n        updated_at = NOW()\n    WHERE user_id = p_user_id\n      AND is_revoked = FALSE\n      AND (p_keep_current IS NULL OR id != p_keep_current);\n\n    GET DIAGNOSTICS v_count = ROW_COUNT;\n\n    -- Also delete all expired sessions for this user\n    DELETE FROM auth.sessions\n    WHERE user_id = p_user_id AND COALESCE(refresh_expires_at, expires_at) < NOW();\n\n    RETURN v_count;\nEND;\n$function$;\n\nCREATE OR REPLACE FUNCTION app.revoke_session_and_cleanup(p_session_id uuid, p_user_id uuid)\n RETURNS boolean\n LANGUAGE plpgsql\nAS $function$\nDECLARE\n    v_exists BOOLEAN;\nBEGIN\n    -- Check session exists and belongs to user\n    SELECT EXISTS(\n        SELECT 1 FROM auth.sessions\n        WHERE id = p_session_id AND user_id = p_user_id AND is_revoked = FALSE\n    ) INTO v_exists;\n\n    IF NOT v_exists THEN\n        RETURN FALSE;\n    END IF;\n\n    -- Revoke the session\n    UPDATE auth.sessions\n    SET is_revoked = TRUE,\n        revoked_at = NOW(),\n        revoked_reason = 'user_revoked',\n        updated_at = NOW()\n    WHERE id = p_session_id AND user_id = p_user_id;\n\n    -- Clean up all expired sessions for this user\n    DELETE FROM auth.sessions\n    WHERE user_id = p_user_id\n      AND (COALESCE(refresh_expires_at, expires_at) < NOW() OR is_revoked = TRUE)\n      AND id != p_session_id;\n\n    RETURN TRUE;\nEND;\n$function$;\n\nCREATE OR REPLACE FUNCTION app.revoke_session_and_cleanup(p_session_id uuid, p_user_id uuid, p_reason text DEFAULT 'user_revoked'::text)\n RETURNS boolean\n LANGUAGE plpgsql\nAS $function$\nDECLARE\n    v_exists BOOLEAN;\nBEGIN\n    -- Check session exists and belongs to user\n    SELECT EXISTS(\n        SELECT 1 FROM auth.sessions\n        WHERE id = p_session_id AND user_id = p_user_id AND is_revoked = FALSE\n    ) INTO v_exists;\n\n    IF NOT v_exists THEN\n        RETURN FALSE;\n    END IF;\n\n    -- Revoke the session with the provided reason\n    UPDATE auth.sessions\n    SET is_revoked = TRUE,\n        revoked_at = NOW(),\n        revoked_reason = p_reason,\n        updated_at = NOW()\n    WHERE id = p_session_id AND user_id = p_user_id;\n\n    -- Clean up all expired and revoked sessions for this user (excluding current)\n    DELETE FROM auth.sessions\n    WHERE user_id = p_user_id\n      AND (COALESCE(refresh_expires_at, expires_at) < NOW() OR is_revoked = TRUE)\n      AND id != p_session_id;\n\n    RETURN TRUE;\nEND;\n$function$;\n",
  "079_account_storage_quota.sql": "-- Per-account storage entitlement; no existing file is removed. The trigger allows edits that do not grow usage.\nALTER TABLE auth.users ALTER COLUMN storage_quota_bytes SET DEFAULT 104857600;\n\nALTER TABLE app.user_dashboard_stats ALTER COLUMN storage_quota_bytes SET DEFAULT 104857600;\n\nALTER TABLE app.subscription_plans ALTER COLUMN storage_quota_bytes SET DEFAULT 104857600;\n\nUPDATE app.subscription_plans SET storage_quota_bytes=104857600, updated_at=now() WHERE id='free' AND storage_quota_bytes<>104857600;\n\nCREATE OR REPLACE FUNCTION app.account_storage_quota_bytes(p_uid text) RETURNS bigint LANGUAGE sql STABLE SET search_path=pg_catalog,app AS $\nSELECT greatest(104857600::bigint, coalesce(max(p.storage_quota_bytes),0))\nFROM app.workspace_subscriptions s JOIN app.subscription_plans p ON p.id=s.plan_id JOIN app.workspaces w ON w.id=s.workspace_id\nWHERE s.owner_uid=p_uid AND w.owner_uid=p_uid AND w.deleted_at IS NULL AND p.id<>'free'\nAND ((s.status='active' AND (s.current_period_end IS NULL OR s.current_period_end>now())) OR (s.status='past_due' AND s.grace_period_ends_at>now()) OR (s.status='cancelled' AND s.current_period_end>now()))\n$;\n\nCREATE OR REPLACE FUNCTION app.account_storage_used_bytes(p_uid text) RETURNS bigint LANGUAGE sql VOLATILE SET search_path=pg_catalog,app AS $\nSELECT coalesce(sum(bytes),0)::bigint FROM (\nSELECT greatest(coalesce(file_size,0),0)::bigint AS bytes FROM app.support_files WHERE user_key_id=p_uid AND deleted_at IS NULL\nUNION ALL SELECT greatest(octet_length(coalesce(content,'')),octet_length(coalesce(content_json::text,'{}')))::bigint FROM app.project_documents WHERE owner_uid=p_uid AND deleted_at IS NULL\nUNION ALL SELECT octet_length(coalesce(slide_data::text,'[]'))::bigint FROM app.project_slides WHERE owner_uid=p_uid AND deleted_at IS NULL\nUNION ALL SELECT greatest(octet_length(coalesce(content,'')),octet_length(coalesce(content_json::text,'{}')))::bigint FROM app.project_notes WHERE owner_uid=p_uid AND deleted_at IS NULL\n) items\n$;\n\nCREATE OR REPLACE FUNCTION app.enforce_account_storage_quota() RETURNS trigger LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog,app AS $\nDECLARE uid text; old_uid text; new_bytes bigint:=0; old_bytes bigint:=0; delta bigint; quota bigint;\nBEGIN\nIF TG_TABLE_NAME='support_files' THEN\n uid:=NEW.user_key_id;\n IF NEW.deleted_at IS NULL THEN new_bytes:=greatest(coalesce(NEW.file_size,0),0); END IF;\n IF TG_OP='UPDATE' THEN old_uid:=OLD.user_key_id; IF OLD.deleted_at IS NULL THEN old_bytes:=greatest(coalesce(OLD.file_size,0),0); END IF; END IF;\nELSIF TG_TABLE_NAME='project_slides' THEN\n uid:=NEW.owner_uid;\n IF NEW.deleted_at IS NULL THEN new_bytes:=octet_length(coalesce(NEW.slide_data::text,'[]')); END IF;\n IF TG_OP='UPDATE' THEN old_uid:=OLD.owner_uid; IF OLD.deleted_at IS NULL THEN old_bytes:=octet_length(coalesce(OLD.slide_data::text,'[]')); END IF; END IF;\nELSE\n uid:=NEW.owner_uid;\n IF NEW.deleted_at IS NULL THEN new_bytes:=greatest(octet_length(coalesce(NEW.content,'')),octet_length(coalesce(NEW.content_json::text,'{}'))); END IF;\n IF TG_OP='UPDATE' THEN old_uid:=OLD.owner_uid; IF OLD.deleted_at IS NULL THEN old_bytes:=greatest(octet_length(coalesce(OLD.content,'')),octet_length(coalesce(OLD.content_json::text,'{}'))); END IF; END IF;\nEND IF;\ndelta:=new_bytes-CASE WHEN old_uid IS NOT DISTINCT FROM uid THEN old_bytes ELSE 0 END;\nIF delta<=0 THEN RETURN NEW; END IF;\nIF uid IS NULL OR btrim(uid)='' THEN RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='storage_owner_required'; END IF;\nPERFORM pg_advisory_xact_lock(hashtextextended('cognizapp-storage:'||uid,0));\nquota:=app.account_storage_quota_bytes(uid);\nIF app.account_storage_used_bytes(uid)+delta>quota THEN\n RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='account_storage_quota_exceeded';\nEND IF;\nRETURN NEW;\nEND\n$;\n\nCREATE OR REPLACE TRIGGER trg_account_storage_quota BEFORE INSERT OR UPDATE ON app.support_files FOR EACH ROW EXECUTE FUNCTION app.enforce_account_storage_quota();\n\nCREATE OR REPLACE TRIGGER trg_account_storage_quota BEFORE INSERT OR UPDATE ON app.project_documents FOR EACH ROW EXECUTE FUNCTION app.enforce_account_storage_quota();\n\nCREATE OR REPLACE TRIGGER trg_account_storage_quota BEFORE INSERT OR UPDATE ON app.project_slides FOR EACH ROW EXECUTE FUNCTION app.enforce_account_storage_quota();\n\nCREATE OR REPLACE TRIGGER trg_account_storage_quota BEFORE INSERT OR UPDATE ON app.project_notes FOR EACH ROW EXECUTE FUNCTION app.enforce_account_storage_quota();\n\nUPDATE auth.users u SET storage_quota_bytes=104857600 WHERE u.storage_tier='free' AND u.subscription_status='free' AND app.account_storage_quota_bytes(u.id::text)=104857600 AND u.storage_quota_bytes<>104857600;\n\nUPDATE app.user_dashboard_stats d SET storage_quota_bytes=104857600 WHERE d.storage_tier='free' AND EXISTS (SELECT 1 FROM auth.users u WHERE u.id::text=d.user_id::text AND u.storage_tier='free' AND u.subscription_status='free' AND app.account_storage_quota_bytes(u.id::text)=104857600) AND d.storage_quota_bytes<>104857600;\n\nUPDATE app.workspaces SET limits=jsonb_set(coalesce(limits,'{}'::jsonb),'{maxStorage}','104857600'::jsonb,true) WHERE plan='free' AND limits->>'maxStorage' IS DISTINCT FROM '104857600';\n\nUPDATE app.workspace_settings s SET limits=jsonb_set(coalesce(s.limits,'{}'::jsonb),'{maxStorage}','104857600'::jsonb,true) WHERE EXISTS (SELECT 1 FROM app.workspaces w WHERE w.id::text=s.workspace_id AND w.plan='free') AND s.limits->>'maxStorage' IS DISTINCT FROM '104857600';\n\nUPDATE app.user_settings s SET storage=jsonb_set(coalesce(s.storage,'{}'::jsonb),'{quota_bytes}','104857600'::jsonb,true) WHERE EXISTS (SELECT 1 FROM auth.users u WHERE u.id::text=s.user_id AND u.storage_tier='free' AND u.subscription_status='free' AND app.account_storage_quota_bytes(u.id::text)=104857600) AND s.storage->>'quota_bytes' IS DISTINCT FROM '104857600';\n",
  "074_voice_notes.sql": `
ALTER TABLE support_files
    ADD COLUMN IF NOT EXISTS is_voice_note BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE support_files
    ADD COLUMN IF NOT EXISTS duration_seconds INTEGER;

CREATE INDEX IF NOT EXISTS idx_support_files_voice_notes
    ON support_files (request_id) WHERE is_voice_note = TRUE;
`,
  "076_provider_pin_auth.sql": `
DO $$ BEGIN
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS username TEXT;
EXCEPTION WHEN duplicate_column THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS pin_hash TEXT;
EXCEPTION WHEN duplicate_column THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS pin_failed_logins INTEGER NOT NULL DEFAULT 0;
EXCEPTION WHEN duplicate_column THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS pin_locked_until TIMESTAMPTZ;
EXCEPTION WHEN duplicate_column THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS pin_set_at TIMESTAMPTZ;
EXCEPTION WHEN duplicate_column THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS last_pin_failed_at TIMESTAMPTZ;
EXCEPTION WHEN duplicate_column THEN NULL; END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_lower_unique
  ON auth.users (lower(username))
  WHERE username IS NOT NULL AND deleted_at IS NULL;

DO $$ BEGIN
  ALTER TABLE auth.users ADD CONSTRAINT chk_users_pin_counters
    CHECK (pin_failed_logins >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE auth.users ADD CONSTRAINT chk_users_username_shape
    CHECK (
      username IS NULL
      OR (length(username) BETWEEN 3 AND 64
          AND username ~ '^[A-Za-z0-9._-]+$')
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE auth.sessions ADD COLUMN IF NOT EXISTS device_id TEXT;
EXCEPTION WHEN duplicate_column THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS idx_sessions_user_device
  ON auth.sessions (user_id, device_id)
  WHERE device_id IS NOT NULL AND is_revoked = FALSE;

CREATE INDEX IF NOT EXISTS idx_activity_log_device_id
  ON auth.activity_log ((metadata->>'device_id'))
  WHERE metadata ? 'device_id';

CREATE TABLE IF NOT EXISTS auth.pin_login_attempts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    username_attempted TEXT NOT NULL,
    ip_address TEXT NOT NULL DEFAULT '',
    user_agent TEXT NOT NULL DEFAULT '',
    device_id TEXT,
    success BOOLEAN NOT NULL DEFAULT FALSE,
    failure_reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pin_attempts_ip_created
  ON auth.pin_login_attempts (ip_address, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_pin_attempts_user_created
  ON auth.pin_login_attempts (user_id, created_at DESC)
  WHERE success = FALSE;

CREATE INDEX IF NOT EXISTS idx_pin_attempts_device_created
  ON auth.pin_login_attempts (device_id, created_at DESC)
  WHERE device_id IS NOT NULL;
`,
  "083_fix_dashboard_stats_workspace_activity.sql": `
-- 083_fix_dashboard_stats_workspace_activity.sql
-- Migration 021 incorrectly read owner_uid from workspace-scoped rows such as
-- workspace_activity. Those rows only carry workspace_id, so every workspace
-- activity insert failed with: record "new" has no field "owner_uid".
-- Resolve the owner through the parent workspace and compare user ids as text
-- to avoid TEXT/UUID operator mismatches for legacy TEXT owner columns.

CREATE OR REPLACE FUNCTION fn_refresh_dashboard_stats()
RETURNS TRIGGER AS $$
DECLARE
    v_user_id UUID;
BEGIN
    IF TG_TABLE_NAME = 'workspaces' THEN
        SELECT u.id INTO v_user_id
        FROM auth.users u
        WHERE u.id::text = COALESCE(NEW.owner_uid, OLD.owner_uid)::text
        LIMIT 1;
    ELSIF TG_TABLE_NAME = 'workspace_members' THEN
        SELECT u.id INTO v_user_id
        FROM auth.users u
        WHERE u.id::text = COALESCE(NEW.user_uid, OLD.user_uid)::text
        LIMIT 1;
    ELSIF TG_TABLE_NAME IN ('workspace_projects', 'workspace_collections', 'workspace_analysis', 'workspace_activity') THEN
        SELECT u.id INTO v_user_id
        FROM workspaces w
        JOIN auth.users u ON u.id::text = w.owner_uid::text
        WHERE w.id = COALESCE(NEW.workspace_id, OLD.workspace_id)
        LIMIT 1;
    ELSIF TG_TABLE_NAME IN ('project_documents', 'project_slides', 'project_notes', 'project_tasks', 'project_diagrams', 'project_task_lists') THEN
        SELECT u.id INTO v_user_id
        FROM workspace_projects wp
        JOIN workspaces w ON w.id = wp.workspace_id
        JOIN auth.users u ON u.id::text = w.owner_uid::text
        WHERE wp.id = COALESCE(NEW.project_id, OLD.project_id)
        LIMIT 1;
    ELSIF TG_TABLE_NAME = 'notifications' THEN
        v_user_id := COALESCE(NEW.user_id, OLD.user_id);
    ELSIF TG_TABLE_NAME = 'sessions' THEN
        v_user_id := COALESCE(NEW.user_id, OLD.user_id);
    END IF;

    IF v_user_id IS NOT NULL THEN
        PERFORM compute_dashboard_stats(v_user_id);
    END IF;

    RETURN NULL;
END;
$$ LANGUAGE plpgsql;
`,
};

export async function runMigrations() {
  const migrationsDir = join(__dirname, "..", "sql", "migrations");
  let migrationFiles: string[] = [];

  try {
    migrationFiles = (await readdir(migrationsDir))
      .filter((file) => /^\d+_.+\.sql$/.test(file))
      .sort((a, b) => a.localeCompare(b));
  } catch {
    // Directory not available (e.g. Vercel serverless bundle) — fall back to inline
    migrationFiles = Object.keys(INLINE_MIGRATIONS).sort();
  }

  // Merge: ensure inline migrations are included even if filesystem had files
  const allMigrations = Array.from(
    new Set([...migrationFiles, ...Object.keys(INLINE_MIGRATIONS)],
    )).sort((a, b) => a.localeCompare(b));

  let db: Sql | null = createMigrationDb();

  try {
    for (const file of allMigrations) {
      // Prefer filesystem SQL, fall back to inline
      let sql: string;
      try {
        sql = await readFile(join(migrationsDir, file), "utf8");
      } catch {
        sql = INLINE_MIGRATIONS[file] ?? "";
      }
      if (!sql) continue;

      for (let attempt = 1; attempt <= MAX_MIGRATION_ATTEMPTS; attempt += 1) {
        try {
          console.log(`  Executing migration ${file}...`);
          for (const statement of statementsForMigration(sql)) {
            await db.unsafe(statement);
          }
          console.log(`  Successfully executed migration ${file}`);
          break;
        } catch (e: any) {
          if (e.code === "23505" || e.message?.includes("already exists")) {
            console.log(`  Migration ${file} already applied, skipping`);
            break;
          }

          if (
            (isConnectionClosedError(e) || isConcurrentMigrationConflict(e)) &&
            attempt < MAX_MIGRATION_ATTEMPTS
          ) {
            console.warn(
              `  Migration ${file} hit a transient database conflict; reconnecting and retrying (${attempt}/${MAX_MIGRATION_ATTEMPTS})`,
            );
            await db.end().catch(() => undefined);
            db = createMigrationDb();
            continue;
          }

          throw e;
        }
      }
    }
  } finally {
    await db.end().catch(() => undefined);
  }
}
