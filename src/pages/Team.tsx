import { useEffect, useState, useMemo } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useUserRole, type Role } from "@/hooks/useUserRole";
import { useIndustry } from "@/hooks/useIndustry";
import {
  FLEET_ROLE_TITLES,
  FLEET_ROLE_DESCRIPTIONS,
  getFriendlyInviteRoleTitle,
} from "@/core/permissions/usePermissions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { PageLoader } from "@/components/PageLoader";
import {
  UserPlus,
  Loader2,
  Shield,
  Trash2,
  Copy,
  Mail,
  Clock,
  Send,
  CheckCircle2,
  Building2,
  KeyRound,
  Check,
  Sparkles,
  ExternalLink,
  Eye,
  EyeOff,
  AlertCircle,
  Pencil,
  Briefcase,
  UserCheck,
} from "lucide-react";
import { toast } from "sonner";
import { formatDate, initials } from "@/lib/format";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { cn } from "@/lib/utils";
import {
  provisionTeamMemberWithPassword,
  validateDirectPassword,
  deleteTeamMemberAccount,
  deleteAllInvitedMembersAndAccounts,
  formatSafeErrorMessage,
  getLocalMemberPositions,
  saveLocalMemberPosition,
  updateMemberAccessAndPosition,
  linkExistingMemberByEmail,
  buildInviteLink,
  getRemovedTeamMembers,
  unmarkRemovedTeamMember,
} from "@/services/inviteService";

const getDefaultPositionForRole = (r: Role, isFleetMode = false): string => {
  if (r === "hr") return "HR Manager";
  if (r === "accountant") return isFleetMode ? "Fleet Financial Controller" : "Senior Accountant";
  if (r === "owner") return isFleetMode ? "Fleet Director / GM" : "Managing Director / Owner";
  if (r === "manager") return isFleetMode ? "Fleet Operations Manager" : "Operations Manager";
  if (r === "engineer") return isFleetMode ? "Workshop Superintendent" : "Lead Engineer";
  if (r === "viewer") return isFleetMode ? "Fleet Dispatcher" : "Operations Coordinator";
  return isFleetMode ? "Commercial Mechanic" : "Maintenance Technician";
};

const isAppRoleEnumError = (msg?: string | null) =>
  /invalid input value for enum app_role/i.test(msg || "");

const toDbSafeFallbackRole = (r: Role): "technician" | Role =>
  r === "hr" || r === "accountant" ? "technician" : r;

const resolveDisplayRole = (dbRole: Role, department?: string | null): Role => {
  if (dbRole === "owner" || dbRole === "manager" || dbRole === "hr" || dbRole === "accountant") {
    return dbRole;
  }
  const dept = (department || "").toLowerCase().trim();
  if (dept === "hr" || dept.includes("human resource")) return "hr";
  if (dept === "finance" || dept === "accounting" || dept.includes("account")) return "accountant";
  return dbRole;
};

const STANDARD_ROLES: Role[] = ["owner", "manager", "hr", "accountant", "engineer", "technician", "viewer"];
const FLEET_ROLES: Role[] = ["owner", "manager", "hr", "accountant", "engineer", "technician", "viewer"];

const STANDARD_ROLE_DESC: Record<Role, string> = {
  owner: "Full access incl. billing & member management.",
  manager: "Manage operations, work orders, inventory, and team.",
  hr: "Manage staff directory, driver registration & KYC, statutory leave, probation, and staff loans.",
  accountant: "Manage financial ledger, customer invoices, supplier bills, and audit statements.",
  engineer: "Author & approve checklist templates; manage maintenance plans.",
  technician: "Log services, fuel, complete work orders.",
  viewer: "Read-only access to operational data.",
};

