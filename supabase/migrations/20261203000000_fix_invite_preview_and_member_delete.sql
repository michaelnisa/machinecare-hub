-- ============================================================
-- 1. Upgrade get_invite_preview(_token) to also return department,
--    position, and organisation_id so invite links never display
--    DB fallback 'technician' for HR / Finance / Stores / Procurement / Safety.
-- 2. Add SECURITY DEFINER RPCs for GM/Owner to cleanly delete any
--    invited member (org_invites + user_roles + profiles + auth.users)
--    so emails can be freshly re-invited via Direct Password.
-- ============================================================

DROP FUNCTION IF EXISTS public.get_invite_preview(text);

CREATE OR REPLACE FUNCTION public.get_invite_preview(_token text)
RETURNS TABLE (
  organisation_name text,
  organisation_id uuid,
  email text,
  role text,
  department text,
  "position" text,
  expired boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    o.name,
    i.organisation_id,
    i.email,
    i.role::text,
    i.department,
    to_jsonb(i)->>'position' AS "position",
    (i.expires_at < now() OR i.status <> 'pending') AS expired
  FROM public.org_invites i
  JOIN public.organisations o ON o.id = i.organisation_id
  WHERE i.token = _token
  LIMIT 1;
$$;

REVOKE EXECUTE ON FUNCTION public.get_invite_preview(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_invite_preview(text) TO anon, authenticated;

-- Remove a single invited team member and their auth account (if not in any other org)
CREATE OR REPLACE FUNCTION public.remove_org_member_and_account(
  _org_id  uuid,
  _user_id uuid DEFAULT NULL,
  _email   text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _caller_id      uuid := auth.uid();
  _target_uid     uuid := _user_id;
  _clean_email    text := lower(trim(COALESCE(_email, '')));
  _was_in_org     boolean := false;
  _other_org_cnt  int  := 0;
  _auth_deleted   boolean := false;
BEGIN
  IF NOT public.can_manage(_org_id) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only organisation owners or managers can delete members.');
  END IF;

  IF _target_uid IS NULL AND _clean_email <> '' THEN
    SELECT id INTO _target_uid FROM auth.users WHERE lower(email) = _clean_email LIMIT 1;
  END IF;

  IF _target_uid IS NOT NULL AND _target_uid = _caller_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'You cannot delete your own active account.');
  END IF;

  -- Prevent deleting an organisation owner
  IF _target_uid IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE organisation_id = _org_id AND user_id = _target_uid AND role = 'owner'
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Cannot delete an organisation owner account.');
  END IF;

  IF _target_uid IS NOT NULL AND _clean_email = '' THEN
    SELECT lower(email) INTO _clean_email FROM auth.users WHERE id = _target_uid LIMIT 1;
  END IF;

  -- Verify the target actually belongs to or was invited by this organisation before touching auth.users
  IF _target_uid IS NOT NULL THEN
    _was_in_org := EXISTS (
      SELECT 1 FROM public.profiles WHERE organisation_id = _org_id AND id = _target_uid
    ) OR EXISTS (
      SELECT 1 FROM public.user_roles WHERE organisation_id = _org_id AND user_id = _target_uid
    ) OR EXISTS (
      SELECT 1 FROM public.org_invites
      WHERE organisation_id = _org_id
        AND (accepted_by = _target_uid OR (_clean_email <> '' AND lower(email) = _clean_email))
    );
  END IF;

  -- 1. Remove org invites
  IF _target_uid IS NOT NULL THEN
    DELETE FROM public.org_invites WHERE organisation_id = _org_id AND accepted_by = _target_uid;
  END IF;
  IF _clean_email <> '' THEN
    DELETE FROM public.org_invites WHERE organisation_id = _org_id AND lower(email) = _clean_email;
  END IF;

  -- 2. Remove user_roles & profile for this org
  IF _target_uid IS NOT NULL THEN
    DELETE FROM public.user_roles WHERE organisation_id = _org_id AND user_id = _target_uid;
    DELETE FROM public.profiles WHERE organisation_id = _org_id AND id = _target_uid;

    -- 3. If user was in/invited to this org and belongs to no other organisation, delete their auth.users row
    SELECT
      (SELECT count(*) FROM public.user_roles WHERE user_id = _target_uid) +
      (SELECT count(*) FROM public.profiles WHERE id = _target_uid)
    INTO _other_org_cnt;

    IF _was_in_org AND _other_org_cnt = 0 THEN
      BEGIN
        DELETE FROM auth.users WHERE id = _target_uid;
        _auth_deleted := true;
      EXCEPTION WHEN OTHERS THEN
        _auth_deleted := false;
      END;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'deleted_user_id', _target_uid,
    'deleted_email', NULLIF(_clean_email, ''),
    'auth_deleted', _auth_deleted
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.remove_org_member_and_account(uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.remove_org_member_and_account(uuid, uuid, text) TO authenticated;

-- Remove all non-owner invited members and invites in this organisation
CREATE OR REPLACE FUNCTION public.remove_all_invited_org_members(_org_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _caller_id      uuid := auth.uid();
  _rec            record;
  _deleted_count  int  := 0;
  _other_org_cnt  int  := 0;
  _invite_count   int  := 0;
BEGIN
  IF NOT public.can_manage(_org_id) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only organisation owners or managers can delete invited members.');
  END IF;

  SELECT count(*) INTO _invite_count FROM public.org_invites WHERE organisation_id = _org_id;

  -- Collect all non-owner user IDs in this org (from profiles, user_roles, and org_invites)
  FOR _rec IN
    SELECT DISTINCT uid
    FROM (
      SELECT id AS uid FROM public.profiles WHERE organisation_id = _org_id
      UNION
      SELECT user_id AS uid FROM public.user_roles WHERE organisation_id = _org_id
      UNION
      SELECT accepted_by AS uid FROM public.org_invites WHERE organisation_id = _org_id AND accepted_by IS NOT NULL
      UNION
      SELECT u.id AS uid
      FROM public.org_invites i
      JOIN auth.users u ON lower(u.email) = lower(i.email)
      WHERE i.organisation_id = _org_id
    ) t
    WHERE uid IS NOT NULL
      AND uid <> _caller_id
      AND NOT EXISTS (
        SELECT 1 FROM public.user_roles ur
        WHERE ur.organisation_id = _org_id AND ur.user_id = t.uid AND ur.role = 'owner'
      )
  LOOP
    DELETE FROM public.user_roles WHERE organisation_id = _org_id AND user_id = _rec.uid;
    DELETE FROM public.profiles WHERE organisation_id = _org_id AND id = _rec.uid;

    SELECT
      (SELECT count(*) FROM public.user_roles WHERE user_id = _rec.uid) +
      (SELECT count(*) FROM public.profiles WHERE id = _rec.uid)
    INTO _other_org_cnt;

    IF _other_org_cnt = 0 THEN
      BEGIN
        DELETE FROM auth.users WHERE id = _rec.uid;
      EXCEPTION WHEN OTHERS THEN
        NULL;
      END;
    END IF;
    _deleted_count := _deleted_count + 1;
  END LOOP;

  DELETE FROM public.org_invites WHERE organisation_id = _org_id;

  RETURN jsonb_build_object(
    'success', true,
    'deleted_members', _deleted_count,
    'deleted_invites', _invite_count
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.remove_all_invited_org_members(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.remove_all_invited_org_members(uuid) TO authenticated;
