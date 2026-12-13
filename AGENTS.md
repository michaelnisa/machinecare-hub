# Workspace Agent Policy — Logistixware Independence & Freeze

See [GEMINI.md](./GEMINI.md) for the full rule.

**Summary (Always Enforced):**
- **Logistixware** (`organisation_id = df6b0c4b-e56b-4694-838a-0381eb480043`) is **CLOSED, FROZEN, and INDEPENDENT** on branch `logistixware-prod` (tag `logistixware-release-2026-12-13-r2`, DB flag `organisations.is_frozen = true`).
- **Any future change made in Logistics & Fleet on `main` MUST NOT affect Logistixware unless the user explicitly instructs you to include Logistixware.**
- Gate new Logistics & Fleet behavior on `main` with `shouldApplyLogisticsFleetChange(organisation, "<feature_key>")` from `src/lib/logistixwareFreeze.ts`.
- Exclude `is_frozen = true` organisations from any future fleet/logistics data migrations, and never push to `logistixware-prod` unless explicitly requested.
