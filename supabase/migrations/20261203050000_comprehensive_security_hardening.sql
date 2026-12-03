-- =============================================================================
-- Comprehensive Security Hardening Migration
-- Fixes:
--   C1: Cross-tenant account hijack guards in team provisioning RPCs
--   C3: Multi-tenant RLS bypass on 14 tables + client-writable get_user_organisation_id()
--   C4: complete_selcom_payment authorization, search_path, and EXECUTE revocations
--   C6: blog_posts RLS lockdown (platform admins only)
--   C7: profiles self-privilege escalation trigger + drop unsafe insert policy
--   H1: organisation_secrets vault table (service_role only) + manager write RPC
--   H5: Fix tautological anon RLS policies + narrow anon chemical/risk-assessment reads + rate limit
--   H6: Storage bucket MIME allowlists, size limits, and tightened anon trip receipt policy
--   M2: Lock handle_new_user() against self-assigned paid plan / enabled_modules
--   L1: Dedicated platform_admins table & is_platform_admin() helper
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Platform Admins Table & Helper (L1)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.platform_admins (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.platform_admins ENABLE ROW LEVEL SECURITY;

-- Service role only; no authenticated or anon client can modify platform_admins
DROP POLICY IF EXISTS "platform_admins service role only" ON public.platform_admins;
CREATE POLICY "platform_admins service role only"
  ON public.platform_admins
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

INSERT INTO public.platform_admins (user_id, email)
SELECT id, lower(email)
FROM auth.users
WHERE lower(email) = 'michaelnisa3@gmail.com'
ON CONFLICT (user_id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.is_platform_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.platform_admins pa
    WHERE pa.user_id = auth.uid()
  );
$$;

REVOKE ALL ON FUNCTION public.is_platform_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_platform_admin() TO authenticated, service_role;

-- Update platform admin policies on organisations & profiles to use is_platform_admin()
DROP POLICY IF EXISTS "org select" ON public.organisations;
CREATE POLICY "org select"
  ON public.organisations
  FOR SELECT
  TO authenticated
  USING (id = public.current_org_id() OR public.is_platform_admin());

DROP POLICY IF EXISTS "Platform admin select profiles" ON public.profiles;
CREATE POLICY "Platform admin select profiles"
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING (organisation_id = public.current_org_id() OR public.is_platform_admin());

DROP POLICY IF EXISTS "platform admin update own org" ON public.profiles;
CREATE POLICY "platform admin update own org"
  ON public.profiles
  FOR UPDATE
  TO authenticated
  USING (id = auth.uid() AND public.is_platform_admin())
  WITH CHECK (id = auth.uid() AND public.is_platform_admin());

-- -----------------------------------------------------------------------------
-- 2. Dedicated Organisation Secrets Table (H1) — service_role read only
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.organisation_secrets (
  organisation_id uuid PRIMARY KEY REFERENCES public.organisations(id) ON DELETE CASCADE,
  trakzee_username text,
  trakzee_password text,
  selcom_vendor_id text,
  selcom_api_key text,
  selcom_api_secret text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.organisation_secrets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "organisation_secrets service role only" ON public.organisation_secrets;
CREATE POLICY "organisation_secrets service role only"
  ON public.organisation_secrets
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- Migrate any non-empty credentials out of public.organisations into organisation_secrets
INSERT INTO public.organisation_secrets (
  organisation_id,
  trakzee_username,
  trakzee_password,
  selcom_vendor_id,
  selcom_api_key,
  selcom_api_secret
)
SELECT
  id,
  NULLIF(trim(COALESCE(trakzee_username, '')), ''),
  NULLIF(trim(COALESCE(trakzee_password, '')), ''),
  NULLIF(trim(COALESCE(selcom_vendor_id, '')), ''),
  NULLIF(trim(COALESCE(selcom_api_key, '')), ''),
  NULLIF(trim(COALESCE(selcom_api_secret, '')), '')
FROM public.organisations
WHERE NULLIF(trim(COALESCE(trakzee_username, '')), '') IS NOT NULL
   OR NULLIF(trim(COALESCE(trakzee_password, '')), '') IS NOT NULL
   OR NULLIF(trim(COALESCE(selcom_api_key, '')), '') IS NOT NULL
   OR NULLIF(trim(COALESCE(selcom_api_secret, '')), '') IS NOT NULL
ON CONFLICT (organisation_id) DO UPDATE SET
  trakzee_username  = COALESCE(EXCLUDED.trakzee_username, public.organisation_secrets.trakzee_username),
  trakzee_password  = COALESCE(EXCLUDED.trakzee_password, public.organisation_secrets.trakzee_password),
  selcom_vendor_id  = COALESCE(EXCLUDED.selcom_vendor_id, public.organisation_secrets.selcom_vendor_id),
  selcom_api_key    = COALESCE(EXCLUDED.selcom_api_key, public.organisation_secrets.selcom_api_key),
  selcom_api_secret = COALESCE(EXCLUDED.selcom_api_secret, public.organisation_secrets.selcom_api_secret),
  updated_at        = now();

-- Clear plaintext secret columns on member-readable public.organisations
UPDATE public.organisations
SET trakzee_password  = NULL,
    selcom_api_key    = NULL,
    selcom_api_secret = NULL
WHERE trakzee_password IS NOT NULL
   OR selcom_api_key IS NOT NULL
   OR selcom_api_secret IS NOT NULL;

CREATE OR REPLACE FUNCTION public.upsert_organisation_secret(
  _org_id uuid,
  _trakzee_username text DEFAULT NULL,
  _trakzee_password text DEFAULT NULL,
  _selcom_vendor_id text DEFAULT NULL,
  _selcom_api_key text DEFAULT NULL,
  _selcom_api_secret text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT (public.can_manage(_org_id) OR public.is_platform_admin()) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only organisation owners or managers can update integration secrets.');
  END IF;

  INSERT INTO public.organisation_secrets (
    organisation_id,
    trakzee_username,
    trakzee_password,
    selcom_vendor_id,
    selcom_api_key,
    selcom_api_secret,
    updated_at
  ) VALUES (
    _org_id,
    NULLIF(trim(COALESCE(_trakzee_username, '')), ''),
    NULLIF(trim(COALESCE(_trakzee_password, '')), ''),
    NULLIF(trim(COALESCE(_selcom_vendor_id, '')), ''),
    NULLIF(trim(COALESCE(_selcom_api_key, '')), ''),
    NULLIF(trim(COALESCE(_selcom_api_secret, '')), ''),
    now()
  )
  ON CONFLICT (organisation_id) DO UPDATE SET
    trakzee_username  = CASE WHEN _trakzee_username IS NULL THEN public.organisation_secrets.trakzee_username ELSE NULLIF(trim(_trakzee_username), '') END,
    trakzee_password  = CASE WHEN _trakzee_password IS NULL OR trim(_trakzee_password) = '' THEN public.organisation_secrets.trakzee_password ELSE trim(_trakzee_password) END,
    selcom_vendor_id  = CASE WHEN _selcom_vendor_id IS NULL THEN public.organisation_secrets.selcom_vendor_id ELSE NULLIF(trim(_selcom_vendor_id), '') END,
    selcom_api_key    = CASE WHEN _selcom_api_key IS NULL OR trim(_selcom_api_key) = '' THEN public.organisation_secrets.selcom_api_key ELSE trim(_selcom_api_key) END,
    selcom_api_secret = CASE WHEN _selcom_api_secret IS NULL OR trim(_selcom_api_secret) = '' THEN public.organisation_secrets.selcom_api_secret ELSE trim(_selcom_api_secret) END,
    updated_at        = now();

  RETURN jsonb_build_object('success', true);
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_organisation_secret(uuid, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.upsert_organisation_secret(uuid, text, text, text, text, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_organisation_secret_status(_org_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.organisation_secrets%ROWTYPE;
BEGIN
  IF NOT (public.can_manage(_org_id) OR public.is_platform_admin()) THEN
    RETURN jsonb_build_object(
      'has_trakzee_password', false,
      'has_selcom_api_key', false,
      'has_selcom_api_secret', false
    );
  END IF;

  SELECT * INTO v_row FROM public.organisation_secrets WHERE organisation_id = _org_id;

  RETURN jsonb_build_object(
    'trakzee_username', v_row.trakzee_username,
    'has_trakzee_password', (v_row.trakzee_password IS NOT NULL AND v_row.trakzee_password <> ''),
    'selcom_vendor_id', v_row.selcom_vendor_id,
    'has_selcom_api_key', (v_row.selcom_api_key IS NOT NULL AND v_row.selcom_api_key <> ''),
    'has_selcom_api_secret', (v_row.selcom_api_secret IS NOT NULL AND v_row.selcom_api_secret <> '')
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_organisation_secret_status(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_organisation_secret_status(uuid) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 3. Fix Client-Writable get_user_organisation_id() & 14 Broken Tenant RLS Policies (C3)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_user_organisation_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.current_org_id();
$$;

-- Tighten integration_credentials & integration_webhooks to org managers ONLY
DROP POLICY IF EXISTS "Tenant isolation for integration_credentials" ON public.integration_credentials;
CREATE POLICY "Tenant isolation for integration_credentials"
  ON public.integration_credentials
  FOR ALL
  TO authenticated
  USING (organisation_id = public.current_org_id() AND public.can_manage(organisation_id))
  WITH CHECK (organisation_id = public.current_org_id() AND public.can_manage(organisation_id));

DROP POLICY IF EXISTS "Tenant isolation for integration_webhooks" ON public.integration_webhooks;
CREATE POLICY "Tenant isolation for integration_webhooks"
  ON public.integration_webhooks
  FOR ALL
  TO authenticated
  USING (organisation_id = public.current_org_id() AND public.can_manage(organisation_id))
  WITH CHECK (organisation_id = public.current_org_id() AND public.can_manage(organisation_id));

-- Tighten remaining 12 tables strictly to organisation_id = current_org_id()
DO $$
DECLARE
  rec record;
BEGIN
  FOR rec IN
    SELECT * FROM (VALUES
      ('integrations', 'Tenant isolation for integrations'),
      ('integration_audit_logs', 'Tenant isolation for integration_audit_logs'),
      ('integration_capabilities', 'Tenant isolation for integration_capabilities'),
      ('integration_errors', 'Tenant isolation for integration_errors'),
      ('integration_mappings', 'Tenant isolation for integration_mappings'),
      ('integration_sync_jobs', 'Tenant isolation for integration_sync_jobs'),
      ('integration_sync_records', 'Tenant isolation for integration_sync_records'),
      ('integration_webhook_deliveries', 'Tenant isolation for integration_webhook_deliveries'),
      ('external_identities', 'Tenant isolation for external_identities'),
      ('connected_assets', 'Users can access assets within their organisation'),
      ('connected_customers', 'Users can access customers within their organisation'),
      ('telemetry_records', 'Users can access telemetry within their organisation')
    ) AS t(tbl, pol)
  LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = rec.tbl
    ) THEN
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', rec.pol, rec.tbl);
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (organisation_id = public.current_org_id()) WITH CHECK (organisation_id = public.current_org_id() AND public.can_write(organisation_id))',
        rec.pol, rec.tbl
      );
    END IF;
  END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- 4. Lock Down complete_selcom_payment RPC (C4)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.complete_selcom_payment(
  p_order_id text,
  p_trans_id text DEFAULT NULL::text,
  p_reference text DEFAULT NULL::text,
  p_notes text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_txn public.garage_payment_transactions%ROWTYPE;
  v_org public.organisations%ROWTYPE;
  v_payment_id uuid;
  v_is_service boolean := (auth.role() = 'service_role');
BEGIN
  SELECT * INTO v_txn
  FROM public.garage_payment_transactions
  WHERE order_id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Transaction not found');
  END IF;

  IF NOT v_is_service THEN
    SELECT * INTO v_org FROM public.organisations WHERE id = v_txn.organisation_id;
    IF NOT (public.can_manage(v_txn.organisation_id) AND COALESCE(v_org.selcom_is_sandbox, false) = true) THEN
      RAISE EXCEPTION 'Forbidden: only verified payment webhooks or sandbox managers may complete Selcom payments';
    END IF;
  END IF;

  IF v_txn.status = 'completed' THEN
    RETURN jsonb_build_object('success', true, 'already_completed', true, 'order_id', p_order_id);
  END IF;

  UPDATE public.garage_payment_transactions
  SET status = 'completed',
      trans_id = COALESCE(p_trans_id, trans_id),
      reference = COALESCE(p_reference, reference),
      result_code = '000',
      result_message = COALESCE(p_notes, 'Payment completed successfully'),
      updated_at = now()
  WHERE id = v_txn.id;

  IF v_txn.invoice_id IS NOT NULL THEN
    INSERT INTO public.garage_payments (
      organisation_id,
      invoice_id,
      type,
      amount,
      method,
      reference,
      notes,
      received_by,
      paid_at
    ) VALUES (
      v_txn.organisation_id,
      v_txn.invoice_id,
      'payment',
      v_txn.amount,
      'mobile_money',
      COALESCE(p_reference, p_trans_id, p_order_id),
      'Selcom Pay: ' || COALESCE(p_notes, 'Mobile payment verified (' || v_txn.phone_number || ')'),
      v_txn.initiated_by,
      now()
    ) RETURNING id INTO v_payment_id;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'order_id', p_order_id,
    'payment_id', v_payment_id,
    'amount', v_txn.amount
  );
END;
$$;

REVOKE ALL ON FUNCTION public.complete_selcom_payment(text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_selcom_payment(text, text, text, text) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 5. Lock Down blog_posts RLS to Platform Admins Only (C6)
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS "Authenticated users can create blog posts" ON public.blog_posts;
DROP POLICY IF EXISTS "Authenticated users can update blog posts" ON public.blog_posts;
DROP POLICY IF EXISTS "Authenticated users can delete blog posts" ON public.blog_posts;
DROP POLICY IF EXISTS "Authenticated users can view all blog posts" ON public.blog_posts;
DROP POLICY IF EXISTS "Public can view published blog posts" ON public.blog_posts;

CREATE POLICY "Public can view published blog posts"
  ON public.blog_posts
  FOR SELECT
  TO anon, authenticated
  USING ((status = 'published'::text AND (published_at IS NULL OR published_at <= now())) OR public.is_platform_admin());

CREATE POLICY "Platform admins manage blog posts"
  ON public.blog_posts
  FOR ALL
  TO authenticated
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

-- -----------------------------------------------------------------------------
-- 6. Prevent Self Privilege Escalation on public.profiles (C7)
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS "profiles insert self" ON public.profiles;

-- SECURITY INVOKER trigger so current_user reflects direct PostgREST role ('authenticated')
-- vs trusted SECURITY DEFINER RPCs ('postgres' / 'service_role').
CREATE OR REPLACE FUNCTION public.guard_profiles_sensitive_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('postgres', 'supabase_admin', 'service_role')
     OR auth.role() = 'service_role'
     OR public.is_platform_admin()
     OR public.can_manage(OLD.organisation_id) THEN
    RETURN NEW;
  END IF;

  IF NEW.organisation_id IS DISTINCT FROM OLD.organisation_id
     OR NEW.role IS DISTINCT FROM OLD.role
     OR NEW.department IS DISTINCT FROM OLD.department
     OR NEW.position IS DISTINCT FROM OLD.position THEN
    RAISE EXCEPTION 'Forbidden: only organisation managers may modify organisation, role, department, or position';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_profiles_sensitive_columns ON public.profiles;
CREATE TRIGGER trg_guard_profiles_sensitive_columns
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_profiles_sensitive_columns();

-- -----------------------------------------------------------------------------
-- 7. Cross-Tenant Hijack Guards on Team Provisioning RPCs (C1)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_team_member_access(
  _user_id uuid,
  _org_id uuid,
  _role text,
  _department text DEFAULT NULL::text,
  _position text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _safe_role      app_role;
  _clean_pos      TEXT := NULLIF(trim(COALESCE(_position, '')), '');
  _clean_dept     TEXT := NULLIF(trim(COALESCE(_department, '')), '');
  _target_email   TEXT;
  _org_name       TEXT;
  _caller_owner   BOOLEAN := false;
  _target_is_mem  BOOLEAN := false;
  _target_is_own  BOOLEAN := false;
BEGIN
  IF NOT public.can_manage(_org_id) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only owners or managers can update team access.');
  END IF;

  -- Verify target is not a platform admin unless caller is self/platform admin
  IF EXISTS (SELECT 1 FROM public.platform_admins WHERE user_id = _user_id) AND NOT public.is_platform_admin() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Cannot modify a platform administrator account.');
  END IF;

  -- Verify target actually belongs to _org_id (prevents cross-tenant hijacking)
  SELECT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = _user_id AND organisation_id = _org_id
  ) OR EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND organisation_id = _org_id
  ) INTO _target_is_mem;

  IF NOT _target_is_mem THEN
    RETURN jsonb_build_object('success', false, 'error', 'Target user is not a member of this organisation.');
  END IF;

  _caller_owner := public.has_role(auth.uid(), _org_id, 'owner');
  _target_is_own := public.has_role(_user_id, _org_id, 'owner');

  IF (_target_is_own OR lower(COALESCE(_role, '')) = 'owner') AND NOT _caller_owner THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only an organisation owner can assign or modify owner privileges.');
  END IF;

  SELECT name INTO _org_name FROM public.organisations WHERE id = _org_id LIMIT 1;

  BEGIN
    _safe_role := _role::app_role;
  EXCEPTION WHEN OTHERS THEN
    _safe_role := 'technician'::app_role;
  END;

  UPDATE public.profiles
    SET department = COALESCE(_clean_dept, department),
        position   = CASE WHEN _position IS NULL THEN position ELSE _clean_pos END,
        role       = _safe_role::text
    WHERE id = _user_id AND organisation_id = _org_id;

  INSERT INTO public.user_roles (user_id, organisation_id, role)
    VALUES (_user_id, _org_id, _safe_role)
    ON CONFLICT (user_id, organisation_id) DO UPDATE SET role = EXCLUDED.role;

  UPDATE public.org_invites
    SET role       = _safe_role,
        department = COALESCE(_clean_dept, department),
        position   = CASE WHEN _position IS NULL THEN position ELSE _clean_pos END
    WHERE organisation_id = _org_id
      AND accepted_by = _user_id;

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

CREATE OR REPLACE FUNCTION public.confirm_and_link_invited_member(
  _user_id uuid,
  _org_id uuid,
  _token text DEFAULT NULL::text,
  _role text DEFAULT 'viewer'::text,
  _department text DEFAULT NULL::text,
  _position text DEFAULT NULL::text,
  _full_name text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _safe_role      app_role;
  _clean_pos      TEXT := NULLIF(trim(COALESCE(_position, '')), '');
  _clean_dept     TEXT := NULLIF(trim(COALESCE(_department, '')), '');
  _clean_name     TEXT := NULLIF(trim(COALESCE(_full_name, '')), '');
  _org_name       TEXT;
  _user_email     TEXT;
  _confirmed      BOOLEAN := false;
  _has_other_org  BOOLEAN := false;
  _has_invite     BOOLEAN := false;
BEGIN
  IF NOT public.can_manage(_org_id) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only owners or managers can confirm invited members.');
  END IF;

  IF lower(COALESCE(_role, '')) = 'owner' AND NOT public.has_role(auth.uid(), _org_id, 'owner') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only an owner can invite another owner.');
  END IF;

  IF EXISTS (SELECT 1 FROM public.platform_admins WHERE user_id = _user_id) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Cannot reassign a platform administrator account.');
  END IF;

  -- Prevent hijacking users who already belong to another organisation
  SELECT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = _user_id AND organisation_id IS NOT NULL AND organisation_id <> _org_id
  ) OR EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND organisation_id <> _org_id
  ) INTO _has_other_org;

  IF _has_other_org THEN
    RETURN jsonb_build_object('success', false, 'error', 'This user already belongs to another organisation. Send an invite link so they can accept using their own account.');
  END IF;

  SELECT name INTO _org_name FROM public.organisations WHERE id = _org_id LIMIT 1;
  SELECT lower(email) INTO _user_email FROM auth.users WHERE id = _user_id LIMIT 1;

  IF _user_email IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Target user account not found.');
  END IF;

  -- Require a matching invite in this organisation
  SELECT EXISTS (
    SELECT 1 FROM public.org_invites
    WHERE organisation_id = _org_id
      AND (
        (_token IS NOT NULL AND trim(_token) <> '' AND token = trim(_token))
        OR lower(email) = _user_email
      )
  ) INTO _has_invite;

  IF NOT _has_invite THEN
    RETURN jsonb_build_object('success', false, 'error', 'No matching invitation found in this organisation for this user.');
  END IF;

  BEGIN
    _safe_role := _role::app_role;
  EXCEPTION WHEN OTHERS THEN
    _safe_role := 'technician'::app_role;
  END;

  INSERT INTO public.profiles (id, organisation_id, full_name, department, position, role)
    VALUES (
      _user_id,
      _org_id,
      COALESCE(_clean_name, split_part(_user_email, '@', 1)),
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
    'success',         true,
    'user_id',         _user_id,
    'email',           _user_email,
    'email_confirmed', _confirmed,
    'role',            _role,
    'department',      _clean_dept,
    'position',        _clean_pos
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.link_member_by_email(
  _org_id uuid,
  _email text,
  _role text DEFAULT 'viewer'::text,
  _department text DEFAULT NULL::text,
  _position text DEFAULT NULL::text,
  _full_name text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _clean_email    TEXT := lower(trim(COALESCE(_email, '')));
  _target_id      UUID;
  _safe_role      app_role;
  _clean_pos      TEXT := NULLIF(trim(COALESCE(_position, '')), '');
  _clean_dept     TEXT := NULLIF(trim(COALESCE(_department, '')), '');
  _clean_name     TEXT := NULLIF(trim(COALESCE(_full_name, '')), '');
  _org_name       TEXT;
  _has_other_org  BOOLEAN := false;
BEGIN
  IF NOT public.can_manage(_org_id) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only owners or managers can link members.');
  END IF;

  IF lower(COALESCE(_role, '')) = 'owner' AND NOT public.has_role(auth.uid(), _org_id, 'owner') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only an owner can assign owner privileges.');
  END IF;

  SELECT id INTO _target_id FROM auth.users WHERE lower(email) = _clean_email LIMIT 1;
  IF _target_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'No registered account found for ' || _clean_email);
  END IF;

  IF EXISTS (SELECT 1 FROM public.platform_admins WHERE user_id = _target_id) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Cannot link or reassign a platform administrator account.');
  END IF;

  -- Block hijacking users who already belong to another organisation
  SELECT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = _target_id AND organisation_id IS NOT NULL AND organisation_id <> _org_id
  ) OR EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = _target_id AND organisation_id <> _org_id
  ) INTO _has_other_org;

  IF _has_other_org THEN
    RETURN jsonb_build_object('success', false, 'error', 'This user already belongs to another organisation. Send them an invite link so they can sign in and accept voluntarily.');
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

-- -----------------------------------------------------------------------------
-- 8. Fix Tautological Anon RLS Bugs & Narrow Public QR Access (H5)
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS "ctt anon insert" ON public.contractor_toolbox_talks;
CREATE POLICY "ctt anon insert"
  ON public.contractor_toolbox_talks
  FOR INSERT
  TO anon
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.contractors c
      WHERE c.id = contractor_toolbox_talks.contractor_id
        AND c.organisation_id = contractor_toolbox_talks.organisation_id
    )
  );

DROP POLICY IF EXISTS "cws anon insert" ON public.contractor_work_suspensions;
CREATE POLICY "cws anon insert"
  ON public.contractor_work_suspensions
  FOR INSERT
  TO anon
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.work_orders wo
      WHERE wo.id = contractor_work_suspensions.work_order_id
        AND wo.organisation_id = contractor_work_suspensions.organisation_id
    )
  );

