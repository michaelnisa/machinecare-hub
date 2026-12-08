-- ============================================================================
-- Add expenses_for column to public.finance_daily_budget_entries
-- Supports "EXPENSES FOR" right after "DESCRIPTION" and before "EXPENSES CODE"
-- in Daily Budget Excel imports, exports, templates, and ledger views.
-- ============================================================================

ALTER TABLE public.finance_daily_budget_entries
  ADD COLUMN IF NOT EXISTS expenses_for text;
