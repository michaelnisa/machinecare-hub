---
description: Mandatory freeze & independence rule for the Logistixware account (df6b0c4b-e56b-4694-838a-0381eb480043).
---

# Logistixware Account Freeze & Independence Policy (MANDATORY)

The **Logistixware** account (`organisation_id = df6b0c4b-e56b-4694-838a-0381eb480043`) is **CLOSED, FROZEN, and INDEPENDENT** (re-frozen `2026-12-13`).

- **Frozen independent branch:** `logistixware-prod`
- **Frozen release tag:** `logistixware-release-2026-12-17` (prior baselines: `logistixware-release-2026-12-15-r2`, `logistixware-release-2026-12-15`, `logistixware-release-2026-12-13-r2`, `logistixware-release-2026-12-13`, `logistixware-release-2026-12-09`)
- **Runtime freeze guard:** `src/lib/logistixwareFreeze.ts` (`isLogistixwareFrozenAccount`, `shouldApplyLogisticsFleetChange`)
- **Database freeze flag:** `public.organisations.is_frozen = true` for `df6b0c4b-e56b-4694-838a-0381eb480043`

## Strict Rules for All Future Work

1. **Logistics & Fleet Changes Must NOT Involve Logistixware:**
   - Whenever implementing new features, UI updates, workflow edits, refactors, or experiments in the **Logistics & Fleet** module (including Fleet Operations, Trips, Fuel, Vehicles, Drivers, Tyres, Workshop, GPS, Finance/Budget/Payroll, Approvals, QR flows), **DO NOT apply those changes to Logistixware** unless the user explicitly mentions Logistixware and instructs you to include it.
   - On `main`, gate any new or changed Logistics & Fleet behavior with `shouldApplyLogisticsFleetChange(organisation, "<feature_key>")` from `src/lib/logistixwareFreeze.ts` so Logistixware stays strictly untouched on its approved baseline.
2. **Never Touch `logistixware-prod` or Logistixware Live Data Unprompted:**
   - Never merge `main` into `logistixware-prod`, never push changes to `logistixware-prod`, and never run `UPDATE`, `DELETE`, or `TRUNCATE` SQL statements affecting `organisation_id = 'df6b0c4b-e56b-4694-838a-0381eb480043'` unless explicitly ordered by the user.
   - Any bulk fleet/logistics database migration that modifies operational data MUST explicitly exclude frozen accounts (`WHERE organisation_id NOT IN (SELECT id FROM public.organisations WHERE is_frozen = true)`).
3. **Keep Generic Logistics & Fleet Independent of Logistixware:**
   - Never introduce hardcoded fallbacks referencing `"df6b0c4b-e56b-4694-838a-0381eb480043"`, `"LOGISTIXWARE"`, or Logistixware-specific logos/accounts/presets in generic Logistics & Fleet pages or services.
4. **When the User Explicitly Requests a Logistixware-Only Change:**
   - Confirm whether it should be applied to the independent `logistixware-prod` branch (and/or opted in via `LOGISTIXWARE_EXPLICIT_OPT_INS` on `main`), and always preserve 100% of Logistixware's uploaded production data.
