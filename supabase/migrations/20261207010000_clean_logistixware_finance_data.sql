-- ============================================================================
-- One-time Finance & Accounts Clean Reset for Logistixware ONLY
-- Target Organisation: df6b0c4b-e56b-4694-838a-0381eb480043 (Logistixware)
--
-- Scope:
--   Deletes ONLY Finance & Accounts module records for Logistixware so the
--   Finance & Accounts module starts completely fresh:
--     1. public.finance_daily_budget_entries
--     2. public.finance_budgets
--     3. public.finance_invoice_items (for Logistixware invoices)
--     4. public.finance_invoices
--     5. public.org_finance_invoice_counters
--     6. public.finance_supplier_bills
--     7. public.accountant_receipts
--     8. public.org_receipt_counters
--     9. public.staff_overtime_logs
--    10. public.staff_payroll_records
--    11. public.staff_workers
--    12. Finance-only cache keys in public.org_shared_store + reset epoch marker
--
-- STRICT SAFETY GUARANTEE:
--   Does NOT delete or modify ANY rows in Fleet Operations, Trips, Trip Expenses,
--   Fuel Logs, Fuel Requisitions, Vehicles, Drivers, Customer Order Requests,
--   Workshop/Maintenance, Stores/Inventory, Procurement, HR, Safety, GPS Tracking,
--   Users/Profiles, or ANY other organisation.
-- ============================================================================

DO $$
DECLARE
  v_org_id UUID := 'df6b0c4b-e56b-4694-838a-0381eb480043';
  v_org_name TEXT;
  v_other_logistix_count INTEGER := 0;
  v_deleted INTEGER := 0;
