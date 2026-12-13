/**
 * MachineCare Core - Granular Permissions Hook
 * Provides resource:action RBAC checks alongside legacy role access.
 */

import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { isPlatformAdmin } from "@/lib/admin";

export type Role = "owner" | "manager" | "hr" | "accountant" | "engineer" | "technician" | "viewer";

export const FLEET_ROLE_TITLES: Record<Role, string> = {
  owner: "Fleet Director / GM",
  manager: "Fleet Operations Manager",
  hr: "Human Resources Officer / Manager",
  accountant: "Fleet Financial Controller / Accountant",
  engineer: "Workshop Superintendent",
  technician: "Fleet Commercial Mechanic",
  viewer: "Dispatcher / Route Controller",
};

export const FLEET_ROLE_DESCRIPTIONS: Record<Role, string> = {
  owner: "Overall fleet governance, capital expenditure sign-offs, and company-wide billing.",
  manager: "Vehicle allocations, trip dispatch approvals, fleet turnaround times, and driver schedules.",
  hr: "Employee and driver registration, dual next-of-kin records, statutory leave matrix, probation evaluations, and staff loans.",
  accountant: "Trip safari float advances, fuel card audits, customer billing, supplier payments, and cost-per-km.",
  engineer: "Vehicle PM schedules, digital job card technical sign-offs, and spare parts requisitions.",
  technician: "Commercial truck repairs, component defect resolution, tyre maintenance, and roadside rescue.",
  viewer: "Live telematics tracking, journey waybill access, and read-only operational visibility.",
};

const RANK: Record<Role, number> = { owner: 6, manager: 5, hr: 4, accountant: 3, engineer: 3, technician: 2, viewer: 1 };

const ROLE_PERMISSIONS: Record<Role, string[]> = {
  owner: ["*:*"],
  manager: [
    "assets:*",
    "maintenance:*",
    "production:*",
    "fleet:*",
    "safety:*",
    "workshop:*",
    "connected_data:*",
    "reports:*",
  ],
  hr: [
    "hr:*",
    "users:*",
    "fleet:read",
    "reports:read",
    "connected_data:read",
  ],
  accountant: [
    "finance:*",
    "inventory:read",
    "inventory:purchase_orders",
    "maintenance:read",
    "fleet:read",
    "workshop:read",
    "reports:*",
    "connected_data:read",
  ],
  engineer: [
    "assets:read",
    "assets:update",
    "maintenance:read",
    "maintenance:create",
    "maintenance:update",
    "maintenance:author_templates",
    "production:read",
    "inventory:read",
    "fleet:read",
    "safety:read",
    "safety:create",
    "safety:update",
    "workshop:read",
    "connected_data:*",
    "reports:read",
  ],
  technician: [
    "assets:read",
    "maintenance:read",
    "maintenance:create",
    "maintenance:update",
    "inventory:read",
    "inventory:request",
    "fleet:read",
    "fleet:create_log",
    "safety:read",
    "safety:report_incident",
    "workshop:read",
    "workshop:update_job",
    "connected_data:read",
  ],
  viewer: [
    "assets:read",
    "maintenance:read",
    "production:read",
    "inventory:read",
    "fleet:read",
    "safety:read",
    "workshop:read",
    "connected_data:read",
    "reports:read",
  ],
};

export type DepartmentScope =
  | "executive"
  | "fleet_manager"
  | "safety"
  | "hr"
  | "finance"
  | "stores"
  | "procurement"
  | "fuel_requisition"
  | "fleet_operations"
  | "workshop"
  | "general";

export function resolveRoleFromDepartment(department?: string | null, position?: string | null): Role | null {
  const dept = String(department || "").toLowerCase().trim();
  const pos = String(position || "").toLowerCase().trim();
  if (dept === "hr" || dept.includes("human resource") || pos === "hr" || pos.startsWith("hr ") || pos.includes("human resource")) {
    return "hr";
  }
  if (
    dept === "finance" ||
    dept === "accounting" ||
    dept.includes("account") ||
    pos.includes("accountant") ||
    pos.includes("financial controller")
  ) {
    return "accountant";
  }
  if (dept === "workshop" || dept === "mechanic" || dept.includes("workshop") || dept.includes("maintenance")) return "technician";
  if (dept.includes("dispatch") || dept.includes("fleet operation")) return "viewer";
  return null;
}

