-- ============================================================================
-- Permanent fix for "Database error creating new user" and invite acceptance:
--
-- Root causes found in live production schema:
--   1. public.user_roles only had UNIQUE (user_id, organisation_id, role),
--      so every ON CONFLICT (user_id, organisation_id) in handle_new_user(),
--      accept_org_invite(), link_member_by_email(), confirm_and_link_invited_member(),
--      and Edge Functions crashed with SQLSTATE 42P10.
--   2. public.org_invites was missing the accepted_by_name column, causing
--      UPDATE public.org_invites SET accepted_by_name = ... to crash with 42703.
--   3. public.profiles has a legacy role TEXT DEFAULT 'technician' column that
--      was never synced when assigning hr / accountant / manager / engineer / viewer.
-- ============================================================================

-- 1. Add missing accepted_by_name column on public.org_invites
ALTER TABLE public.org_invites
  ADD COLUMN IF NOT EXISTS accepted_by_name TEXT;

-- 2. Deduplicate any multi-role (user_id, organisation_id) rows (keeping highest privilege)
--    and enforce UNIQUE (user_id, organisation_id) so all ON CONFLICT upserts succeed.
DELETE FROM public.user_roles a
USING public.user_roles b
WHERE a.user_id = b.user_id
  AND a.organisation_id = b.organisation_id
  AND a.id <> b.id
  AND (
    CASE a.role::text
      WHEN 'owner'      THEN 1
      WHEN 'manager'    THEN 2
      WHEN 'hr'         THEN 3
      WHEN 'accountant' THEN 4
      WHEN 'engineer'   THEN 5
      WHEN 'technician' THEN 6
      ELSE 7
    END
    >
    CASE b.role::text
      WHEN 'owner'      THEN 1
      WHEN 'manager'    THEN 2
      WHEN 'hr'         THEN 3
      WHEN 'accountant' THEN 4
      WHEN 'engineer'   THEN 5
      WHEN 'technician' THEN 6
      ELSE 7
    END
    OR (
      a.role = b.role AND a.created_at < b.created_at
    )
    OR (
      a.role = b.role AND a.created_at = b.created_at AND a.id::text < b.id::text
    )
  );

ALTER TABLE public.user_roles
  DROP CONSTRAINT IF EXISTS user_roles_user_id_organisation_id_role_key;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.user_roles'::regclass
      AND conname = 'user_roles_user_id_organisation_id_key'
  ) THEN
    ALTER TABLE public.user_roles
      ADD CONSTRAINT user_roles_user_id_organisation_id_key
      UNIQUE (user_id, organisation_id);
  END IF;
END $$;

-- 3. Backfill legacy public.profiles.role from authoritative public.user_roles
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'role'
  ) THEN
    UPDATE public.profiles p
    SET role = ur.role::text
    FROM public.user_roles ur
    WHERE ur.user_id = p.id
      AND ur.organisation_id = p.organisation_id
      AND COALESCE(p.role, '') <> ur.role::text;
  END IF;
END $$;

-- 4. Bulletproof handle_new_user() trigger function
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  invite_token      TEXT;
  invite_row        public.org_invites%ROWTYPE;
  new_org_id        UUID;
  org_name          TEXT;
  full_name         TEXT;
  member_position   TEXT;
  assigned_role     app_role;
  _industry_profile public.industry_profile;
  _plan             TEXT;
  _modules          TEXT[];
