/**
 * Logistixware Account Freeze & Independence Guard
 *
 * The Logistixware account (organisation_id = df6b0c4b-e56b-4694-838a-0381eb480043)
 * is officially CLOSED and FROZEN as an independent account (re-frozen 2026-12-13;
 * frozen branch: `logistixware-prod`, tag: `logistixware-release-2026-12-13-r2`).
 *
 * All future Logistics & Fleet changes on `main` MUST NOT affect Logistixware
 * unless the account owner explicitly instructs us to opt Logistixware into a
 * specific feature key or apply a change directly to `logistixware-prod`.
 */

export const LOGISTIXWARE_ORG_ID = "df6b0c4b-e56b-4694-838a-0381eb480043" as const;
export const LOGISTIXWARE_FROZEN_AT = "2026-12-13" as const;
export const LOGISTIXWARE_FROZEN_BRANCH = "logistixware-prod" as const;
export const LOGISTIXWARE_FROZEN_RELEASE = "logistixware-release-2026-12-13-r2" as const;

/**
 * Explicit opt-in allowlist for future Logistics & Fleet features on `main`.
 * Keep EMPTY unless the user explicitly asks to roll out a specific feature key
 * to the Logistixware account.
 */
export const LOGISTIXWARE_EXPLICIT_OPT_INS: ReadonlySet<string> = new Set<string>([]);

export interface FreezeCheckOrganisation {
  id?: string | null;
  name?: string | null;
  is_frozen?: boolean | null;
}

/**
 * Returns true if the given organisation (or orgId string) is the frozen,
 * independent Logistixware account (or explicitly flagged `is_frozen = true` in DB).
 */
export function isLogistixwareFrozenAccount(
  orgOrId?: FreezeCheckOrganisation | string | null,
): boolean {
  if (!orgOrId) return false;
  if (typeof orgOrId === "string") {
    return orgOrId.trim().toLowerCase() === LOGISTIXWARE_ORG_ID;
  }
  if (orgOrId.is_frozen === true) return true;
  if (orgOrId.id && orgOrId.id.trim().toLowerCase() === LOGISTIXWARE_ORG_ID) return true;
  const name = (orgOrId.name || "").trim().toLowerCase();
  return name === "logistixware" || name.startsWith("logistixware ");
}

/**
 * Gate for any new Logistics & Fleet feature, UI update, or workflow change added on `main`.
 * - Returns `true` for all normal Logistics & Fleet accounts.
 * - Returns `false` for the frozen Logistixware account unless `featureKey` is
 *   explicitly added to `LOGISTIXWARE_EXPLICIT_OPT_INS` on user instruction.
 */
export function shouldApplyLogisticsFleetChange(
  orgOrId?: FreezeCheckOrganisation | string | null,
  featureKey?: string,
): boolean {
  if (!isLogistixwareFrozenAccount(orgOrId)) {
    return true;
  }
  if (!featureKey) return false;
  return LOGISTIXWARE_EXPLICIT_OPT_INS.has(featureKey);
}

/**
 * Neutral company display fallback so generic Logistics & Fleet accounts
 * never inherit Logistixware branding when organisation metadata is loading.
 */
export function getNeutralCompanyName(
  org?: { name?: string | null } | null,
  fallback = "MachineCare Fleet Operations",
): string {
  const clean = (org?.name || "").trim();
  return clean || fallback;
}