export function resolveDepartmentScope(params: {
  role?: Role | null;
  department?: string | null;
  isOwner?: boolean;
  isManager?: boolean;
  isAdmin?: boolean;
}): DepartmentScope {
  const { role, isOwner, isManager, isAdmin } = params;
  const dept = String(params.department || "").toLowerCase().trim();

  if (isAdmin || isOwner || role === "owner") return "executive";

  // Dedicated non-fleet department scopes take priority even when assigned role === "manager"
  // so HR Manager, Finance Manager, Procurement Manager, Stores Manager, Safety Manager, and Fuel Officer
  // are never trapped inside fleet_manager (which blocks /hr, /finance, /inventory, /fleet/procurement).
  if (role === "hr" || dept === "hr" || dept.includes("human resource")) return "hr";
  if (role === "accountant" || dept === "finance" || dept === "accounting" || dept.includes("account")) return "finance";
  if (dept === "safety" || dept.includes("safety") || dept.includes("journey management") || dept.includes("ehs")) return "safety";
  if (dept === "stores" || dept === "inventory" || dept.includes("spare part") || dept.includes("store")) return "stores";
  if (dept.includes("procurement") || dept.includes("sourcing") || dept.includes("purchas")) return "procurement";
  if (dept.includes("fuel")) return "fuel_requisition";

  if (isManager || role === "manager") return "fleet_manager";

  // Check explicit Workshop department BEFORE generic viewer role so Workshop viewers aren't misrouted to Dispatch
  if (dept.includes("workshop") || dept.includes("mechanic") || dept.includes("maintenance")) return "workshop";
  if (dept.includes("dispatch") || dept.includes("fleet operation") || dept === "fleet" || role === "viewer") return "fleet_operations";
  if (role === "technician" || role === "engineer") return "workshop";

  return "general";
}

export function getDefaultRouteForScope(scope: DepartmentScope): string {
  switch (scope) {
    case "hr":
      return "/hr";
    case "finance":
      return "/finance";
    case "safety":
      return "/safety";
    case "stores":
      return "/inventory";
    case "procurement":
      return "/fleet/procurement";
    case "fuel_requisition":
      return "/fleet/fuel-requisition";
    case "workshop":
      return "/fleet/workshop";
    default:
      return "/dashboard";
  }
}

/**
 * Enforces route-level isolation so restricted roles (like Fleet Manager)
 * cannot directly navigate to GM-only, Finance, HR, Team, or Integration routes.
 */
export function isRouteAllowedForScope(pathname: string, scope: DepartmentScope): boolean {
  const path = String(pathname || "/").toLowerCase();
  if (scope === "executive" || scope === "general") return true;

  const matchesAny = (prefixes: string[]) =>
    prefixes.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));

  // Platform / org-governance routes are restricted to Executive/Owner/Admin across ALL department scopes
  const execOnlyPrefixes = ["/admin", "/blog/manage", "/team", "/integrations"];
  if (matchesAny(execOnlyPrefixes)) return false;

  if (scope === "fleet_manager") {
    return !matchesAny(["/finance", "/hr", "/accounting", "/fleet/procurement", "/inventory", "/vendors"]);
  }

  if (scope === "finance") {
    // Finance has full access to /finance, /accounting, /hr (loans/print), /fleet/trips, /fleet/approvals, /fleet/fuel-*, /inventory/purchase-*
    return true;
  }

  if (scope === "hr") {
    return !matchesAny(["/finance", "/accounting", "/fleet/procurement", "/inventory", "/vendors"]);
  }

  if (scope === "fuel_requisition" || scope === "fleet_operations" || scope === "workshop" || scope === "safety") {
    return !matchesAny(["/finance", "/hr", "/accounting", "/fleet/procurement"]);
  }

  if (scope === "stores" || scope === "procurement") {
    return !matchesAny(["/finance", "/hr"]);
  }

  return true;
}