BEGIN
  full_name       := COALESCE(NULLIF(trim(NEW.raw_user_meta_data->>'full_name'), ''), split_part(NEW.email, '@', 1));
  invite_token    := NULLIF(trim(NEW.raw_user_meta_data->>'invite_token'), '');
  member_position := NULLIF(trim(NEW.raw_user_meta_data->>'position'), '');

  _industry_profile := CASE COALESCE(NEW.raw_user_meta_data->>'industry_profile', '')
    WHEN 'fleet_logistics' THEN 'fleet_logistics'::public.industry_profile
    WHEN 'garage'          THEN 'garage'::public.industry_profile
    WHEN 'mixed'           THEN 'mixed'::public.industry_profile
    WHEN 'gps_tracking'    THEN 'gps_tracking'::public.industry_profile
    ELSE                        'manufacturing'::public.industry_profile
  END;

  -- Invite path: match explicit token OR latest pending invite for this email
  IF invite_token IS NOT NULL THEN
    SELECT * INTO invite_row FROM public.org_invites
      WHERE token      = invite_token
        AND status     = 'pending'
        AND expires_at > now()
        AND lower(email) = lower(NEW.email)
      LIMIT 1;
  END IF;

  IF invite_row.id IS NULL THEN
    SELECT * INTO invite_row FROM public.org_invites
      WHERE status     = 'pending'
        AND expires_at > now()
        AND lower(email) = lower(NEW.email)
      ORDER BY created_at DESC
      LIMIT 1;
  END IF;

  IF invite_row.id IS NOT NULL THEN
    member_position := COALESCE(member_position, NULLIF(trim(invite_row.position), ''));

    -- Determine safe app_role
    BEGIN
      assigned_role := COALESCE(invite_row.role, 'technician'::app_role);
    EXCEPTION WHEN OTHERS THEN
      assigned_role := 'technician'::app_role;
    END;

    INSERT INTO public.profiles (id, organisation_id, full_name, department, position, role)
      VALUES (
        NEW.id,
        invite_row.organisation_id,
        full_name,
        invite_row.department,
        member_position,
        assigned_role::text
      )
      ON CONFLICT (id) DO UPDATE SET
        organisation_id = EXCLUDED.organisation_id,
        full_name       = COALESCE(NULLIF(EXCLUDED.full_name, ''), public.profiles.full_name),
        department      = COALESCE(EXCLUDED.department, public.profiles.department),
        position        = COALESCE(EXCLUDED.position, public.profiles.position),
        role            = EXCLUDED.role;

    INSERT INTO public.user_roles (user_id, organisation_id, role)
      VALUES (NEW.id, invite_row.organisation_id, assigned_role)
      ON CONFLICT (user_id, organisation_id) DO UPDATE SET role = EXCLUDED.role;

    UPDATE public.org_invites
      SET status           = 'accepted',
          accepted_at      = now(),
          accepted_by      = NEW.id,
          accepted_by_name = full_name,
          position         = COALESCE(member_position, position)
      WHERE id = invite_row.id;

    -- Auto-confirm pre-invited email so direct-password members can sign in immediately on any device
    BEGIN
      UPDATE auth.users
        SET email_confirmed_at = COALESCE(email_confirmed_at, now())
        WHERE id = NEW.id;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;

    RETURN NEW;
  END IF;

  -- Default path: create a new organisation
  org_name := COALESCE(
    NULLIF(trim(NEW.raw_user_meta_data->>'company_name'), ''),
    NULLIF(trim(NEW.raw_user_meta_data->>'organisation_name'), ''),
    'My Company'
  );
  _plan := COALESCE(NULLIF(trim(NEW.raw_user_meta_data->>'plan'), ''), 'standard');

  IF NEW.raw_user_meta_data->'enabled_modules' IS NOT NULL
     AND jsonb_typeof(NEW.raw_user_meta_data->'enabled_modules') = 'array' THEN
    SELECT COALESCE(array_agg(x), ARRAY['maintenance']::text[])
      INTO _modules
      FROM jsonb_array_elements_text(NEW.raw_user_meta_data->'enabled_modules') t(x);
  ELSE
    _modules := ARRAY['maintenance', 'inventory', 'work_orders'];
  END IF;

  INSERT INTO public.organisations (name, industry_profile, plan, enabled_modules)
    VALUES (org_name, _industry_profile, _plan, _modules)
    RETURNING id INTO new_org_id;

  INSERT INTO public.profiles (id, organisation_id, full_name, position, role)
    VALUES (NEW.id, new_org_id, full_name, member_position, 'owner')
    ON CONFLICT (id) DO UPDATE SET
      organisation_id = EXCLUDED.organisation_id,
      full_name       = COALESCE(NULLIF(EXCLUDED.full_name, ''), public.profiles.full_name),
      position        = COALESCE(EXCLUDED.position, public.profiles.position),
      role            = 'owner';

  INSERT INTO public.user_roles (user_id, organisation_id, role)
    VALUES (NEW.id, new_org_id, 'owner'::app_role)
    ON CONFLICT (user_id, organisation_id) DO UPDATE SET role = EXCLUDED.role;

  RETURN NEW;
END;
$$;

