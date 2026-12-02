-- ============================================================
-- Auto-confirm pre-invited users on signup & provide GM RPC
-- confirm_and_link_invited_member() so direct-password members
-- can log in immediately from any device and appear in GM's Team list.
-- ============================================================

-- 1. Update handle_new_user() to auto-confirm auth.users when joining via a valid pending invite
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

-- 2. RPC for Owners/Managers to atomically confirm & link a directly provisioned member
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

  INSERT INTO public.profiles (id, organisation_id, full_name, department, position)
    VALUES (
      _user_id,
      _org_id,
      COALESCE(_clean_name, split_part(COALESCE(_user_email, 'member'), '@', 1)),
      COALESCE(_clean_dept, 'Operations'),
      _clean_pos
    )
    ON CONFLICT (id) DO UPDATE SET
      organisation_id = _org_id,
      full_name       = COALESCE(_clean_name, public.profiles.full_name),
      department      = COALESCE(_clean_dept, public.profiles.department),
      position        = COALESCE(_clean_pos, public.profiles.position);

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
