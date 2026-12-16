CREATE OR REPLACE FUNCTION app.cleanup_old_sessions()
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_expired INTEGER;
    v_revoked INTEGER;
BEGIN
    -- Delete sessions whose refresh window ended more than 1 hour ago
    DELETE FROM auth.sessions
    WHERE COALESCE(refresh_expires_at, expires_at) < NOW() - INTERVAL '1 hour';
    GET DIAGNOSTICS v_expired = ROW_COUNT;

    -- Also delete revoked sessions older than 1 hour
    DELETE FROM auth.sessions
    WHERE is_revoked = TRUE
      AND (revoked_at IS NULL OR revoked_at < NOW() - INTERVAL '1 hour');
    GET DIAGNOSTICS v_revoked = ROW_COUNT;

    RETURN v_expired + v_revoked;
END;
$function$;

CREATE OR REPLACE FUNCTION app.fn_cleanup_user_sessions_on_revoke()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
    -- Only run when a session is being revoked
    IF NEW.is_revoked = TRUE AND (OLD.is_revoked = FALSE OR OLD.is_revoked IS NULL) THEN
        -- Clean up all expired sessions for this user
        DELETE FROM auth.sessions
        WHERE user_id = NEW.user_id
          AND (
            COALESCE(refresh_expires_at, expires_at) < NOW()
            OR (is_revoked = TRUE AND revoked_at < NOW() - INTERVAL '1 hour')
          )
          AND id != NEW.id;
    END IF;
    RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION app.get_active_sessions(p_user_id uuid)
 RETURNS TABLE(id uuid, device_name text, device_type text, browser text, os text, ip_address text, country text, city text, created_at timestamp with time zone, last_active timestamp with time zone, expires_at timestamp with time zone, is_current boolean)
 LANGUAGE plpgsql
AS $function$
BEGIN
    -- First clean up expired sessions for this user
    DELETE FROM auth.sessions AS stale
    WHERE stale.user_id = p_user_id AND COALESCE(stale.refresh_expires_at, stale.expires_at) < NOW();

    -- Return active sessions
    RETURN QUERY
    SELECT 
        s.id, s.device_name, s.device_type, s.browser, s.os,
        s.ip_address, s.country, s.city,
        s.created_at, s.last_active, s.expires_at,
        FALSE AS is_current
    FROM auth.sessions s
    WHERE s.user_id = p_user_id
      AND s.is_revoked = FALSE
      AND COALESCE(s.refresh_expires_at, s.expires_at) > NOW()
    ORDER BY s.last_active DESC;
END;
$function$;

CREATE OR REPLACE FUNCTION app.revoke_all_sessions(p_user_id uuid, p_keep_current uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_count INTEGER;
BEGIN
    UPDATE auth.sessions
    SET is_revoked = TRUE,
        revoked_at = NOW(),
        revoked_reason = 'logout_all',
        updated_at = NOW()
    WHERE user_id = p_user_id
      AND is_revoked = FALSE
      AND (p_keep_current IS NULL OR id != p_keep_current);

    GET DIAGNOSTICS v_count = ROW_COUNT;

    -- Also delete all expired sessions for this user
    DELETE FROM auth.sessions
    WHERE user_id = p_user_id AND COALESCE(refresh_expires_at, expires_at) < NOW();

    RETURN v_count;
END;
$function$;

CREATE OR REPLACE FUNCTION app.revoke_all_sessions(p_user_id uuid, p_keep_current uuid DEFAULT NULL::uuid, p_reason text DEFAULT 'logout_all'::text)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_count INTEGER;
BEGIN
    UPDATE auth.sessions
    SET is_revoked = TRUE,
        revoked_at = NOW(),
        revoked_reason = p_reason,
        updated_at = NOW()
    WHERE user_id = p_user_id
      AND is_revoked = FALSE
      AND (p_keep_current IS NULL OR id != p_keep_current);

    GET DIAGNOSTICS v_count = ROW_COUNT;

    -- Also delete all expired sessions for this user
    DELETE FROM auth.sessions
    WHERE user_id = p_user_id AND COALESCE(refresh_expires_at, expires_at) < NOW();

    RETURN v_count;
END;
$function$;

CREATE OR REPLACE FUNCTION app.revoke_session_and_cleanup(p_session_id uuid, p_user_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_exists BOOLEAN;
BEGIN
    -- Check session exists and belongs to user
    SELECT EXISTS(
        SELECT 1 FROM auth.sessions
        WHERE id = p_session_id AND user_id = p_user_id AND is_revoked = FALSE
    ) INTO v_exists;

    IF NOT v_exists THEN
        RETURN FALSE;
    END IF;

    -- Revoke the session
    UPDATE auth.sessions
    SET is_revoked = TRUE,
        revoked_at = NOW(),
        revoked_reason = 'user_revoked',
        updated_at = NOW()
    WHERE id = p_session_id AND user_id = p_user_id;

    -- Clean up all expired sessions for this user
    DELETE FROM auth.sessions
    WHERE user_id = p_user_id
      AND (COALESCE(refresh_expires_at, expires_at) < NOW() OR is_revoked = TRUE)
      AND id != p_session_id;

    RETURN TRUE;
END;
$function$;

CREATE OR REPLACE FUNCTION app.revoke_session_and_cleanup(p_session_id uuid, p_user_id uuid, p_reason text DEFAULT 'user_revoked'::text)
 RETURNS boolean
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_exists BOOLEAN;
BEGIN
    -- Check session exists and belongs to user
    SELECT EXISTS(
        SELECT 1 FROM auth.sessions
        WHERE id = p_session_id AND user_id = p_user_id AND is_revoked = FALSE
    ) INTO v_exists;

    IF NOT v_exists THEN
        RETURN FALSE;
    END IF;

    -- Revoke the session with the provided reason
    UPDATE auth.sessions
    SET is_revoked = TRUE,
        revoked_at = NOW(),
        revoked_reason = p_reason,
        updated_at = NOW()
    WHERE id = p_session_id AND user_id = p_user_id;

    -- Clean up all expired and revoked sessions for this user (excluding current)
    DELETE FROM auth.sessions
    WHERE user_id = p_user_id
      AND (COALESCE(refresh_expires_at, expires_at) < NOW() OR is_revoked = TRUE)
      AND id != p_session_id;

    RETURN TRUE;
END;
$function$;
