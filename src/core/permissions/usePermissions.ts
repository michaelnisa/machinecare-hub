/**
 * MachineCare Core - Granular Permissions Hook
 * Provides resource:action RBAC checks alongside legacy role access.
 */

import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";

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
    "inventory:*",
    "fleet:*",
    "safety:*",
    "workshop:*",
    "connected_data:*",
    "reports:*",
    "finance:*",
    "integrations:read",
    "integrations:test",
    "integrations:sync",
    "users:read",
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

export function usePermissions() {
  const { user, profile } = useAuth();
  const [role, setRole] = useState<Role | null>(null);
  const [loading, setLoading] = useState(true);

  const resolveDepartmentRole = (): Role | null => {
    const dept = (profile?.department || (user?.user_metadata?.department as string) || "").toLowerCase().trim();
    if (dept === "hr" || dept.includes("human resource")) return "hr";
    if (dept === "finance" || dept === "accounting" || dept.includes("account")) return "accountant";
    if (dept === "workshop" || dept === "mechanic") return "technician";
    if (dept.includes("dispatch")) return "viewer";
    return null;
  };

  const resolveFallbackRole = (): Role | null => {
    const deptRole = resolveDepartmentRole();

    // 1. Check user metadata
    const metaRole = (user?.user_metadata?.role || (user as any)?.role) as Role;
    if (metaRole && RANK[metaRole]) {
      // Preserve HR/Accountant department roles even if DB fallback stored 'technician'/'viewer'
      if ((metaRole === "technician" || metaRole === "viewer") && (deptRole === "hr" || deptRole === "accountant")) {
        return deptRole;
      }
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
    } catch {}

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
    } catch {}

    // 4. Infer from profile department
    return deptRole;
  };

  useEffect(() => {
    if (!user || !profile) {
      setLoading(false);
      return;
    }
    setLoading(true);
    supabase
      .rpc("get_my_roles")
      .then(({ data }) => {
        const roles = (data ?? []) as Role[];
        if (roles.length > 0) {
          roles.sort((a, b) => RANK[b] - RANK[a]);
          const topDbRole = roles[0];
          const fallback = resolveFallbackRole();
          if (
            topDbRole !== "owner" &&
            topDbRole !== "manager" &&
            (fallback === "hr" || fallback === "accountant")
          ) {
            setRole(fallback);
          } else {
            setRole(topDbRole);
          }
          setLoading(false);
          return;
        }
        const fallback = resolveFallbackRole();
        setRole(fallback);
        setLoading(false);
      })
      .catch(() => {
        const fallback = resolveFallbackRole();
        setRole(fallback);
        setLoading(false);
      });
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

  const canAuthorTemplates = role === "owner" || role === "engineer";
  const canWrite = role === "owner" || role === "manager" || role === "hr" || role === "accountant" || role === "technician";

  const deptLower = (profile?.department || "").toLowerCase().trim();
  return {
    role,
    loading,
    can,
    hasPermission,
    canAuthorTemplates,
    canWrite,
    isOwner: role === "owner",
    isManager: can("manager"),
    isHr: role === "hr" || deptLower === "hr" || deptLower.includes("human resource"),
    isAccountant: role === "accountant" || deptLower === "finance" || deptLower === "accounting" || deptLower.includes("account"),
    isEngineer: role === "engineer",
    isTechnician: can("technician"),
  };
}