BEGIN
  SELECT name INTO v_org_name
  FROM public.organisations
  WHERE id = v_org_id;

  IF v_org_name IS NULL THEN
    RAISE NOTICE 'Logistixware organisation (%) not found; skipping Finance & Accounts cleanup.', v_org_id;
    RETURN;
  END IF;

  SELECT COUNT(*) INTO v_other_logistix_count
  FROM public.organisations
  WHERE id <> v_org_id
    AND (lower(COALESCE(name, '')) LIKE '%logistix%' OR lower(COALESCE(name, '')) LIKE '%logistics ware%');

  RAISE NOTICE 'Starting Finance & Accounts cleanup for Logistixware (% — "%"). Other matching orgs untouched: %',
    v_org_id, v_org_name, v_other_logistix_count;

  -- 1. Daily Budget Entries
  IF to_regclass('public.finance_daily_budget_entries') IS NOT NULL THEN
    DELETE FROM public.finance_daily_budget_entries WHERE organisation_id = v_org_id;
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
    RAISE NOTICE 'Deleted % rows from public.finance_daily_budget_entries', v_deleted;
  END IF;

  -- 2. Company / Departmental Budgets
  IF to_regclass('public.finance_budgets') IS NOT NULL THEN
    DELETE FROM public.finance_budgets WHERE organisation_id = v_org_id;
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
    RAISE NOTICE 'Deleted % rows from public.finance_budgets', v_deleted;
  END IF;

  -- 3. Customer Invoice Line Items (child rows first)
  IF to_regclass('public.finance_invoice_items') IS NOT NULL AND to_regclass('public.finance_invoices') IS NOT NULL THEN
    DELETE FROM public.finance_invoice_items
    WHERE invoice_id IN (
      SELECT id FROM public.finance_invoices WHERE organisation_id = v_org_id
    );
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
    RAISE NOTICE 'Deleted % rows from public.finance_invoice_items', v_deleted;
  END IF;

  -- 4. Customer Invoices (AR)
  IF to_regclass('public.finance_invoices') IS NOT NULL THEN
    DELETE FROM public.finance_invoices WHERE organisation_id = v_org_id;
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
    RAISE NOTICE 'Deleted % rows from public.finance_invoices', v_deleted;
  END IF;

  -- 5. Invoice Sequence Counters (reset so new invoices start fresh at #0001)
  IF to_regclass('public.org_finance_invoice_counters') IS NOT NULL THEN
    DELETE FROM public.org_finance_invoice_counters WHERE organisation_id = v_org_id;
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
    RAISE NOTICE 'Reset % rows in public.org_finance_invoice_counters', v_deleted;
  END IF;

  -- 6. Supplier / Vendor Bills (AP)
  IF to_regclass('public.finance_supplier_bills') IS NOT NULL THEN
    DELETE FROM public.finance_supplier_bills WHERE organisation_id = v_org_id;
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
    RAISE NOTICE 'Deleted % rows from public.finance_supplier_bills', v_deleted;
  END IF;

  -- 7. Accountant Receipts & Expense Vouchers
  IF to_regclass('public.accountant_receipts') IS NOT NULL THEN
    DELETE FROM public.accountant_receipts WHERE organisation_id = v_org_id;
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
    RAISE NOTICE 'Deleted % rows from public.accountant_receipts', v_deleted;
  END IF;

  -- 8. Receipt / Voucher Sequence Counters (reset so new vouchers start fresh at #0001)
  IF to_regclass('public.org_receipt_counters') IS NOT NULL THEN
    DELETE FROM public.org_receipt_counters WHERE organisation_id = v_org_id;
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
    RAISE NOTICE 'Reset % rows in public.org_receipt_counters', v_deleted;
  END IF;

  -- 9. Staff Overtime Logs (Finance Payroll)
  IF to_regclass('public.staff_overtime_logs') IS NOT NULL THEN
    DELETE FROM public.staff_overtime_logs WHERE organisation_id = v_org_id;
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
    RAISE NOTICE 'Deleted % rows from public.staff_overtime_logs', v_deleted;
  END IF;

  -- 10. Monthly Staff Payroll Records
  IF to_regclass('public.staff_payroll_records') IS NOT NULL THEN
    DELETE FROM public.staff_payroll_records WHERE organisation_id = v_org_id;
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
    RAISE NOTICE 'Deleted % rows from public.staff_payroll_records', v_deleted;
  END IF;

  -- 11. Payroll Staff Workers Roster (separate from profiles/auth and hr_records)
  IF to_regclass('public.staff_workers') IS NOT NULL THEN
    DELETE FROM public.staff_workers WHERE organisation_id = v_org_id;
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
    RAISE NOTICE 'Deleted % rows from public.staff_workers', v_deleted;
  END IF;

  -- 12. Finance-ONLY cloud-sync cache keys in public.org_shared_store
  --     Preserves fleet_approvals, custom_customers, smart_parts_*, driver_complaints,
  --     custom_corridors, bank_settings, and receipt_payment_settings untouched.
  IF to_regclass('public.org_shared_store') IS NOT NULL THEN
    DELETE FROM public.org_shared_store
    WHERE organisation_id = v_org_id
      AND (
        store_key LIKE 'daily_budget:%'
        OR store_key LIKE 'payroll_deductions:%'
      );
    GET DIAGNOSTICS v_deleted = ROW_COUNT;
    RAISE NOTICE 'Deleted % Finance dynamic cache rows from public.org_shared_store', v_deleted;

    INSERT INTO public.org_shared_store (organisation_id, store_key, payload, updated_at)
    VALUES
      (v_org_id, 'company_budgets', '[]'::jsonb, now()),
      (v_org_id, 'staff_workers_cache', '[]'::jsonb, now()),
      (v_org_id, 'staff_overtime_cache', '[]'::jsonb, now()),
      (
        v_org_id,
        'finance_module_reset_epoch',
        jsonb_build_object(
          'version', '20261207_finance_clean_v1',
          'reset_at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
        ),
        now()
      )
    ON CONFLICT (organisation_id, store_key) DO UPDATE
      SET payload = EXCLUDED.payload,
          updated_at = EXCLUDED.updated_at;

    RAISE NOTICE 'Cleared Finance static caches and wrote finance_module_reset_epoch in public.org_shared_store';
  END IF;
END $$;