-- 5. Keep profiles.role & profiles.position in sync in accept_org_invite, link_member_by_email, and confirm_and_link_invited_member
CREATE OR REPLACE FUNCTION public.accept_org_invite(_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid;
  v_user_email text;
  v_invite public.org_invites%ROWTYPE;
  v_org_name text;
  v_role app_role;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'You must be signed in to accept an invite';
  END IF;

  SELECT lower(email) INTO v_user_email FROM auth.users WHERE id = v_user_id;

  SELECT * INTO v_invite FROM public.org_invites
  WHERE token = _token
    AND status = 'pending'
    AND expires_at > now()
  LIMIT 1;

  IF v_invite.id IS NULL THEN
    RAISE EXCEPTION 'This invite link is invalid or has expired';
  END IF;

  IF lower(v_invite.email) <> v_user_email THEN
    RAISE EXCEPTION 'This invite is for %, but you are signed in as %', v_invite.email, v_user_email;
  END IF;

  SELECT name INTO v_org_name FROM public.organisations WHERE id = v_invite.organisation_id;
  v_role := v_invite.role;

  INSERT INTO public.profiles (id, organisation_id, department, position, full_name, role)
  VALUES (
    v_user_id,
    v_invite.organisation_id,
    v_invite.department,
    v_invite.position,
    split_part(v_user_email, '@', 1),
    v_role::text
  )
  ON CONFLICT (id) DO UPDATE SET
    organisation_id = v_invite.organisation_id,
    department      = COALESCE(v_invite.department, public.profiles.department),
    position        = COALESCE(v_invite.position, public.profiles.position),
    role            = v_role::text;

  INSERT INTO public.user_roles (user_id, organisation_id, role)
  VALUES (v_user_id, v_invite.organisation_id, v_role)
  ON CONFLICT (user_id, organisation_id)
  DO UPDATE SET role = EXCLUDED.role;

  UPDATE public.org_invites
  SET status = 'accepted',
      accepted_at = now(),
      accepted_by = v_user_id,
      accepted_by_name = (SELECT full_name FROM public.profiles WHERE id = v_user_id)
  WHERE id = v_invite.id;

  RETURN jsonb_build_object(
    'success', true,
    'organisation_id', v_invite.organisation_id,
    'organisation_name', COALESCE(v_org_name, 'the organisation'),
    'role', v_role::text,
    'department', v_invite.department,
    'position', v_invite.position
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.link_member_by_email(
  _org_id     UUID,
  _email      TEXT,
  _role       TEXT DEFAULT 'viewer',
  _department TEXT DEFAULT NULL,
  _position   TEXT DEFAULT NULL,
  _full_name  TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _target_id   UUID;
  _clean_email TEXT := lower(trim(COALESCE(_email, '')));
  _clean_pos   TEXT := NULLIF(trim(COALESCE(_position, '')), '');
  _clean_dept  TEXT := NULLIF(trim(COALESCE(_department, '')), '');
  _clean_name  TEXT := NULLIF(trim(COALESCE(_full_name, '')), '');
  _safe_role   app_role;
  _org_name    TEXT;
BEGIN
  IF NOT public.can_manage(_org_id) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only owners or managers can link members.');
  END IF;

  IF _clean_email = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Valid email is required.');
  END IF;

  SELECT id INTO _target_id FROM auth.users WHERE lower(email) = _clean_email LIMIT 1;
  IF _target_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'No existing account found with that email.');
  END IF;

  SELECT name INTO _org_name FROM public.organisations WHERE id = _org_id LIMIT 1;

  BEGIN
    _safe_role := _role::app_role;
  EXCEPTION WHEN OTHERS THEN
    _safe_role := 'technician'::app_role;
  END;

  INSERT INTO public.profiles (id, organisation_id, full_name, department, position, role)
    VALUES (
      _target_id,
      _org_id,
      COALESCE(_clean_name, split_part(_clean_email, '@', 1)),
      COALESCE(_clean_dept, 'Operations'),
      _clean_pos,
      _safe_role::text
    )
    ON CONFLICT (id) DO UPDATE SET
      organisation_id = _org_id,
      full_name       = COALESCE(_clean_name, public.profiles.full_name),
      department      = COALESCE(_clean_dept, public.profiles.department),
      position        = COALESCE(_clean_pos, public.profiles.position),
      role            = _safe_role::text;

  INSERT INTO public.user_roles (user_id, organisation_id, role)
    VALUES (_target_id, _org_id, _safe_role)
    ON CONFLICT (user_id, organisation_id) DO UPDATE SET role = EXCLUDED.role;

  UPDATE public.org_invites
    SET status           = 'accepted',
        accepted_at      = now(),
        accepted_by      = _target_id,
        accepted_by_name = COALESCE(_clean_name, _clean_email),
        role             = _safe_role,
        department       = COALESCE(_clean_dept, department),
        position         = COALESCE(_clean_pos, position)
    WHERE organisation_id = _org_id
      AND lower(email) = _clean_email;

  BEGIN
    UPDATE auth.users
      SET email_confirmed_at = COALESCE(email_confirmed_at, now()),
          raw_user_meta_data = COALESCE(raw_user_meta_data, '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object(
            'organisation_id',   _org_id::text,
            'organisation_name', _org_name,
            'full_name',         _clean_name,
            'role',              _role,
            'department',        _clean_dept,
            'position',          _clean_pos
          ))
      WHERE id = _target_id;
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN jsonb_build_object(
    'success',    true,
    'user_id',    _target_id,
    'email',      _clean_email,
    'role',       _role,
    'department', _clean_dept,
    'position',   _clean_pos
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.confirm_and_link_invited_member(
  _user_id    UUID,
  _org_id     UUID,
  _token      TEXT DEFAULT NULL,
  _role       TEXT DEFAULT 'viewer',
  _department TEXT DEFAULT NULL,
  _position   TEXT DEFAULT NULL,
  _full_name  TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _safe_role   app_role;
  _clean_pos   TEXT := NULLIF(trim(COALESCE(_position, '')), '');
  _clean_dept  TEXT := NULLIF(trim(COALESCE(_department, '')), '');
  _clean_name  TEXT := NULLIF(trim(COALESCE(_full_name, '')), '');
  _org_name    TEXT;
  _user_email  TEXT;
  _confirmed   BOOLEAN := false;
BEGIN
  IF NOT public.can_manage(_org_id) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only owners or managers can confirm invited members.');
  END IF;

  SELECT name INTO _org_name FROM public.organisations WHERE id = _org_id LIMIT 1;
  SELECT email INTO _user_email FROM auth.users WHERE id = _user_id LIMIT 1;

  BEGIN
    _safe_role := _role::app_role;
  EXCEPTION WHEN OTHERS THEN
    _safe_role := 'technician'::app_role;
  END;

  INSERT INTO public.profiles (id, organisation_id, full_name, department, position, role)
    VALUES (
      _user_id,
      _org_id,
      COALESCE(_clean_name, split_part(COALESCE(_user_email, 'member'), '@', 1)),
      COALESCE(_clean_dept, 'Operations'),
      _clean_pos,
      _safe_role::text
    )
    ON CONFLICT (id) DO UPDATE SET
      organisation_id = _org_id,
      full_name       = COALESCE(_clean_name, public.profiles.full_name),
      department      = COALESCE(_clean_dept, public.profiles.department),
      position        = COALESCE(_clean_pos, public.profiles.position),
      role            = _safe_role::text;

  INSERT INTO public.user_roles (user_id, organisation_id, role)
    VALUES (_user_id, _org_id, _safe_role)
    ON CONFLICT (user_id, organisation_id) DO UPDATE SET role = EXCLUDED.role;

  IF _token IS NOT NULL AND trim(_token) <> '' THEN
    UPDATE public.org_invites
      SET status           = 'accepted',
          accepted_at      = now(),
          accepted_by      = _user_id,
          accepted_by_name = COALESCE(_clean_name, _user_email),
          role             = _safe_role,
          department       = COALESCE(_clean_dept, department),
          position         = COALESCE(_clean_pos, position)
      WHERE organisation_id = _org_id
        AND token = trim(_token);
  END IF;

  BEGIN
    UPDATE auth.users
      SET email_confirmed_at = COALESCE(email_confirmed_at, now()),
          raw_user_meta_data = COALESCE(raw_user_meta_data, '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object(
            'organisation_id',   _org_id::text,
            'organisation_name', _org_name,
            'full_name',         _clean_name,
            'role',              _role,
            'department',        _clean_dept,
            'position',          _clean_pos
          ))
      WHERE id = _user_id;
    _confirmed := true;
  EXCEPTION WHEN OTHERS THEN
    _confirmed := false;
  END;

  RETURN jsonb_build_object(
    'success',   true,
    'confirmed', _confirmed,
    'user_id',   _user_id,
    'role',      _role
  );
END;
$$;
