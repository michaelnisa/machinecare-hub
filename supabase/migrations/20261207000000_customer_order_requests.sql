-- ============================================================================
-- MachineCare / Logistixware Fleet Operations: Customer Order Requests
-- Stores client dispatch orders with truck, trailer, and auto-filled driver KYC
-- (full name, license number, passport number, phone) for PDF & Print output.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.customer_order_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id UUID NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  order_number TEXT NOT NULL,
  order_date DATE NOT NULL DEFAULT CURRENT_DATE,
  client_name TEXT NOT NULL,
  truck_id UUID REFERENCES public.machines(id) ON DELETE SET NULL,
  truck_number TEXT NOT NULL,
  trailer_id UUID REFERENCES public.machines(id) ON DELETE SET NULL,
  trailer_number TEXT,
  driver_id UUID REFERENCES public.drivers(id) ON DELETE SET NULL,
  driver_full_name TEXT NOT NULL,
  driver_license_number TEXT,
  driver_passport TEXT,
  driver_phone TEXT,
  origin TEXT,
  destination TEXT,
  cargo_description TEXT,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'dispatched', 'completed', 'cancelled')),
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_customer_order_requests_org_date
  ON public.customer_order_requests(organisation_id, order_date DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_customer_order_requests_driver
  ON public.customer_order_requests(driver_id);

ALTER TABLE public.customer_order_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "cor_select" ON public.customer_order_requests;
CREATE POLICY "cor_select" ON public.customer_order_requests
  FOR SELECT TO authenticated
  USING (organisation_id = public.current_org_id());

DROP POLICY IF EXISTS "cor_insert" ON public.customer_order_requests;
CREATE POLICY "cor_insert" ON public.customer_order_requests
  FOR INSERT TO authenticated
  WITH CHECK (organisation_id = public.current_org_id());

DROP POLICY IF EXISTS "cor_update" ON public.customer_order_requests;
CREATE POLICY "cor_update" ON public.customer_order_requests
  FOR UPDATE TO authenticated
  USING (organisation_id = public.current_org_id())
  WITH CHECK (organisation_id = public.current_org_id());

DROP POLICY IF EXISTS "cor_delete" ON public.customer_order_requests;
CREATE POLICY "cor_delete" ON public.customer_order_requests
  FOR DELETE TO authenticated
  USING (organisation_id = public.current_org_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.customer_order_requests TO authenticated;
GRANT ALL ON public.customer_order_requests TO service_role;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.customer_order_requests;
EXCEPTION WHEN duplicate_object THEN
  NULL;
END $$;

NOTIFY pgrst, 'reload schema';