export function canApproveFuelRequisitions(params: {
  role?: Role | null;
  departmentScope?: DepartmentScope | null;
  department?: string | null;
  position?: string | null;
  isOwner?: boolean;
  isManager?: boolean;
  isAdmin?: boolean;
}): boolean {
  // Only Executive Management (Owner / GM / Managing Director / Platform Admin) approves Fuel Requisitions.
  // Fleet Operations Managers (role: "manager" / scope: "fleet_manager") create, edit (before approval),
  // print authorized PDFs, and track fuel — they do NOT perform fuel approvals.
  if (params.isAdmin || params.isOwner || params.role === "owner") return true;
  if (params.departmentScope === "executive") return true;
  if (params.departmentScope === "fleet_manager" || params.departmentScope === "fleet_operations") {
    return false;
  }
  const combined = `${params.department || ""} ${params.position || ""}`.toLowerCase();
  if (/\b(general manager|managing director|fleet director|ceo|chief executive)\b/.test(combined)) {
    return true;
  }
  return false;
}

export function resolveEffectiveMemberRole(
  dbRole: Role | null | undefined,
  department?: string | null,
  metaRole?: Role | null
): Role | null {
  if (dbRole === "owner" || dbRole === "manager") return dbRole;
  const deptRole = resolveRoleFromDepartment(department);
  if (deptRole === "hr" || deptRole === "accountant") return deptRole;
  if (metaRole === "hr" || metaRole === "accountant") return metaRole;
  if (dbRole && RANK[dbRole]) return dbRole;
  if (metaRole && RANK[metaRole]) return metaRole;
  return deptRole;
}

/**
 * Returns a clear, human-readable Role / Position label for invite previews and Team tables
 * so HR, Finance, Stores, Procurement, Fleet Dispatch, and Safety invites never display raw "technician".
 */
export function getFriendlyInviteRoleTitle(
  role?: string | null,
  department?: string | null,
  position?: string | null,
  isFleetMode = true
): string {
  const cleanPos = String(position || "").trim();
  if (cleanPos) return cleanPos;

  const dept = String(department || "").toLowerCase().trim();
  const r = String(role || "").toLowerCase().trim() as Role;

  if (r === "owner") return isFleetMode ? FLEET_ROLE_TITLES.owner : "Owner";
  if (r === "manager") return isFleetMode ? FLEET_ROLE_TITLES.manager : "Manager";
  if (r === "hr" || dept === "hr" || dept.includes("human resource")) {
    return isFleetMode ? FLEET_ROLE_TITLES.hr : "Human Resources Manager";
  }
  if (r === "accountant" || dept === "finance" || dept === "accounting" || dept.includes("account")) {
    return isFleetMode ? FLEET_ROLE_TITLES.accountant : "Financial Accountant";
  }
  if (dept === "stores" || dept === "inventory" || dept.includes("spare part") || dept.includes("store")) {
    return "Stores & Spares Controller";
  }
  if (dept.includes("procurement") || dept.includes("sourcing") || dept.includes("purchas")) {
    return "Procurement Officer";
  }
  if (dept.includes("fuel")) {
    return "Fuel Requisition Officer";
  }
  if (dept === "safety" || dept.includes("safety") || dept.includes("journey") || dept.includes("ehs")) {
    return isFleetMode ? "Safety & Journey Officer" : "Safety / HSE Officer";
  }
  if (dept.includes("dispatch") || dept.includes("fleet operation") || r === "viewer") {
    return isFleetMode ? FLEET_ROLE_TITLES.viewer : "Operations Coordinator";
  }
  if (r === "engineer") {
    return isFleetMode ? FLEET_ROLE_TITLES.engineer : "Lead Engineer";
  }
  if (r === "technician" || dept.includes("workshop") || dept.includes("mechanic") || dept.includes("maintenance")) {
    return isFleetMode ? FLEET_ROLE_TITLES.technician : "Maintenance Technician";
  }
  return r ? r.charAt(0).toUpperCase() + r.slice(1) : "Team Member";
}

