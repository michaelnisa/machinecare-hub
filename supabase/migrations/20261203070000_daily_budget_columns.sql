-- Add Expenses Code, Requested By, and Trip link columns to Finance Daily Budget Entries
-- Ensures Finance Daily Budget persists all fields cleanly to Postgres for live multi-user sync.

ALTER TABLE public.finance_daily_budget_entries
  ADD COLUMN IF NOT EXISTS expenses_code text,
  ADD COLUMN IF NOT EXISTS requested_by text,
  ADD COLUMN IF NOT EXISTS trip_id uuid REFERENCES public.trips(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_daily_budget_entries_org_date
  ON public.finance_daily_budget_entries (organisation_id, budget_date);

CREATE INDEX IF NOT EXISTS idx_daily_budget_entries_trip_id
  ON public.finance_daily_budget_entries (trip_id);