export default function Team() {
  const { profile } = useAuth();
  const { isManager, isOwner } = useUserRole();
  const { isFleet, organisation } = useIndustry();
  const isFleetMode = isFleet || organisation?.industry_profile === "fleet_logistics";
  const [loading, setLoading] = useState(true);
  const [members, setMembers] = useState<any[]>([]);
  const [roles, setRoles] = useState<Record<string, Role[]>>({});
  const [invites, setInvites] = useState<any[]>([]);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [linkMemberOpen, setLinkMemberOpen] = useState(false);
  const [editMemberTarget, setEditMemberTarget] = useState<any | null>(null);
  const [revokeId, setRevokeId] = useState<string | null>(null);
  const [deleteMemberTarget, setDeleteMemberTarget] = useState<{ id: string; full_name?: string | null; email?: string | null } | null>(null);
  const [deleteAllConfirmOpen, setDeleteAllConfirmOpen] = useState(false);
  const [deletingMembers, setDeletingMembers] = useState(false);
  const [resendingEmailId, setResendingEmailId] = useState<string | null>(null);

  const getDepartmentForRole = (r: Role): string => {
    if (r === "hr") return isFleetMode ? "Human Resources & Administration" : "Human Resources";
    if (r === "accountant") return isFleetMode ? "Finance & Accounts" : "Finance & Accounting";
    if (r === "technician" || r === "engineer") {
      return isFleetMode ? "Workshop & Maintenance" : "Maintenance & Engineering";
    }
    if (r === "viewer") return isFleetMode ? "Fleet Operations & Dispatch" : "Production & Operations";
    if (r === "manager") return isFleetMode ? "Fleet Operations" : "Management & Leadership";
    if (r === "owner") return "Executive Management";
    return "Operations";
  };

  const load = async () => {
    if (!profile) return;
    setLoading(true);

    const fetchProfiles = async () => {
      const first = await (supabase as any)
        .from("profiles")
        .select("id, full_name, phone, department, position, created_at")
        .eq("organisation_id", profile.organisation_id)
        .order("created_at");
      if (!first.error) return first.data as any[] | null;
      const fallback = await supabase
        .from("profiles")
        .select("id, full_name, phone, department, created_at")
        .eq("organisation_id", profile.organisation_id)
        .order("created_at");
      return (fallback.data as any[] | null) ?? [];
    };

    const [m, { data: r }, { data: inv }] = await Promise.all([
      fetchProfiles(),
      supabase
        .from("user_roles")
        .select("user_id, role")
        .eq("organisation_id", profile.organisation_id),
      supabase
        .from("org_invites")
        .select("*")
        .eq("organisation_id", profile.organisation_id)
        .order("created_at", { ascending: false }),
    ]);

    const allInvites = inv ?? [];
    const localPositions = getLocalMemberPositions(profile.organisation_id);
    const removedCache = getRemovedTeamMembers(profile.organisation_id);
    const removedIdSet = new Set(removedCache.ids);
    const removedEmailSet = new Set(removedCache.emails);
    const deptByAcceptedUser: Record<string, string> = {};
    const emailByAcceptedUser: Record<string, string> = {};
    const posByAcceptedUser: Record<string, string> = {};
    allInvites.forEach((row: any) => {
      if (row.accepted_by) {
        if (row.department && !deptByAcceptedUser[row.accepted_by]) {
          deptByAcceptedUser[row.accepted_by] = row.department;
        }
        if (row.email && !emailByAcceptedUser[row.accepted_by]) {
          emailByAcceptedUser[row.accepted_by] = row.email;
        }
        if (row.position && !posByAcceptedUser[row.accepted_by]) {
          posByAcceptedUser[row.accepted_by] = row.position;
        }
      }
    });

    const byUser: Record<string, Role[]> = {};
    (r ?? []).forEach((row: any) => {
      (byUser[row.user_id] ||= []).push(row.role as Role);
    });

    const profileIds = new Set<string>();
    const knownEmails = new Set<string>();
    const activeMembers = (m ?? [])
      .filter((member: any) => {
        if (member.id === profile.id) return true;
        const hasRole = Boolean(byUser[member.id]?.length);
        if (hasRole) return true;
        const emailLower = (emailByAcceptedUser[member.id] || "").toLowerCase();
        // Hide stale profiles whose user_roles & org_invites were removed by GM
        if (removedIdSet.has(member.id) || (emailLower && removedEmailSet.has(emailLower))) {
          return false;
        }
        return true;
      })
      .map((member: any) => {
        profileIds.add(member.id);
        const emailLower = (emailByAcceptedUser[member.id] || "").toLowerCase();
        if (emailLower) knownEmails.add(emailLower);
        const resolvedDept = member.department || deptByAcceptedUser[member.id] || null;
        const resolvedPos =
          member.position ||
          localPositions[member.id] ||
          (emailLower ? localPositions[emailLower] : "") ||
          posByAcceptedUser[member.id] ||
          null;
        return {
          ...member,
          department: resolvedDept,
          position: resolvedPos,
          email: emailByAcceptedUser[member.id] || null,
          hasRoleRecord: Boolean(byUser[member.id]?.length),
        };
      });

    // Ensure accepted invites (and direct-created invites that already have accepted_by set
    // while awaiting first login) appear cleanly in Members so GM never sees only 1 member
    allInvites.forEach((row: any) => {
      const isDirectLinkedPending = row.status === "pending" && Boolean(row.accepted_by);
      if (row.status !== "accepted" && !isDirectLinkedPending) return;
      const emailLower = String(row.email || "").trim().toLowerCase();
      const rowKey = row.accepted_by || `inv_${row.id}`;
      if (row.accepted_by && profileIds.has(row.accepted_by)) return;
      if (emailLower && knownEmails.has(emailLower)) return;

      profileIds.add(rowKey);
      if (emailLower) knownEmails.add(emailLower);
      activeMembers.push({
        id: rowKey,
        inviteRowId: row.id,
        full_name: row.accepted_by_name || String(row.email || "Team Member").split("@")[0],
        phone: null,
        department: row.department || null,
        position:
          row.position ||
          (row.accepted_by ? localPositions[row.accepted_by] : "") ||
          (emailLower ? localPositions[emailLower] : "") ||
          null,
        email: row.email || null,
        created_at: row.accepted_at || row.created_at,
        hasRoleRecord: Boolean(row.accepted_by && byUser[row.accepted_by]?.length),
        pendingProfileSync: true,
      });
      if (!byUser[rowKey]?.length && row.role) {
        byUser[rowKey] = [row.role as Role];
      }
    });

    setMembers(activeMembers);
    setRoles(byUser);
    setInvites(allInvites.filter((row: any) => row.status === "pending"));
    setLoading(false);
  };
  useEffect(() => {
    load();
  }, [profile]);

  const updateRole = async (member: any, newRole: Role) => {
    if (!profile?.organisation_id) return;
    const targetDept = getDepartmentForRole(newRole);
    const prevPrimary = resolveDisplayRole(((roles[member.id] ?? [])[0] ?? "viewer") as Role, member.department);
    const prevDefaultPos = getDefaultPositionForRole(prevPrimary, isFleetMode);
    const nextPosition =
      !member.position || member.position === prevDefaultPos
        ? getDefaultPositionForRole(newRole, isFleetMode)
        : member.position;

    const res = await updateMemberAccessAndPosition({
      organisationId: profile.organisation_id,
      userId: member.id,
      role: newRole,
      fallbackRole: toDbSafeFallbackRole(newRole),
      department: targetDept,
      position: nextPosition,
      email: member.email,
      fullName: member.full_name,
    });

    if (!res.success) {
      return toast.error(res.error || "Could not update member access.");
    }

    toast.success(`Access updated to ${nextPosition} (${targetDept}). Ask member to refresh if already signed in.`);
    load();
  };

  const handleSaveMemberEdit = async (payload: {
    userId: string;
    role: Role;
    department: string;
    position: string;
    email?: string | null;
    fullName?: string | null;
  }) => {
    if (!profile?.organisation_id) return false;
    const res = await updateMemberAccessAndPosition({
      organisationId: profile.organisation_id,
      userId: payload.userId,
      role: payload.role,
      fallbackRole: toDbSafeFallbackRole(payload.role),
      department: payload.department,
      position: payload.position,
      email: payload.email,
      fullName: payload.fullName,
    });
    if (!res.success) {
      toast.error(res.error || "Failed to update member position & access.");
      return false;
    }
    toast.success(`Updated ${payload.fullName || "member"}: ${payload.position || getRoleTitle(payload.role)} (${payload.department})`);
    setEditMemberTarget(null);
    load();
    return true;
  };

  const revokeInvite = async () => {
    if (!revokeId) return;
    const invToDelete = invites.find((i) => i.id === revokeId);
    const { error } = await supabase
      .from("org_invites")
      .delete()
      .eq("id", revokeId);
    if (error) return toast.error(formatSafeErrorMessage(error, "Failed to delete invite"));
    if (invToDelete?.token && typeof window !== "undefined") {
      try {
        const raw = localStorage.getItem("mc_cached_org_invites");
        if (raw) {
          const map = JSON.parse(raw);
          delete map[invToDelete.token];
          localStorage.setItem("mc_cached_org_invites", JSON.stringify(map));
        }
      } catch {
        // ignore cache cleanup error
      }
    }
    toast.success("Invite deleted");
    setRevokeId(null);
    load();
  };

  const handleDeleteMember = async () => {
    if (!profile?.organisation_id || !deleteMemberTarget) return;
    setDeletingMembers(true);
    const res = await deleteTeamMemberAccount(
      profile.organisation_id,
      deleteMemberTarget.id,
      deleteMemberTarget.email,
      (deleteMemberTarget as any).inviteRowId,
    );
    setDeletingMembers(false);
    if (!res.success) {
      return toast.error(res.error || "Could not delete team member");
    }
    toast.success(`Removed ${deleteMemberTarget.full_name || "member"} and their account.`);
    setDeleteMemberTarget(null);
    load();
  };

  const handleDeleteAllInvitedMembers = async () => {
    if (!profile?.organisation_id) return;
    const deletableMembers = members.filter((m) => {
      const userRoles = roles[m.id] ?? [];
      const primary = resolveDisplayRole((userRoles[0] ?? "viewer") as Role, m.department);
      return m.id !== profile.id && primary !== "owner";
    });
    const deletableIds = deletableMembers.map((m) => m.id);
    const deletableEmails = [
      ...deletableMembers.map((m) => m.email).filter(Boolean),
      ...invites.map((inv) => inv.email).filter(Boolean),
    ] as string[];

    setDeletingMembers(true);
    const res = await deleteAllInvitedMembersAndAccounts(
      profile.organisation_id,
      profile.id,
      deletableIds,
      deletableEmails,
    );
    setDeletingMembers(false);
    if (!res.success) {
      return toast.error(res.error || "Could not delete invited members");
    }
    toast.success("All invited members, pending invites, and associated accounts have been deleted.");
    setDeleteAllConfirmOpen(false);
    load();
  };

  const resendInviteEmail = async (inv: any) => {
    setResendingEmailId(inv.id);
    try {
      const appOrigin = window.location.origin;
      const effectiveRole = resolveDisplayRole(inv.role as Role, inv.department);
      let { data, error } = await supabase.functions.invoke("invite-team-member", {
        body: {
          email: inv.email,
          role: effectiveRole,
          department: inv.department,
          origin: appOrigin,
        },
      });
      if (
        (error || !data?.success) &&
        (effectiveRole === "hr" || effectiveRole === "accountant")
      ) {
        const retryRes = await supabase.functions.invoke("invite-team-member", {
          body: {
            email: inv.email,
            role: toDbSafeFallbackRole(effectiveRole),
            effective_role: effectiveRole,
            department: inv.department,
            origin: appOrigin,
          },
        });
        if (!retryRes.error && retryRes.data?.success) {
          data = retryRes.data;
          error = null;
        }
      }

      if (error) throw error;
      if (data?.emailSent) {
        toast.success(`Automated invitation email sent to ${inv.email}!`);
      } else if (data?.warning) {
        toast.info(data.warning);
      } else {
        toast.success(`Invite refreshed for ${inv.email}`);
      }
    } catch (err: any) {
      console.warn("Resend email failed:", err);
      toast.error(err.message || "Failed to trigger email invite");
    } finally {
      setResendingEmailId(null);
      load();
    }
  };

  const availableRoles = isFleetMode ? FLEET_ROLES : STANDARD_ROLES;

  const getRoleTitle = (r: Role) => {
    if (isFleetMode && FLEET_ROLE_TITLES[r]) return FLEET_ROLE_TITLES[r];
    return r.charAt(0).toUpperCase() + r.slice(1);
  };

  const getRoleDesc = (r: Role) => {
    if (isFleetMode && FLEET_ROLE_DESCRIPTIONS[r]) return FLEET_ROLE_DESCRIPTIONS[r];
    return STANDARD_ROLE_DESC[r] || "";
  };

  if (loading) return <PageLoader />;

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">
              {isFleetMode ? "Fleet Team & Operations Roles" : "Team & roles"}
            </h1>
            {isFleetMode && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 border border-emerald-500/20">
                Fleet & Logistics
              </span>
            )}
          </div>
          <p className="text-sm text-muted-foreground mt-0.5">
            {isFleetMode
              ? "Manage transport dispatchers, workshop superintendents, commercial mechanics, tyre specialists, and controllers."
              : "Invite mechanics, managers, and viewers to your organisation."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isManager &&
            (invites.length > 0 ||
              members.some((m) => {
                const userRoles = roles[m.id] ?? [];
                const primary = resolveDisplayRole((userRoles[0] ?? "viewer") as Role, m.department);
                return m.id !== profile?.id && primary !== "owner";
              })) && (
              <Button
                variant="outline"
                onClick={() => setDeleteAllConfirmOpen(true)}
                disabled={deletingMembers}
                className="text-destructive border-destructive/30 hover:bg-destructive/10 hover:text-destructive"
              >
                <Trash2 className="mr-2 h-4 w-4" />
                Delete All Invited Members
              </Button>
            )}
          {isManager && (
            <>
              <Button variant="outline" onClick={() => setLinkMemberOpen(true)}>
                <UserCheck className="mr-2 h-4 w-4" /> Link Existing Email
              </Button>
              <Button onClick={() => setInviteOpen(true)}>
                <UserPlus className="mr-2 h-4 w-4" /> Invite member
              </Button>
            </>
          )}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {availableRoles.map((r) => (
          <div key={r} className="rounded-xl border border-border bg-card p-4 hover:border-primary/40 transition-colors">
            <div className="flex items-center gap-2">
              <Shield className="h-4 w-4 text-primary shrink-0" />
              <span className="font-semibold text-sm">{getRoleTitle(r)}</span>
            </div>
            <p className="mt-1.5 text-xs text-muted-foreground leading-relaxed">{getRoleDesc(r)}</p>
          </div>
        ))}
      </div>

      {invites.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-border bg-card">
          <div className="border-b border-border px-5 py-3">
            <h2 className="font-semibold">Pending invites</h2>
          </div>
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-5 py-3 font-medium">Email</th>
                <th className="px-5 py-3 font-medium">Position &amp; Role</th>
                <th className="px-5 py-3 font-medium">Expires</th>
                <th className="px-5 py-3 font-medium">Actions</th>
                <th className="px-5 py-3"></th>
              </tr>
            </thead>
            <tbody>
              {invites.map((inv) => {
                const expired = new Date(inv.expires_at) < new Date();
                const isResending = resendingEmailId === inv.id;
                const localPositions = profile?.organisation_id ? getLocalMemberPositions(profile.organisation_id) : {};
                const invPos = inv.position || localPositions[String(inv.email || "").toLowerCase()] || "";
                const displayInvRole = resolveDisplayRole(inv.role as Role, inv.department);
                const friendlyLabel = getFriendlyInviteRoleTitle(
                  displayInvRole,
                  inv.department,
                  invPos,
                  isFleetMode,
                );
                const link = buildInviteLink(window.location.origin, inv.token, {
                  role: displayInvRole,
                  department: inv.department || getDepartmentForRole(displayInvRole),
                  position: invPos || friendlyLabel,
                });
                return (
                  <tr key={inv.id} className="border-t border-border">
                    <td className="px-5 py-3">
                      <Mail className="mr-1 inline h-3.5 w-3.5 text-muted-foreground" />
                      {inv.email}
                    </td>
                    <td className="px-5 py-3">
                      <div className="flex flex-col">
                        <span className="font-semibold text-xs text-foreground">{friendlyLabel}</span>
                        {inv.department && (
                          <span className="text-[11px] text-muted-foreground">{inv.department}</span>
                        )}
                      </div>
                    </td>
                    <td className="px-5 py-3 text-muted-foreground">
                      <Clock className="mr-1 inline h-3 w-3" />
                      {expired ? (
                        <span className="text-destructive">Expired</span>
                      ) : (
                        formatDate(inv.expires_at)
                      )}
                    </td>
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-1.5">
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={isResending || expired}
                          onClick={() => resendInviteEmail(inv)}
                          title="Trigger automated invitation email"
                        >
                          {isResending ? (
                            <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Send className="mr-1 h-3.5 w-3.5 text-primary" />
                          )}
                          Resend email
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            navigator.clipboard.writeText(link);
                            toast.success("Invite link copied");
                          }}
                          title="Copy direct invite link"
                        >
                          <Copy className="mr-1 h-3.5 w-3.5" /> Copy link
                        </Button>
                      </div>
                    </td>
                    <td className="px-5 py-3 text-right">
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => setRevokeId(inv.id)}
                      >
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="border-b border-border px-5 py-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Members ({members.length})</h2>
          {isManager && (
            <span className="text-xs text-muted-foreground">
              Click a member&apos;s Position or the edit icon to change Position, Department &amp; Role
            </span>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-5 py-3 font-medium">Name</th>
                <th className="px-5 py-3 font-medium">Position / Title</th>
                <th className="px-5 py-3 font-medium">Department</th>
                <th className="px-5 py-3 font-medium">Role</th>
                <th className="px-5 py-3 font-medium">Contact</th>
                <th className="px-5 py-3 font-medium">Joined</th>
                {isManager && <th className="px-5 py-3 text-right font-medium">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {members.map((m) => {
                const userRoles = roles[m.id] ?? [];
                const primary = resolveDisplayRole((userRoles[0] ?? "viewer") as Role, m.department);
                const canDelete =
                  isManager &&
                  m.id !== profile?.id &&
                  (isOwner || primary !== "owner");
                const canEditAccess =
                  isManager &&
                  (m.id === profile?.id || isOwner || primary !== "owner");
                const effectivePosition = m.position || getDefaultPositionForRole(primary, isFleetMode);
                return (
                  <tr key={m.id} className="border-t border-border">
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-2">
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary-soft text-xs font-semibold text-primary">
                          {initials(m.full_name)}
                        </div>
                        <div className="min-w-0">
                          <div className="font-medium truncate">{m.full_name ?? "—"}</div>
                          {m.email && (
                            <div className="text-[11px] text-muted-foreground truncate">{m.email}</div>
                          )}
                          {m.hasRoleRecord === false && (
                            <span className="inline-block mt-0.5 text-[10px] rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 px-1.5 py-0.5">
                              Role sync needed
                            </span>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-5 py-3">
                      {canEditAccess ? (
                        <button
                          type="button"
                          onClick={() => setEditMemberTarget({ ...m, resolvedRole: primary, effectivePosition })}
                          className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/40 hover:bg-muted px-2.5 py-1 text-xs font-medium text-foreground transition-colors cursor-pointer"
                          title="Edit position, department & access role"
                        >
                          <Briefcase className="h-3 w-3 text-primary shrink-0" />
                          <span>{effectivePosition}</span>
                          <Pencil className="h-3 w-3 text-muted-foreground shrink-0" />
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
                          <Briefcase className="h-3 w-3 text-muted-foreground" />
                          {effectivePosition}
                        </span>
                      )}
                    </td>
                    <td className="px-5 py-3">
                      <span className="capitalize inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-muted/60 text-foreground border border-border">
                        {m.department || "Operations"}
                      </span>
                    </td>
                    <td className="px-5 py-3">
                      {canDelete ? (
                        <select
                          value={primary}
                          onChange={(e) => updateRole(m, e.target.value as Role)}
                          className="h-8 rounded-md border border-input bg-background px-2 text-xs"
                        >
                          {availableRoles.map((r) => (
                            <option key={r} value={r}>
                              {getRoleTitle(r)}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="font-medium text-xs">{getRoleTitle(primary)}</span>
                      )}
                    </td>
                    <td className="px-5 py-3 text-muted-foreground text-xs font-mono">
                      {m.phone || m.email || "—"}
                    </td>
                    <td className="px-5 py-3 text-muted-foreground">
                      {formatDate(m.created_at)}
                    </td>
                    {isManager && (
                      <td className="px-5 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          {canEditAccess && (
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => setEditMemberTarget({ ...m, resolvedRole: primary, effectivePosition })}
                              title="Edit position, department & role"
                            >
                              <Pencil className="h-4 w-4 text-primary" />
                            </Button>
                          )}
                          {canDelete && (
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => setDeleteMemberTarget(m)}
                              title="Delete member and account"
                              disabled={deletingMembers}
                            >
                              <Trash2 className="h-4 w-4 text-destructive" />
                            </Button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <InviteDialog
        open={inviteOpen}
        onOpenChange={setInviteOpen}
        onCreated={load}
        isFleetMode={isFleetMode}
      />
      <EditMemberDialog
        member={editMemberTarget}
        onOpenChange={(v) => !v && setEditMemberTarget(null)}
        onSave={handleSaveMemberEdit}
        isFleetMode={isFleetMode}
        isSelf={editMemberTarget?.id === profile?.id}
      />
      <LinkExistingMemberDialog
        open={linkMemberOpen}
        onOpenChange={setLinkMemberOpen}
        onLinked={load}
        isFleetMode={isFleetMode}
        getDepartmentForRole={getDepartmentForRole}
      />
      <ConfirmDialog
        open={!!revokeId}
        onOpenChange={(v) => !v && setRevokeId(null)}
        title="Delete this invite?"
        description="The invite link will be deleted and stop working immediately."
        confirmLabel="Delete invite"
        confirmVariant="destructive"
        onConfirm={async () => {
          await revokeInvite();
        }}
      />
      <ConfirmDialog
        open={!!deleteMemberTarget}
        onOpenChange={(v) => !v && setDeleteMemberTarget(null)}
        title={`Delete ${deleteMemberTarget?.full_name || "member"} & account?`}
        description="This removes the member's role, profile, invites, and deletes their login account so the email can be freshly re-invited if needed."
        confirmLabel="Delete member & account"
        confirmVariant="destructive"
        onConfirm={handleDeleteMember}
      />
      <ConfirmDialog
        open={deleteAllConfirmOpen}
        onOpenChange={setDeleteAllConfirmOpen}
        title="Delete all invited members & accounts?"
        description="This will remove all invited non-owner members, pending/accepted invites, and their user accounts from this organisation. Your owner/admin account remains untouched."
        confirmLabel="Delete all invited members"
        confirmVariant="destructive"
        onConfirm={handleDeleteAllInvitedMembers}
      />
    </div>
  );
}

function InviteDialog({
  open,
  onOpenChange,
  onCreated,
  isFleetMode = false,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onCreated: () => void;
  isFleetMode?: boolean;
}) {
  const { profile, organisation } = useAuth();
  const initialDefaultRole: Role = isFleetMode ? "viewer" : "technician";
  const initialDefaultDept = isFleetMode ? "Fleet Operations & Dispatch" : "Maintenance & Engineering";
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [position, setPosition] = useState(getDefaultPositionForRole(initialDefaultRole, isFleetMode));
  const [positionTouched, setPositionTouched] = useState(false);
  const [role, setRole] = useState<Role>(initialDefaultRole);
  const [department, setDepartment] = useState(initialDefaultDept);
  const generateTempPassword = () => {
    const num = Math.floor(1000 + Math.random() * 9000);
    return `Fleet#${num}Km`;
  };
  const [provisionMode, setProvisionMode] = useState<"direct_password" | "invite_link">("direct_password");
  const [initialPassword, setInitialPassword] = useState(() => generateTempPassword());
  const [showInitialPassword, setShowInitialPassword] = useState(true);
  const [directError, setDirectError] = useState<string | null>(null);
  const [directBackupLink, setDirectBackupLink] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [createdResult, setCreatedResult] = useState<{
    directCreated?: boolean;
    emailConfirmed?: boolean;
    email: string;
    password?: string;
    role: string;
    department?: string;
    position?: string;
    fullName?: string;
    inviteLink?: string;
    organisationName?: string;
    warning?: string;
  } | null>(null);
  const [emailDispatched, setEmailDispatched] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [copiedSummary, setCopiedSummary] = useState(false);

  const passwordCheck = validateDirectPassword(initialPassword);

  const reset = () => {
    setFullName("");
    setEmail("");
    setRole(initialDefaultRole);
    setPosition(getDefaultPositionForRole(initialDefaultRole, isFleetMode));
    setPositionTouched(false);
    setDepartment(initialDefaultDept);
    setProvisionMode("direct_password");
    setInitialPassword(generateTempPassword());
    setShowInitialPassword(true);
    setDirectError(null);
    setDirectBackupLink(null);
    setCreatedResult(null);
    setEmailDispatched(false);
    setStatusMessage(null);
    setCopiedSummary(false);
  };

  const handleRoleChange = (newRole: Role) => {
    setRole(newRole);
    if (!positionTouched || !position.trim()) {
      setPosition(getDefaultPositionForRole(newRole, isFleetMode));
    }
    if (newRole === "hr") {
      setDepartment(isFleetMode ? "Human Resources & Administration" : "Human Resources");
    } else if (newRole === "accountant") {
      setDepartment(isFleetMode ? "Finance & Accounts" : "Finance & Accounting");
    } else if (newRole === "technician" || newRole === "engineer") {
      setDepartment(isFleetMode ? "Workshop & Maintenance" : "Maintenance & Engineering");
    } else if (newRole === "viewer") {
      setDepartment(isFleetMode ? "Fleet Operations & Dispatch" : "Production & Operations");
    } else if (newRole === "manager") {
      setDepartment(isFleetMode ? "Executive Management" : "Management & Leadership");
    }
  };

  const handleDepartmentChange = (nextDept: string) => {
    setDepartment(nextDept);
    const lower = nextDept.toLowerCase();
    if (lower.includes("human resource") || lower === "hr") {
      setRole("hr");
      if (!positionTouched) setPosition("HR Manager");
    } else if (lower.includes("finance") || lower.includes("account")) {
      setRole("accountant");
      if (!positionTouched) setPosition(isFleetMode ? "Fleet Financial Controller" : "Senior Accountant");
    } else if (lower.includes("fuel")) {
      setRole("viewer");
      if (!positionTouched) setPosition("Fuel Requisition Officer");
    } else if (lower.includes("dispatch") || lower.includes("fleet operation")) {
      if (role !== "manager") setRole("viewer");
      if (!positionTouched) setPosition("Fleet Dispatcher");
    } else if (lower.includes("workshop") || lower.includes("maintenance")) {
      if (role !== "engineer" && role !== "technician") setRole("technician");
      if (!positionTouched) setPosition(role === "engineer" ? "Workshop Superintendent" : "Commercial Mechanic");
    } else if (lower.includes("stores") || lower.includes("spare part")) {
      if (role !== "manager") setRole("technician");
      if (!positionTouched) setPosition("Stores & Spares Controller");
    } else if (lower.includes("procurement") || lower.includes("sourcing")) {
      if (role !== "manager") setRole("engineer");
      if (!positionTouched) setPosition("Procurement Officer");
    } else if (lower.includes("safety") || lower.includes("journey")) {
      if (role !== "manager") setRole("engineer");
      if (!positionTouched) setPosition("Safety & Journey Officer");
    } else if (lower.includes("executive") || lower.includes("management")) {
      setRole("manager");
      if (!positionTouched) setPosition(isFleetMode ? "Fleet Operations Manager" : "Operations Manager");
    }
  };

  const create = async () => {
    if (!profile) return;
    if (!email.trim() || !email.includes("@"))
      return toast.error("Enter a valid email address");

    setDirectError(null);
    setDirectBackupLink(null);

    if (provisionMode === "direct_password" && !passwordCheck.valid) {
      const msg = passwordCheck.error || "Initial password must be at least 6 characters";
      setDirectError(msg);
      return toast.error(msg);
    }

    setSubmitting(true);
    setStatusMessage(null);

    const normalizedEmail = email.trim().toLowerCase();
    const appOrigin = window.location.origin;
    const orgName = organisation?.name || "the organisation";

    const effectivePosition = position.trim() || getDefaultPositionForRole(role, isFleetMode);
    if (profile.organisation_id && effectivePosition) {
      saveLocalMemberPosition(profile.organisation_id, normalizedEmail, effectivePosition);
    }

    if (provisionMode === "direct_password") {
      try {
        const res = await provisionTeamMemberWithPassword({
          email: normalizedEmail,
          password: initialPassword,
          role,
          department,
          position: effectivePosition,
          fullName: fullName.trim() || normalizedEmail.split("@")[0],
          origin: appOrigin,
          fallbackRole: toDbSafeFallbackRole(role),
          organisationId: profile.organisation_id || undefined,
          organisationName: orgName,
          invitedBy: profile.id,
        });

        if (!res.success || !res.directCreated) {
          const errMsg = res.error || "Failed to create account with Direct Password.";
          setDirectError(errMsg);
          setDirectBackupLink(res.inviteLink || null);
          toast.error(errMsg);
          setSubmitting(false);
          onCreated();
          return;
        }

        setCreatedResult({
          directCreated: true,
          emailConfirmed: res.emailConfirmed,
          email: res.email,
          password: res.password,
          role: res.role,
          department: res.department,
          position: res.position || effectivePosition,
          fullName: res.fullName,
          inviteLink: res.inviteLink,
          organisationName: res.organisationName || orgName,
          warning: res.warning,
        });
        if (res.warning) {
          toast.info(res.warning);
        } else {
          toast.success(`Account created directly for ${res.email}!`);
        }
        setSubmitting(false);
        onCreated();
        return;
      } catch (err: any) {
        const msg = formatSafeErrorMessage(err, "Failed to create direct password account.");
        setDirectError(msg);
        toast.error(msg);
        setSubmitting(false);
        return;
      }
    }

    try {
      const payload: any = {
        email: normalizedEmail,
        role,
        department,
        position: effectivePosition,
        full_name: fullName.trim() || normalizedEmail.split("@")[0],
        origin: appOrigin,
      };

      let { data, error: fnError } = await supabase.functions.invoke("invite-team-member", {
        body: payload,
      });

      // If the live DB enum app_role hasn't added 'hr'/'accountant' yet, retry with DB-safe role while preserving department
      if (
        (fnError || !data?.success) &&
        (role === "hr" || role === "accountant") &&
        (isAppRoleEnumError(data?.error) || isAppRoleEnumError(fnError?.message) || fnError)
      ) {
        const retryRes = await supabase.functions.invoke("invite-team-member", {
          body: {
            ...payload,
            role: toDbSafeFallbackRole(role),
            effective_role: role,
          },
        });
        if (!retryRes.error && retryRes.data?.success) {
          data = retryRes.data;
          fnError = null;
        }
      }

      if (!fnError && data?.success) {
        if (profile.organisation_id) {
          unmarkRemovedTeamMember(profile.organisation_id, null, normalizedEmail);
        }
        const enrichedInviteLink = data.token
          ? buildInviteLink(appOrigin, data.token, { role, department, position: effectivePosition })
          : data.inviteLink;
        setCreatedResult({
          directCreated: false,
          email: normalizedEmail,
          role,
          department,
          position: effectivePosition,
          inviteLink: enrichedInviteLink,
          organisationName: data.organisationName || orgName,
        });
        if (data.token) {
          try {
            const cachedRaw = localStorage.getItem("mc_cached_org_invites") || "{}";
            const cachedMap = JSON.parse(cachedRaw);
            cachedMap[data.token] = {
              organisation_name: data.organisationName || orgName,
              organisation_id: profile.organisation_id,
              email: normalizedEmail,
              role,
              department,
              position: effectivePosition,
              status: "pending",
              expires_at: new Date(Date.now() + 7 * 86400000).toISOString(),
            };
            localStorage.setItem("mc_cached_org_invites", JSON.stringify(cachedMap));
          } catch {
            // Ignore local cache write failures
          }
        }
        setEmailDispatched(Boolean(data.emailSent));
        setStatusMessage(data.message || "Invite link ready");
        if (data.emailSent) {
          toast.success(`Automated invitation email sent to ${normalizedEmail}!`);
        } else {
          toast.success("Invite link generated");
        }
      } else {
        throw new Error(formatSafeErrorMessage(data?.error ?? fnError, "Edge function invocation error"));
      }
    } catch (e: any) {
      console.warn("Fallback to direct org_invites table insert:", e);
      const insertObj: any = {
        organisation_id: profile.organisation_id,
        email: normalizedEmail,
        role,
        department,
        ...(effectivePosition ? { position: effectivePosition } : {}),
        invited_by: profile.id,
      };
      let { data, error } = await supabase
        .from("org_invites")
        .insert(insertObj)
        .select("token")
        .single();

      if (error && effectivePosition && error.message?.toLowerCase().includes("position")) {
        delete insertObj.position;
        const resPos = await supabase
          .from("org_invites")
          .insert(insertObj)
          .select("token")
          .single();
        data = resPos.data;
        error = resPos.error;
      }

      if (error && isAppRoleEnumError(error.message) && (role === "hr" || role === "accountant")) {
        insertObj.role = toDbSafeFallbackRole(role);
        const resRetry = await supabase
          .from("org_invites")
          .insert(insertObj)
          .select("token")
          .single();
        data = resRetry.data;
        error = resRetry.error;
      }

      if (error && error.message?.toLowerCase().includes("department")) {
        delete insertObj.department;
        const res2 = await supabase
          .from("org_invites")
          .insert(insertObj)
          .select("token")
          .single();
        data = res2.data;
        error = res2.error;
      }

      if (error) {
        setSubmitting(false);
        return toast.error(formatSafeErrorMessage(error, "Could not create team invite. Please check your permissions and try again."));
      }

      if (profile.organisation_id) {
        unmarkRemovedTeamMember(profile.organisation_id, null, normalizedEmail);
      }
      const fallbackLink = buildInviteLink(appOrigin, data.token, {
        role,
        department,
        position: effectivePosition,
      });
      try {
        const cachedRaw = localStorage.getItem("mc_cached_org_invites") || "{}";
        const cachedMap = JSON.parse(cachedRaw);
        cachedMap[data.token] = {
          organisation_name: orgName,
          organisation_id: profile.organisation_id,
          email: normalizedEmail,
          role,
          department,
          position: effectivePosition,
          status: "pending",
          expires_at: new Date(Date.now() + 7 * 86400000).toISOString(),
        };
        localStorage.setItem("mc_cached_org_invites", JSON.stringify(cachedMap));
      } catch {
        // Ignore local cache write failures
      }

      setCreatedResult({
        directCreated: false,
        email: normalizedEmail,
        role,
        department,
        position: effectivePosition,
        inviteLink: fallbackLink,
        organisationName: orgName,
      });
      setEmailDispatched(false);
      setStatusMessage("Invite link created! Share the link below directly with your team member.");
      toast.success("Invite link generated");
    }

    setSubmitting(false);
    onCreated();
  };

  const copyWhatsAppCredentials = () => {
    if (!createdResult) return;
    const loginUrl = `${window.location.origin}/login`;
    const msg = `Hello ${createdResult.fullName || "there"},\n\nYour MachineCare account for ${createdResult.organisationName || "our organization"} is ready!\n\nLogin Portal: ${loginUrl}\nEmail: ${createdResult.email}\nTemporary Password: ${createdResult.password}\nPosition: ${createdResult.position || createdResult.role}\nDepartment: ${createdResult.department || "General"}\n\nPlease log in and update your permanent password on first sign-in.`;

    navigator.clipboard.writeText(msg);
    setCopiedSummary(true);
    toast.success("Account credentials copied for WhatsApp / SMS!");
    setTimeout(() => setCopiedSummary(false), 3000);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) reset();
        onOpenChange(v);
      }}
    >
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <UserPlus className="h-5 w-5 text-primary" />
            <span>Add / Invite Team Member</span>
          </DialogTitle>
        </DialogHeader>

        {createdResult ? (
          <div className="space-y-4 pt-1">
            {createdResult.directCreated ? (
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 space-y-3 text-emerald-950 dark:text-emerald-100">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-600 text-white font-bold">
                    <Check className="h-4 w-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-foreground">User Account Created & Ready!</h3>
                    <p className="text-xs text-muted-foreground">
                      This user can log in immediately. They will be prompted to set their personal password upon first login.
                    </p>
                  </div>
                </div>

                <div className="rounded-lg bg-background border border-border p-3 space-y-2 text-xs font-mono">
                  <div className="flex justify-between items-center py-0.5 border-b border-border/50">
                    <span className="text-muted-foreground font-sans">Full Name:</span>
                    <span className="font-semibold text-foreground">{createdResult.fullName || "—"}</span>
                  </div>
                  <div className="flex justify-between items-center py-0.5 border-b border-border/50">
                    <span className="text-muted-foreground font-sans">Email:</span>
                    <span className="font-semibold text-foreground">{createdResult.email}</span>
                  </div>
                  <div className="flex justify-between items-center py-0.5 border-b border-border/50">
                    <span className="text-muted-foreground font-sans">Temporary Password:</span>
                    <span className="font-bold text-primary bg-primary/10 px-2 py-0.5 rounded">
                      {createdResult.password}
                    </span>
                  </div>
                  {createdResult.position && (
                    <div className="flex justify-between items-center py-0.5 border-b border-border/50">
                      <span className="text-muted-foreground font-sans">Position / Title:</span>
                      <span className="font-semibold text-foreground">{createdResult.position}</span>
                    </div>
                  )}
                  <div className="flex justify-between items-center py-0.5 border-b border-border/50">
                    <span className="text-muted-foreground font-sans">Assigned Role:</span>
                    <span className="font-semibold text-foreground capitalize">{createdResult.role}</span>
                  </div>
                  <div className="flex justify-between items-center py-0.5">
                    <span className="text-muted-foreground font-sans">Department:</span>
                    <span className="font-semibold text-foreground">{createdResult.department || "Operations"}</span>
                  </div>
                </div>

                <Button
                  type="button"
                  onClick={copyWhatsAppCredentials}
                  className="w-full gap-2 font-semibold shadow-xs cursor-pointer"
                  style={{ background: "var(--gradient-primary)" }}
                >
                  {copiedSummary ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                  {copiedSummary ? "Credentials Copied!" : "Copy Details for WhatsApp / SMS"}
                </Button>

                <div className="rounded-lg border border-border bg-background/80 p-3 space-y-1 text-[11px] text-muted-foreground">
                  <div className="font-semibold text-foreground">Steps for Member Sign-In &amp; Testing:</div>
                  <ol className="list-decimal list-inside space-y-0.5">
                    {createdResult.emailConfirmed === false && (
                      <li className="text-amber-700 dark:text-amber-300 font-medium">
                        Ask {createdResult.email} to click the one-time verification link in their email Inbox/Spam first (required on other devices/Incognito until the Edge Function is deployed).
                      </li>
                    )}
                    <li>Open <span className="font-mono text-foreground">{window.location.origin}/login</span>.</li>
                    <li>Enter email <span className="font-mono text-foreground">{createdResult.email}</span> and temporary password <span className="font-mono text-foreground">{createdResult.password}</span>.</li>
                    <li>Click Login to access their assigned {createdResult.department || "department"} workspace.</li>
                  </ol>
                </div>

                {createdResult.warning && (
                  <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 space-y-2 text-[11px] text-amber-900 dark:text-amber-200">
                    <div>{createdResult.warning}</div>
                    {createdResult.inviteLink && (
                      <div className="flex items-center gap-1.5">
                        <Input value={createdResult.inviteLink} readOnly className="h-7 bg-background text-[11px] font-mono text-foreground" />
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-[11px] shrink-0"
                          onClick={() => {
                            navigator.clipboard.writeText(createdResult.inviteLink!);
                            toast.success("Backup invite link copied");
                          }}
                        >
                          <Copy className="h-3 w-3 mr-1" /> Copy Link
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                {emailDispatched ? (
                  <div className="flex items-start gap-3 rounded-xl border border-emerald-500/20 bg-emerald-500/10 p-3 text-emerald-900 dark:text-emerald-200">
                    <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    <div className="space-y-0.5 text-sm">
                      <p className="font-semibold">Automated Email Dispatched</p>
                      <p className="text-xs text-muted-foreground dark:text-emerald-300/80">
                        Supabase Auth sent an official activation email directly to{" "}
                        <span className="font-medium text-foreground">{createdResult.email}</span>.
                      </p>
                    </div>
                  </div>
                ) : statusMessage ? (
                  <div className="flex items-start gap-3 rounded-xl border border-amber-500/20 bg-amber-500/10 p-3 text-amber-900 dark:text-amber-200">
                    <Mail className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
                    <div className="space-y-0.5 text-sm">
                      <p className="font-semibold">Invite Ready</p>
                      <p className="text-xs text-muted-foreground dark:text-amber-300/80">
                        {statusMessage}
                      </p>
                    </div>
                  </div>
                ) : null}

                {createdResult.inviteLink && (
                  <div className="space-y-2">
                    <p className="text-xs text-muted-foreground">
                      Share the direct invitation link below with your team member:
                    </p>
                    <div className="flex gap-2">
                      <Input value={createdResult.inviteLink} readOnly className="font-mono text-xs" />
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => {
                          if (createdResult.inviteLink) {
                            navigator.clipboard.writeText(createdResult.inviteLink);
                            toast.success("Invite link copied");
                          }
                        }}
                      >
                        <Copy className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-4 pt-1">
            {/* Mode Selector */}
            <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-muted/60 border border-border">
              <button
                type="button"
                onClick={() => setProvisionMode("direct_password")}
                className={cn(
                  "flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-semibold transition-all cursor-pointer",
                  provisionMode === "direct_password"
                    ? "bg-background text-foreground shadow-xs border border-border"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <KeyRound className="h-3.5 w-3.5 text-primary" />
                <span>Direct Password</span>
              </button>
              <button
                type="button"
                onClick={() => setProvisionMode("invite_link")}
                className={cn(
                  "flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-semibold transition-all cursor-pointer",
                  provisionMode === "invite_link"
                    ? "bg-background text-foreground shadow-xs border border-border"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <Mail className="h-3.5 w-3.5 text-primary" />
                <span>Invite Link</span>
              </button>
            </div>

            {provisionMode === "direct_password" && (
              <div className="rounded-lg border border-primary/20 bg-primary/5 p-2.5 text-xs text-muted-foreground flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-primary shrink-0" />
                <span>
                  Admin creates an initial password. The member logs in directly and is prompted to choose their own password on first sign-in.
                </span>
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="invite_name">Full name</Label>
              <Input
                id="invite_name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g. Farida Mwaimu"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="invite_email">Email address *</Label>
              <Input
                id="invite_email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="teammate@company.com"
                required
              />
            </div>

            {provisionMode === "direct_password" && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="invite_password">Initial Simple Password *</Label>
                  <button
                    type="button"
                    onClick={() => {
                      setInitialPassword(`MC@${Math.floor(1000 + Math.random() * 9000)}!`);
                      setDirectError(null);
                      setDirectBackupLink(null);
                    }}
                    className="text-[11px] text-primary hover:underline cursor-pointer"
                  >
                    Randomize
                  </button>
                </div>
                <div className="relative">
                  <Input
                    id="invite_password"
                    type={showInitialPassword ? "text" : "password"}
                    value={initialPassword}
                    onChange={(e) => {
                      setInitialPassword(e.target.value);
                      if (directError) setDirectError(null);
                    }}
                    placeholder="Min 6 chars — include Upper, Lower & Digit (e.g. Logistix@2026)"
                    className="pr-10 font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setShowInitialPassword((prev) => !prev)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                    title={showInitialPassword ? "Hide password" : "Show password"}
                  >
                    {showInitialPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5 pt-0.5 text-[10px]">
                  <span className={cn("px-1.5 py-0.5 rounded border", passwordCheck.hasMin8 ? "bg-emerald-500/10 text-emerald-700 border-emerald-500/30" : "bg-muted text-muted-foreground border-border")}>
                    {passwordCheck.hasMin8 ? "✓" : "•"} 8+ chars
                  </span>
                  <span className={cn("px-1.5 py-0.5 rounded border", passwordCheck.hasUpperAndLower ? "bg-emerald-500/10 text-emerald-700 border-emerald-500/30" : "bg-muted text-muted-foreground border-border")}>
                    {passwordCheck.hasUpperAndLower ? "✓" : "•"} Upper &amp; Lower
                  </span>
                  <span className={cn("px-1.5 py-0.5 rounded border", passwordCheck.hasNumber ? "bg-emerald-500/10 text-emerald-700 border-emerald-500/30" : "bg-muted text-muted-foreground border-border")}>
                    {passwordCheck.hasNumber ? "✓" : "•"} Number
                  </span>
                  <span className={cn("px-1.5 py-0.5 rounded border", passwordCheck.hasSymbol ? "bg-emerald-500/10 text-emerald-700 border-emerald-500/30" : "bg-muted text-muted-foreground border-border")}>
                    {passwordCheck.hasSymbol ? "✓" : "•"} Symbol (@#$!)
                  </span>
                </div>
                {directError && (
                  <div className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/10 p-2.5 text-xs text-destructive">
                    <div className="flex items-start gap-2">
                      <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                      <span>{directError}</span>
                    </div>
                    {directBackupLink && (
                      <div className="flex items-center gap-1.5 pt-1">
                        <Input value={directBackupLink} readOnly className="h-7 bg-background text-[11px] font-mono text-foreground" />
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-[11px] shrink-0"
                          onClick={() => {
                            navigator.clipboard.writeText(directBackupLink);
                            toast.success("Activation link copied");
                          }}
                        >
                          <Copy className="h-3 w-3 mr-1" /> Copy Link
                        </Button>
                      </div>
                    )}
                  </div>
                )}
                <p className="text-[11px] text-muted-foreground">
                  Give this password to the employee. They will be prompted to change it when they log in.
                </p>
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="invite_position">Position / Job Title</Label>
              <Input
                id="invite_position"
                value={position}
                onChange={(e) => {
                  setPosition(e.target.value);
                  setPositionTouched(true);
                }}
                placeholder="e.g. HR Manager, Fleet Operations Manager"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="invite_role">Role *</Label>
              <select
                id="invite_role"
                value={role}
                onChange={(e) => handleRoleChange(e.target.value as Role)}
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              >
                {(isFleetMode ? FLEET_ROLES : STANDARD_ROLES).filter((r) => r !== "owner").map((r) => (
                  <option key={r} value={r}>
                    {isFleetMode && FLEET_ROLE_TITLES[r]
                      ? FLEET_ROLE_TITLES[r]
                      : r.charAt(0).toUpperCase() + r.slice(1)}
                  </option>
                ))}
              </select>
              <p className="text-xs text-muted-foreground">
                {isFleetMode && FLEET_ROLE_DESCRIPTIONS[role]
                  ? FLEET_ROLE_DESCRIPTIONS[role]
                  : STANDARD_ROLE_DESC[role]}
              </p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="invite_department">Department *</Label>
              <select
                id="invite_department"
                value={department}
                onChange={(e) => handleDepartmentChange(e.target.value)}
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              >
                {isFleetMode ? (
                  <>
                    <option value="Human Resources & Administration">Human Resources & Administration</option>
                    <option value="Finance & Accounts">Finance & Accounts</option>
                    <option value="Fleet Operations & Dispatch">Fleet Operations & Dispatch</option>
                    <option value="Fuel Requisition">Fuel Requisition</option>
                    <option value="Workshop & Maintenance">Workshop & Maintenance</option>
                    <option value="Stores & Spare Parts">Stores & Spare Parts</option>
                    <option value="Procurement & Sourcing">Procurement & Sourcing</option>
                    <option value="Safety & Journey Management">Safety & Journey Management</option>
                    <option value="Executive Management">Executive Management</option>
                  </>
                ) : (
                  <>
                    <option value="Human Resources & Administration">Human Resources & Administration</option>
                    <option value="Finance & Accounting">Finance & Accounting</option>
                    <option value="Maintenance & Engineering">Maintenance & Engineering</option>
                    <option value="Safety & EHS">Safety & EHS</option>
                    <option value="Production & Operations">Production & Operations</option>
                    <option value="Management & Leadership">Management & Leadership</option>
                  </>
                )}
              </select>
            </div>
          </div>
        )}

        <DialogFooter>
          {createdResult ? (
            <Button
              onClick={() => {
                reset();
                onOpenChange(false);
              }}
            >
              Done
            </Button>
          ) : (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button onClick={create} disabled={submitting}>
                {submitting ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : provisionMode === "direct_password" ? (
                  <KeyRound className="mr-2 h-4 w-4" />
                ) : (
                  <Send className="mr-2 h-4 w-4" />
                )}
                {provisionMode === "direct_password" ? "Create & Authorize Account" : "Generate Invite"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EditMemberDialog({
  member,
  onOpenChange,
  onSave,
  isFleetMode = false,
  isSelf = false,
}: {
  member: any | null;
  onOpenChange: (v: boolean) => void;
  onSave: (payload: {
    userId: string;
    role: Role;
    department: string;
    position: string;
    email?: string | null;
    fullName?: string | null;
  }) => Promise<boolean>;
  isFleetMode?: boolean;
  isSelf?: boolean;
}) {
  const [role, setRole] = useState<Role>("viewer");
  const [department, setDepartment] = useState("Operations");
  const [position, setPosition] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!member) return;
    const initRole: Role = member.resolvedRole || "viewer";
    setRole(initRole);
    setDepartment(
      member.department ||
        (initRole === "hr"
          ? isFleetMode
            ? "Human Resources & Administration"
            : "Human Resources"
          : initRole === "accountant"
            ? isFleetMode
              ? "Finance & Accounts"
              : "Finance & Accounting"
            : "Operations")
    );
    setPosition(member.effectivePosition || member.position || getDefaultPositionForRole(initRole, isFleetMode));
  }, [member, isFleetMode]);

  const roleChoices = (isFleetMode ? FLEET_ROLES : STANDARD_ROLES).filter((r) =>
    isSelf ? true : r !== "owner"
  );

  const handleRolePick = (nextRole: Role) => {
    setRole(nextRole);
    const currentDefault = getDefaultPositionForRole(role, isFleetMode);
    if (!position.trim() || position === currentDefault) {
      setPosition(getDefaultPositionForRole(nextRole, isFleetMode));
    }
    if (nextRole === "hr") {
      setDepartment(isFleetMode ? "Human Resources & Administration" : "Human Resources");
    } else if (nextRole === "accountant") {
      setDepartment(isFleetMode ? "Finance & Accounts" : "Finance & Accounting");
    } else if (nextRole === "technician" || nextRole === "engineer") {
      setDepartment(isFleetMode ? "Workshop & Maintenance" : "Maintenance & Engineering");
    } else if (nextRole === "viewer") {
      setDepartment(isFleetMode ? "Fleet Operations & Dispatch" : "Production & Operations");
    } else if (nextRole === "manager") {
      setDepartment(isFleetMode ? "Executive Management" : "Management & Leadership");
    }
  };

  const quickPositions = [
    "HR Manager",
    "HR Officer",
    "Fleet Operations Manager",
    "Fleet Financial Controller",
    "Workshop Superintendent",
    "Fleet Dispatcher",
  ];

  const handleSubmit = async () => {
    if (!member) return;
    setSaving(true);
    const ok = await onSave({
      userId: member.id,
      role,
      department,
      position: position.trim() || getDefaultPositionForRole(role, isFleetMode),
      email: member.email,
      fullName: member.full_name,
    });
    setSaving(false);
    if (ok) onOpenChange(false);
  };

  return (
    <Dialog open={!!member} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Briefcase className="h-5 w-5 text-primary" />
            <span>Edit Member Position &amp; Access</span>
          </DialogTitle>
        </DialogHeader>

        {member && (
          <div className="space-y-4 py-1">
            <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs space-y-0.5">
              <div className="font-semibold text-sm text-foreground">{member.full_name || "Team Member"}</div>
              {member.email && <div className="text-muted-foreground font-mono">{member.email}</div>}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="edit_member_position">Position / Job Title *</Label>
              <Input
                id="edit_member_position"
                value={position}
                onChange={(e) => setPosition(e.target.value)}
                placeholder="e.g. HR Manager"
              />
              <div className="flex flex-wrap gap-1 pt-1">
                {quickPositions.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      setPosition(preset);
                      if (preset.startsWith("HR")) {
                        setRole("hr");
                        setDepartment(isFleetMode ? "Human Resources & Administration" : "Human Resources");
                      } else if (preset.includes("Financial")) {
                        setRole("accountant");
                        setDepartment(isFleetMode ? "Finance & Accounts" : "Finance & Accounting");
                      }
                    }}
                    className={cn(
                      "rounded-full border px-2 py-0.5 text-[11px] transition-colors cursor-pointer",
                      position === preset
                        ? "border-primary bg-primary/10 text-primary font-medium"
                        : "border-border bg-background text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            {!isSelf && (
              <div className="space-y-1.5">
                <Label htmlFor="edit_member_role">System Access Role *</Label>
                <select
                  id="edit_member_role"
                  value={role}
                  onChange={(e) => handleRolePick(e.target.value as Role)}
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                >
                  {roleChoices.map((r) => (
                    <option key={r} value={r}>
                      {isFleetMode && FLEET_ROLE_TITLES[r] ? FLEET_ROLE_TITLES[r] : r.charAt(0).toUpperCase() + r.slice(1)}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="edit_member_dept">Department *</Label>
              <select
                id="edit_member_dept"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              >
                <option value="Human Resources & Administration">Human Resources &amp; Administration</option>
                <option value="Human Resources">Human Resources</option>
                <option value="Finance & Accounts">Finance &amp; Accounts</option>
                <option value="Finance & Accounting">Finance &amp; Accounting</option>
                <option value="Fleet Operations & Dispatch">Fleet Operations &amp; Dispatch</option>
                <option value="Fuel Requisition">Fuel Requisition</option>
                <option value="Workshop & Maintenance">Workshop &amp; Maintenance</option>
                <option value="Maintenance & Engineering">Maintenance &amp; Engineering</option>
                <option value="Stores & Spare Parts">Stores &amp; Spare Parts</option>
                <option value="Procurement & Sourcing">Procurement &amp; Sourcing</option>
                <option value="Safety & Journey Management">Safety &amp; Journey Management</option>
                <option value="Executive Management">Executive Management</option>
                <option value="Operations">Operations</option>
              </select>
            </div>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={handleSubmit} disabled={saving}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Save Position &amp; Access
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function LinkExistingMemberDialog({
  open,
  onOpenChange,
  onLinked,
  isFleetMode = false,
  getDepartmentForRole,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onLinked: () => void;
  isFleetMode?: boolean;
  getDepartmentForRole: (r: Role) => string;
}) {
  const { profile, organisation } = useAuth();
  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [position, setPosition] = useState("HR Manager");
  const [role, setRole] = useState<Role>("hr");
  const [department, setDepartment] = useState(
    isFleetMode ? "Human Resources & Administration" : "Human Resources"
  );
  const [linking, setLinking] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pendingResult, setPendingResult] = useState<{
    email: string;
    message: string;
    inviteLink?: string;
  } | null>(null);

  const handleRoleChange = (nextRole: Role) => {
    setRole(nextRole);
    setDepartment(getDepartmentForRole(nextRole));
    setPosition(getDefaultPositionForRole(nextRole, isFleetMode));
  };

  const handleClose = (nextOpen: boolean) => {
    if (!nextOpen) {
      setErrorMsg(null);
      setPendingResult(null);
    }
    onOpenChange(nextOpen);
  };

  const handleLink = async () => {
    if (!profile?.organisation_id) return;
    if (!email.trim() || !email.includes("@")) {
      return toast.error("Enter a valid email address");
    }
    setLinking(true);
    setErrorMsg(null);
    setPendingResult(null);
    const normalizedEmail = email.trim().toLowerCase();
    const res = await linkExistingMemberByEmail({
      organisationId: profile.organisation_id,
      organisationName: organisation?.name || "Your Organisation",
      invitedBy: profile.id,
      email: normalizedEmail,
      role,
      fallbackRole: toDbSafeFallbackRole(role),
      department,
      position: position.trim() || getDefaultPositionForRole(role, isFleetMode),
      fullName: fullName.trim() || undefined,
    });
    setLinking(false);
    if (!res.success) {
      const msg = res.error || "Could not find or link that email yet. Use Invite Member to generate an invite link.";
      setErrorMsg(msg);
      return toast.error(msg);
    }
    if (res.linkedViaPendingInvite) {
      setPendingResult({
        email: normalizedEmail,
        message:
          res.message ||
          `Auto-link ready for ${normalizedEmail}. Ask them to refresh or sign in again to activate ${department}.`,
        inviteLink: res.inviteLink,
      });
      toast.success(`Auto-link created for ${normalizedEmail}! Ask them to refresh or sign in again.`);
      onLinked();
      return;
    }
    toast.success(`Linked ${normalizedEmail} into your team as ${position.trim() || getRoleTitleFallback(role)}!`);
    setEmail("");
    setFullName("");
    onOpenChange(false);
    onLinked();
  };

  const getRoleTitleFallback = (r: Role) =>
    isFleetMode && FLEET_ROLE_TITLES[r] ? FLEET_ROLE_TITLES[r] : r.toUpperCase();

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <UserCheck className="h-5 w-5 text-primary" />
            <span>Link Existing User to Team</span>
          </DialogTitle>
        </DialogHeader>

        {pendingResult ? (
          <div className="space-y-3 py-1">
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-xs text-emerald-950 dark:text-emerald-100 space-y-2">
              <div className="flex items-center gap-2 font-semibold text-sm text-foreground">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                <span>Auto-Link Ready for {pendingResult.email}</span>
              </div>
              <p className="leading-relaxed text-muted-foreground">{pendingResult.message}</p>
            </div>
            {pendingResult.inviteLink && (
              <div className="space-y-1.5">
                <Label className="text-xs">Direct Activation Link (optional backup)</Label>
                <div className="flex items-center gap-1.5">
                  <Input value={pendingResult.inviteLink} readOnly className="h-8 text-xs font-mono" />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-8 shrink-0"
                    onClick={() => {
                      navigator.clipboard.writeText(pendingResult.inviteLink!);
                      toast.success("Activation link copied");
                    }}
                  >
                    <Copy className="h-3.5 w-3.5 mr-1" /> Copy
                  </Button>
                </div>
              </div>
            )}
            <DialogFooter>
              <Button
                onClick={() => {
                  setEmail("");
                  setFullName("");
                  handleClose(false);
                }}
              >
                Done
              </Button>
            </DialogFooter>
          </div>
        ) : (
        <>
        <div className="space-y-3 py-1">
          <p className="text-xs text-muted-foreground">
            If a team member already created an account before accepting their invite and does not appear in Members yet, enter their email below to attach them with their Position and Department.
          </p>

          <div className="space-y-1.5">
            <Label htmlFor="link_email">Account Email *</Label>
            <Input
              id="link_email"
              type="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (errorMsg) setErrorMsg(null);
              }}
              placeholder="member@company.com"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="link_name">Full Name (optional)</Label>
            <Input
              id="link_name"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="e.g. Amina Hassan"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="link_position">Position / Title *</Label>
              <Input
                id="link_position"
                value={position}
                onChange={(e) => setPosition(e.target.value)}
                placeholder="e.g. HR Manager"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="link_role">Role *</Label>
              <select
                id="link_role"
                value={role}
                onChange={(e) => handleRoleChange(e.target.value as Role)}
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              >
                {(isFleetMode ? FLEET_ROLES : STANDARD_ROLES).filter((r) => r !== "owner").map((r) => (
                  <option key={r} value={r}>
                    {getRoleTitleFallback(r)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="link_dept">Department *</Label>
            <Input
              id="link_dept"
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
            />
          </div>

          {errorMsg && (
            <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-2.5 text-xs text-destructive">
              {errorMsg}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => handleClose(false)} disabled={linking}>
            Cancel
          </Button>
          <Button onClick={handleLink} disabled={linking}>
            {linking && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Link Account to Team
          </Button>
        </DialogFooter>
        </>
        )}
      </DialogContent>
    </Dialog>
  );
}
