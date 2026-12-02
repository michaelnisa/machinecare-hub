-- ============================================================
-- Add Position / Job Title support for Team Members & Invites,
-- harden handle_new_user() against duplicate profiles / enum errors,
-- and add SECURITY DEFINER RPCs for GM role/position updates & linking.
-- ============================================================

-- 1. Add position column to profiles and org_invites safely
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS position TEXT;

ALTER TABLE public.org_invites
  ADD COLUMN IF NOT EXISTS position TEXT;

-- 2. Harden handle_new_user() so invite signups never abort with
--    "Database error saving new user" due to duplicate profile PKs or un-migrated app_role enums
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

  -- Resolve industry_profile safely
  _industry_profile := CASE COALESCE(NEW.raw_user_meta_data->>'industry_profile', '')
    WHEN 'fleet_logistics' THEN 'fleet_logistics'::public.industry_profile
    WHEN 'garage'          THEN 'garage'::public.industry_profile
    WHEN 'mixed'           THEN 'mixed'::public.industry_profile
    ELSE                        'manufacturing'::public.industry_profile
  END;

  -- Invite path: join existing organisation
  IF invite_token IS NOT NULL THEN
    SELECT * INTO invite_row FROM public.org_invites
      WHERE token      = invite_token
        AND status     = 'pending'
        AND expires_at > now()
        AND lower(email) = lower(NEW.email)
      LIMIT 1;

    IF invite_row.id IS NOT NULL THEN
      member_position := COALESCE(member_position, NULLIF(trim(invite_row.position), ''));

      INSERT INTO public.profiles (id, organisation_id, full_name, department, position)
        VALUES (
          NEW.id,
          invite_row.organisation_id,
          full_name,
          invite_row.department,
          member_position
        )
        ON CONFLICT (id) DO UPDATE SET
          organisation_id = EXCLUDED.organisation_id,
          full_name       = COALESCE(NULLIF(EXCLUDED.full_name, ''), public.profiles.full_name),
          department      = COALESCE(EXCLUDED.department, public.profiles.department),
          position        = COALESCE(EXCLUDED.position, public.profiles.position);

      BEGIN
        assigned_role := invite_row.role;
        INSERT INTO public.user_roles (user_id, organisation_id, role)
          VALUES (NEW.id, invite_row.organisation_id, assigned_role)
          ON CONFLICT (user_id, organisation_id) DO UPDATE SET role = EXCLUDED.role;
      EXCEPTION WHEN OTHERS THEN
        INSERT INTO public.user_roles (user_id, organisation_id, role)
          VALUES (NEW.id, invite_row.organisation_id, 'technician'::app_role)
          ON CONFLICT (user_id, organisation_id) DO NOTHING;
      END;

      UPDATE public.org_invites
        SET status           = 'accepted',
            accepted_at      = now(),
            accepted_by      = NEW.id,
            accepted_by_name = full_name,
            position         = COALESCE(member_position, position)
        WHERE id = invite_row.id;

      RETURN NEW;
    END IF;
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

  INSERT INTO public.profiles (id, organisation_id, full_name, position)
    VALUES (NEW.id, new_org_id, full_name, member_position)
    ON CONFLICT (id) DO UPDATE SET
      organisation_id = EXCLUDED.organisation_id,
      full_name       = COALESCE(NULLIF(EXCLUDED.full_name, ''), public.profiles.full_name),
      position        = COALESCE(EXCLUDED.position, public.profiles.position);

  INSERT INTO public.user_roles (user_id, organisation_id, role)
    VALUES (NEW.id, new_org_id, 'owner'::app_role)
    ON CONFLICT (user_id, organisation_id) DO NOTHING;

  RETURN NEW;
END;
$$;

-- 3. RPC for Managers / Owners to update member role, department & position in one atomic call
CREATE OR REPLACE FUNCTION public.update_team_member_access(
  _user_id    UUID,
  _org_id     UUID,
  _role       TEXT,
  _department TEXT DEFAULT NULL,
  _position   TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _safe_role     app_role;
  _clean_pos     TEXT := NULLIF(trim(COALESCE(_position, '')), '');
  _clean_dept    TEXT := NULLIF(trim(COALESCE(_department, '')), '');
  _target_email  TEXT;
  _org_name      TEXT;
BEGIN
  IF NOT public.can_manage(_org_id) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only owners or managers can update team access.');
  END IF;

  SELECT name INTO _org_name FROM public.organisations WHERE id = _org_id LIMIT 1;

  -- Update profile department & position
  UPDATE public.profiles
    SET department = COALESCE(_clean_dept, department),
        position   = CASE WHEN _position IS NULL THEN position ELSE _clean_pos END
    WHERE id = _user_id AND organisation_id = _org_id;

  -- Assign role safely (handles older app_role enums missing hr/accountant)
  BEGIN
    _safe_role := _role::app_role;
  EXCEPTION WHEN OTHERS THEN
    _safe_role := 'technician'::app_role;
  END;

  INSERT INTO public.user_roles (user_id, organisation_id, role)
    VALUES (_user_id, _org_id, _safe_role)
    ON CONFLICT (user_id, organisation_id) DO UPDATE SET role = EXCLUDED.role;

  -- Sync org_invites metadata
  UPDATE public.org_invites
    SET role       = _safe_role,
        department = COALESCE(_clean_dept, department),
        position   = CASE WHEN _position IS NULL THEN position ELSE _clean_pos END
    WHERE organisation_id = _org_id
      AND accepted_by = _user_id;

  -- Sync auth.users metadata when running with table privileges
  BEGIN
    SELECT email INTO _target_email FROM auth.users WHERE id = _user_id LIMIT 1;
    UPDATE auth.users
      SET raw_user_meta_data = COALESCE(raw_user_meta_data, '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object(
        'organisation_id',   _org_id::text,
        'organisation_name', _org_name,
        'role',              _role,
        'department',        _clean_dept,
        'position',          _clean_pos
      ))
      WHERE id = _user_id;

    IF _target_email IS NOT NULL THEN
      UPDATE public.org_invites
        SET role       = _safe_role,
            department = COALESCE(_clean_dept, department),
            position   = CASE WHEN _position IS NULL THEN position ELSE _clean_pos END
        WHERE organisation_id = _org_id
          AND lower(email) = lower(_target_email);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    -- Ignore auth schema update failure if restricted
    NULL;
  END;

  RETURN jsonb_build_object(
    'success',    true,
    'user_id',    _user_id,
    'role',       _role,
    'department', _clean_dept,
    'position',   _clean_pos
  );
END;
$$;

-- 4. RPC for Managers / Owners to link an already-registered Auth user by email into this organisation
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

  INSERT INTO public.profiles (id, organisation_id, full_name, department, position)
    VALUES (
      _target_id,
      _org_id,
      COALESCE(_clean_name, split_part(_clean_email, '@', 1)),
      COALESCE(_clean_dept, 'Operations'),
      _clean_pos
    )
    ON CONFLICT (id) DO UPDATE SET
      organisation_id = _org_id,
      full_name       = COALESCE(_clean_name, public.profiles.full_name),
      department      = COALESCE(_clean_dept, public.profiles.department),
      position        = COALESCE(_clean_pos, public.profiles.position);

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
      SET raw_user_meta_data = COALESCE(raw_user_meta_data, '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object(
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
