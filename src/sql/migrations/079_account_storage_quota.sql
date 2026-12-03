-- Per-account storage entitlement; no existing file is removed. The trigger allows edits that do not grow usage.
ALTER TABLE auth.users ALTER COLUMN storage_quota_bytes SET DEFAULT 104857600;

ALTER TABLE app.user_dashboard_stats ALTER COLUMN storage_quota_bytes SET DEFAULT 104857600;

ALTER TABLE app.subscription_plans ALTER COLUMN storage_quota_bytes SET DEFAULT 104857600;

UPDATE app.subscription_plans SET storage_quota_bytes=104857600, updated_at=now() WHERE id='free' AND storage_quota_bytes<>104857600;

CREATE OR REPLACE FUNCTION app.account_storage_quota_bytes(p_uid text) RETURNS bigint LANGUAGE sql STABLE SET search_path=pg_catalog,app AS $$
SELECT greatest(104857600::bigint, coalesce(max(p.storage_quota_bytes),0))
FROM app.workspace_subscriptions s JOIN app.subscription_plans p ON p.id=s.plan_id JOIN app.workspaces w ON w.id=s.workspace_id
WHERE s.owner_uid=p_uid AND w.owner_uid=p_uid AND w.deleted_at IS NULL AND p.id<>'free'
AND ((s.status='active' AND (s.current_period_end IS NULL OR s.current_period_end>now())) OR (s.status='past_due' AND s.grace_period_ends_at>now()) OR (s.status='cancelled' AND s.current_period_end>now()))
$$;

CREATE OR REPLACE FUNCTION app.account_storage_used_bytes(p_uid text) RETURNS bigint LANGUAGE sql VOLATILE SET search_path=pg_catalog,app AS $$
SELECT coalesce(sum(bytes),0)::bigint FROM (
SELECT greatest(coalesce(file_size,0),0)::bigint AS bytes FROM app.support_files WHERE user_key_id=p_uid AND deleted_at IS NULL
UNION ALL SELECT greatest(octet_length(coalesce(content,'')),octet_length(coalesce(content_json::text,'{}')))::bigint FROM app.project_documents WHERE owner_uid=p_uid AND deleted_at IS NULL
UNION ALL SELECT octet_length(coalesce(slide_data::text,'[]'))::bigint FROM app.project_slides WHERE owner_uid=p_uid AND deleted_at IS NULL
UNION ALL SELECT greatest(octet_length(coalesce(content,'')),octet_length(coalesce(content_json::text,'{}')))::bigint FROM app.project_notes WHERE owner_uid=p_uid AND deleted_at IS NULL
) items
$$;

CREATE OR REPLACE FUNCTION app.enforce_account_storage_quota() RETURNS trigger LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog,app AS $$
DECLARE uid text; old_uid text; new_bytes bigint:=0; old_bytes bigint:=0; delta bigint; quota bigint;
BEGIN
IF TG_TABLE_NAME='support_files' THEN
 uid:=NEW.user_key_id;
 IF NEW.deleted_at IS NULL THEN new_bytes:=greatest(coalesce(NEW.file_size,0),0); END IF;
 IF TG_OP='UPDATE' THEN old_uid:=OLD.user_key_id; IF OLD.deleted_at IS NULL THEN old_bytes:=greatest(coalesce(OLD.file_size,0),0); END IF; END IF;
ELSIF TG_TABLE_NAME='project_slides' THEN
 uid:=NEW.owner_uid;
 IF NEW.deleted_at IS NULL THEN new_bytes:=octet_length(coalesce(NEW.slide_data::text,'[]')); END IF;
 IF TG_OP='UPDATE' THEN old_uid:=OLD.owner_uid; IF OLD.deleted_at IS NULL THEN old_bytes:=octet_length(coalesce(OLD.slide_data::text,'[]')); END IF; END IF;
ELSE
 uid:=NEW.owner_uid;
 IF NEW.deleted_at IS NULL THEN new_bytes:=greatest(octet_length(coalesce(NEW.content,'')),octet_length(coalesce(NEW.content_json::text,'{}'))); END IF;
 IF TG_OP='UPDATE' THEN old_uid:=OLD.owner_uid; IF OLD.deleted_at IS NULL THEN old_bytes:=greatest(octet_length(coalesce(OLD.content,'')),octet_length(coalesce(OLD.content_json::text,'{}'))); END IF; END IF;
END IF;
delta:=new_bytes-CASE WHEN old_uid IS NOT DISTINCT FROM uid THEN old_bytes ELSE 0 END;
IF delta<=0 THEN RETURN NEW; END IF;
IF uid IS NULL OR btrim(uid)='' THEN RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='storage_owner_required'; END IF;
PERFORM pg_advisory_xact_lock(hashtextextended('cognizapp-storage:'||uid,0));
quota:=app.account_storage_quota_bytes(uid);
IF app.account_storage_used_bytes(uid)+delta>quota THEN
 RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='account_storage_quota_exceeded';
END IF;
RETURN NEW;
END
$$;

CREATE OR REPLACE TRIGGER trg_account_storage_quota BEFORE INSERT OR UPDATE ON app.support_files FOR EACH ROW EXECUTE FUNCTION app.enforce_account_storage_quota();

CREATE OR REPLACE TRIGGER trg_account_storage_quota BEFORE INSERT OR UPDATE ON app.project_documents FOR EACH ROW EXECUTE FUNCTION app.enforce_account_storage_quota();

CREATE OR REPLACE TRIGGER trg_account_storage_quota BEFORE INSERT OR UPDATE ON app.project_slides FOR EACH ROW EXECUTE FUNCTION app.enforce_account_storage_quota();

CREATE OR REPLACE TRIGGER trg_account_storage_quota BEFORE INSERT OR UPDATE ON app.project_notes FOR EACH ROW EXECUTE FUNCTION app.enforce_account_storage_quota();

UPDATE auth.users u SET storage_quota_bytes=104857600 WHERE u.storage_tier='free' AND u.subscription_status='free' AND app.account_storage_quota_bytes(u.id::text)=104857600 AND u.storage_quota_bytes<>104857600;

UPDATE app.user_dashboard_stats d SET storage_quota_bytes=104857600 WHERE d.storage_tier='free' AND EXISTS (SELECT 1 FROM auth.users u WHERE u.id::text=d.user_id::text AND u.storage_tier='free' AND u.subscription_status='free' AND app.account_storage_quota_bytes(u.id::text)=104857600) AND d.storage_quota_bytes<>104857600;

UPDATE app.workspaces SET limits=jsonb_set(coalesce(limits,'{}'::jsonb),'{maxStorage}','104857600'::jsonb,true) WHERE plan='free' AND limits->>'maxStorage' IS DISTINCT FROM '104857600';

UPDATE app.workspace_settings s SET limits=jsonb_set(coalesce(s.limits,'{}'::jsonb),'{maxStorage}','104857600'::jsonb,true) WHERE EXISTS (SELECT 1 FROM app.workspaces w WHERE w.id::text=s.workspace_id AND w.plan='free') AND s.limits->>'maxStorage' IS DISTINCT FROM '104857600';

UPDATE app.user_settings s SET storage=jsonb_set(coalesce(s.storage,'{}'::jsonb),'{quota_bytes}','104857600'::jsonb,true) WHERE EXISTS (SELECT 1 FROM auth.users u WHERE u.id::text=s.user_id AND u.storage_tier='free' AND u.subscription_status='free' AND app.account_storage_quota_bytes(u.id::text)=104857600) AND s.storage->>'quota_bytes' IS DISTINCT FROM '104857600';
