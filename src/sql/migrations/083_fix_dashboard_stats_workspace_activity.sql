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