export function usePermissions() {
  const { user, profile } = useAuth();
  const [role, setRole] = useState<Role | null>(null);
  const [resolvedDepartmentState, setResolvedDepartmentState] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const resolveDepartmentRole = (): Role | null => {
    return resolveRoleFromDepartment(
      resolvedDepartmentState || profile?.department || (user?.user_metadata?.department as string),
      (profile as any)?.position || (user?.user_metadata?.position as string)
    );
  };

  const resolveFallbackRole = (): Role | null => {
    const deptRole = resolveDepartmentRole();

    // 1. Check user metadata
    const metaRole = (user?.user_metadata?.role || (user as any)?.role) as Role;
    if (deptRole === "hr" || deptRole === "accountant") {
      return deptRole;
    }
    if (metaRole && RANK[metaRole]) {
      return metaRole;
    }

    // 2. Check active fallback session in localStorage
    try {
      if (typeof window !== "undefined") {
        const fbRaw = localStorage.getItem("mc_fallback_auth_session");
        if (fbRaw) {
          const fb = JSON.parse(fbRaw);
          if (fb?.role && RANK[fb.role as Role]) return fb.role as Role;
          if (fb?.user?.user_metadata?.role && RANK[fb.user.user_metadata.role as Role]) {
            return fb.user.user_metadata.role as Role;
          }
        }
      }
    } catch {
      // ignore storage errors
    }

    // 3. Check invited credentials cache for this email
    try {
      if (user?.email && typeof window !== "undefined") {
        const credsRaw = localStorage.getItem("mc_invited_user_credentials");
        if (credsRaw) {
          const credsMap = JSON.parse(credsRaw);
          const userCred = credsMap[user.email.trim().toLowerCase()];
          if (userCred?.role && RANK[userCred.role as Role]) return userCred.role as Role;
        }
      }
    } catch {
      // ignore storage errors
    }

    // 4. Infer from profile department
    return deptRole;
  };

  useEffect(() => {
    if (!user || !profile) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);

    const resolveFullRole = async () => {
      let topDbRole: Role | null = null;
      try {
        const { data } = await supabase.rpc("get_my_roles");
        const roles = ((data ?? []) as Role[]).filter((r) => Boolean(RANK[r]));
        if (roles.length > 0) {
          roles.sort((a, b) => RANK[b] - RANK[a]);
          topDbRole = roles[0];
        }
      } catch {
        // fallback handled below
      }

      if (topDbRole === "owner" || topDbRole === "manager") {
        if (!cancelled) {
          setRole(topDbRole);
          setLoading(false);
        }
        return;
      }

      const metaRole = (user?.user_metadata?.role || (user as any)?.role) as Role | undefined;
      const resolvedPos = ((profile as any)?.position || (user?.user_metadata?.position as string) || null) as string | null;
      let resolvedDept = profile?.department || (user?.user_metadata?.department as string) || null;
      let inviteRole: Role | null = null;

      // Also check the user's own org_invites record across orgs (recipient email RLS already restricts to own email)
      if (user.email) {
        try {
          const { data: myInvites } = await supabase
            .from("org_invites")
            .select("role, department, status, accepted_at, created_at")
            .ilike("email", user.email.trim().toLowerCase())
            .order("created_at", { ascending: false })
            .limit(5);

          const latestInvite = (myInvites || []).find((inv: any) => inv.status !== "revoked");
          if (latestInvite) {
            if (latestInvite.department) resolvedDept = latestInvite.department;
            if (latestInvite.role && RANK[latestInvite.role as Role]) {
              inviteRole = latestInvite.role as Role;
            }
          }
        } catch {
          // non-fatal if org_invites query fails
        }
      }

      // Sync own profile department if resolved from invite/metadata and profile.department is stale/empty
      if (
        resolvedDept &&
        !user.id?.startsWith("usr_inv_") &&
        profile.department !== resolvedDept
      ) {
        supabase
          .from("profiles")
          .update({ department: resolvedDept })
          .eq("id", user.id)
          .then(() => {})
          .catch(() => {});
      }

      const positionInferredRole = resolveRoleFromDepartment(resolvedDept, resolvedPos);
      const effective =
        resolveEffectiveMemberRole(topDbRole, resolvedDept, positionInferredRole || metaRole || inviteRole) ??
        resolveFallbackRole();

      if (!cancelled) {
        if (resolvedDept) setResolvedDepartmentState(resolvedDept);
        setRole(effective);
        setLoading(false);
      }
    };

    resolveFullRole();
    return () => {
      cancelled = true;
    };
  }, [user, profile]);

  useEffect(() => {
    const handleAuthChanged = () => {
      const fallback = resolveFallbackRole();
      if (fallback) setRole(fallback);
    };
    if (typeof window !== "undefined") {
      window.addEventListener("mc_auth_changed", handleAuthChanged);
      return () => window.removeEventListener("mc_auth_changed", handleAuthChanged);
    }
  }, [user, profile]);

  const can = (min: Role) => role !== null && RANK[role] >= RANK[min];

  const hasPermission = (resourceAction: string): boolean => {
    if (!role) return false;
    const perms = ROLE_PERMISSIONS[role] || [];
    if (perms.includes("*:*")) return true;
    if (perms.includes(resourceAction)) return true;
    if (resourceAction.includes(":")) {
      const [res] = resourceAction.split(":");
      if (perms.includes(`${res}:*`)) return true;
    }
    return false;
  };

  const deptLower = (
    resolvedDepartmentState ||
    profile?.department ||
    (user?.user_metadata?.department as string) ||
    ""
  ).toLowerCase().trim();
  const effectiveIsHr = role === "hr" || deptLower === "hr" || deptLower.includes("human resource");
  const effectiveIsAccountant = role === "accountant" || deptLower === "finance" || deptLower === "accounting" || deptLower.includes("account");
  const isFleetDispatchDept =
    deptLower.includes("dispatch") ||
    deptLower.includes("fleet operation") ||
    deptLower === "fleet" ||
    deptLower.includes("fuel") ||
    deptLower.includes("logistics") ||
    deptLower.includes("operation") ||
    deptLower.includes("stores") ||
    deptLower.includes("inventory") ||
    deptLower.includes("spare part") ||
    deptLower.includes("procurement") ||
    deptLower.includes("purchas") ||
    deptLower.includes("sourcing") ||
    deptLower.includes("safety") ||
    deptLower.includes("ehs") ||
    deptLower.includes("journey");
  const canAuthorTemplates = role === "owner" || role === "engineer";
  const canWrite =
    role === "owner" ||
    role === "manager" ||
    role === "hr" ||
    role === "accountant" ||
    role === "engineer" ||
    role === "technician" ||
    (role === "viewer" && isFleetDispatchDept);

  const isAdmin = isPlatformAdmin(user?.email);

  const departmentScope = resolveDepartmentScope({
    role,
    department: deptLower,
    isOwner: role === "owner",
    isManager: can("manager"),
    isAdmin,
  });

  const canApproveFuel = canApproveFuelRequisitions({
    role,
    departmentScope,
    department: deptLower,
    position: (profile as any)?.position || (user?.user_metadata?.position as string) || null,
    isOwner: role === "owner",
    isManager: can("manager"),
    isAdmin,
  });

  return {
    role,
    departmentScope,
    loading,
    can,
    hasPermission,
    canAuthorTemplates,
    canWrite,
    canApproveFuel,
    isAdmin,
    isOwner: role === "owner",
    isManager: can("manager") || isAdmin,
    isHr: effectiveIsHr,
    isAccountant: effectiveIsAccountant,
    isEngineer: role === "engineer",
    isTechnician: can("technician") && !effectiveIsHr && !effectiveIsAccountant,
  };
}
