-- ============================================================================
-- Migration: Daily Budget Management Approval Workflow
-- Allows Accountants to submit Daily Budget lines to Management for payment
-- authorization, and lets Management accept ("approved") or reject ("rejected")
-- individual lines or batches with a mandatory reason_not_to_pay (rejection_reason).
-- ============================================================================

ALTER TABLE public.finance_daily_budget_entries
  ADD COLUMN IF NOT EXISTS approval_status TEXT NOT NULL DEFAULT 'draft',
  ADD COLUMN IF NOT EXISTS submitted_for_approval_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS submitted_by UUID,
  ADD COLUMN IF NOT EXISTS submitted_by_name TEXT,
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reviewed_by UUID,
  ADD COLUMN IF NOT EXISTS reviewed_by_name TEXT,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'finance_daily_budget_entries_approval_status_check'
  ) THEN
    ALTER TABLE public.finance_daily_budget_entries
      ADD CONSTRAINT finance_daily_budget_entries_approval_status_check
      CHECK (approval_status IN ('draft', 'pending_approval', 'approved', 'rejected'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_daily_budget_entries_org_approval
  ON public.finance_daily_budget_entries (organisation_id, approval_status, budget_date DESC);

-- Ensure Realtime streams live budget approval transitions to Management & Finance
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime'
  ) AND NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'finance_daily_budget_entries'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.finance_daily_budget_entries;
  END IF;
END $$;