DROP POLICY IF EXISTS "anon can insert trip expenses" ON public.trip_expenses;
CREATE POLICY "anon can insert trip expenses"
  ON public.trip_expenses
  FOR INSERT
  TO anon
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.trips t
      WHERE t.id = trip_expenses.trip_id
        AND t.organisation_id = trip_expenses.organisation_id
    )
  );

-- Drop broad anon SELECT on risk_assessments (VendorRiskAssessmentPublic already uses RPC by exact UUID)
DROP POLICY IF EXISTS "anon can view submitted risk assessment status" ON public.risk_assessments;

-- Replace broad anon SELECT (qual = true) on safety_chemicals with exact-UUID public RPC
DROP POLICY IF EXISTS "chemicals anon select emergency" ON public.safety_chemicals;

CREATE OR REPLACE FUNCTION public.get_safety_chemical_public(_id uuid)
RETURNS SETOF public.safety_chemicals
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT *
  FROM public.safety_chemicals
  WHERE id = _id
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_safety_chemical_public(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_safety_chemical_public(uuid) TO anon, authenticated, service_role;

-- Rate-limit add_trip_expense_public to prevent anonymous spam/flooding
CREATE OR REPLACE FUNCTION public.add_trip_expense_public(
  _trip_id uuid,
  _expense_type text,
  _title text,
  _amount numeric,
  _reference_number text DEFAULT NULL::text,
  _receipt_url text DEFAULT NULL::text,
  _notes text DEFAULT NULL::text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_trip public.trips%ROWTYPE;
  v_id uuid;
BEGIN
  IF _amount IS NULL OR _amount <= 0 OR _amount > 1000000000 THEN
    RAISE EXCEPTION 'Invalid expense amount';
  END IF;

  PERFORM public.enforce_rate_limit('trip_expense_public:' || _trip_id::text, 25, 60);

  SELECT * INTO v_trip FROM public.trips WHERE id = _trip_id;
  IF v_trip.id IS NULL THEN
    RAISE EXCEPTION 'Trip not found';
  END IF;

  INSERT INTO public.trip_expenses (
    organisation_id,
    trip_id,
    machine_id,
    driver_id,
    expense_type,
    title,
    amount,
    reference_number,
    receipt_url,
    notes
  ) VALUES (
    v_trip.organisation_id,
    v_trip.id,
    v_trip.machine_id,
    v_trip.driver_id,
    _expense_type,
    COALESCE(_title, initcap(_expense_type)),
    _amount,
    _reference_number,
    _receipt_url,
    _notes
  ) RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

-- -----------------------------------------------------------------------------
-- 9. Storage Bucket Limits, MIME Allowlists & Tightened Policies (H6)
-- -----------------------------------------------------------------------------
UPDATE storage.buckets
SET file_size_limit = 2097152, -- 2 MB max for logos
    allowed_mime_types = ARRAY['image/png', 'image/jpeg', 'image/webp', 'image/gif']
WHERE id = 'org-logos';

UPDATE storage.buckets
SET file_size_limit = 26214400, -- 25 MB max for documents/photos
    allowed_mime_types = ARRAY[
      'image/png',
      'image/jpeg',
      'image/webp',
      'image/gif',
      'application/pdf',
      'text/plain',
      'text/csv',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    ]
WHERE id = 'machine-docs';

DROP POLICY IF EXISTS "Org update org-logos" ON storage.objects;
CREATE POLICY "Org update org-logos"
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (bucket_id = 'org-logos'::text AND (storage.foldername(name))[1] = (public.current_org_id())::text)
  WITH CHECK (bucket_id = 'org-logos'::text AND (storage.foldername(name))[1] = (public.current_org_id())::text);

DROP POLICY IF EXISTS "Anon upload trip receipt photos" ON storage.objects;
CREATE POLICY "Anon upload trip receipt photos"
  ON storage.objects
  FOR INSERT
  TO anon
  WITH CHECK (
    bucket_id = 'machine-docs'::text
    AND (storage.foldername(name))[2] = 'trips'::text
    AND EXISTS (
      SELECT 1
      FROM public.trips t
      WHERE t.id::text = (storage.foldername(name))[3]
        AND (
          (storage.foldername(name))[1] = 'public'::text
          OR t.organisation_id::text = (storage.foldername(name))[1]
        )
    )
  );

-- -----------------------------------------------------------------------------
-- 10. Lock Self-Signup Plan & Modules in handle_new_user() (M2)
-- -----------------------------------------------------------------------------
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

    BEGIN
      UPDATE auth.users
        SET email_confirmed_at = COALESCE(email_confirmed_at, now())
        WHERE id = NEW.id;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;

    RETURN NEW;
  END IF;

  -- Default self-signup path: always start on 'standard' plan with industry-safe base modules
  -- (never trust client-supplied plan or enabled_modules metadata).
  org_name := COALESCE(
    NULLIF(trim(NEW.raw_user_meta_data->>'company_name'), ''),
    NULLIF(trim(NEW.raw_user_meta_data->>'organisation_name'), ''),
    'My Company'
  );

  _modules := CASE _industry_profile
    WHEN 'fleet_logistics' THEN ARRAY['fleet', 'maintenance', 'inventory']
    WHEN 'garage'          THEN ARRAY['workshop', 'inventory']
    WHEN 'gps_tracking'    THEN ARRAY['gps_tracking']
    ELSE                        ARRAY['maintenance', 'inventory', 'work_orders']
  END;

  INSERT INTO public.organisations (name, industry_profile, plan, enabled_modules)
    VALUES (org_name, _industry_profile, 'standard', _modules)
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
