import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { supabase } from "@/integrations/supabase/client";
import { setSentryUser } from "@/lib/sentry";
import { switchAdminOrganisation, isPlatformAdmin } from "@/lib/admin";
import { LOGISTIXWARE_DEFAULT_LOGO } from "@/components/CompanyBrandLogo";
import { setActiveCloudSyncOrgId } from "@/services/orgCloudSyncService";
import type { Session, User } from "@supabase/supabase-js";

export interface Profile {
  id: string;
  organisation_id: string | null;
  full_name: string | null;
  department: string | null;
  position?: string | null;
  email?: string | null;
  phone: string | null;
}

export type IndustryProfile =
  "manufacturing" | "fleet_logistics" | "garage" | "mixed" | "gps_tracking";

export interface BusinessHoursDay {
  open: string;
  close: string;
  closed: boolean;
}
export type BusinessHours = Record<"mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun", BusinessHoursDay>;

export interface Organisation {
  id: string;
  name: string;
  industry?: string | null;
  industry_profile: IndustryProfile;
  logo_url: string | null;
  plan: "lite" | "standard" | "enterprise";
  enabled_modules?: string[];
  default_tax_rate_percent: number;
  phone: string | null;
  address: string | null;
  business_hours: BusinessHours;
  invoice_footer_note: string | null;
  accepted_payment_methods: string[];
  default_labour_rate_per_hour: number;
  default_message_channel: string;
}

export interface AuthContextValue {
  user: User | null;
  session: Session | null;
  profile: Profile | null;
  organisation: Organisation | null;
  loading: boolean;
  refresh: () => Promise<void>;
  switchOrganisation: (orgId: string) => Promise<boolean>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [organisation, setOrganisation] = useState<Organisation | null>(null);
  const [loading, setLoading] = useState(true);
  const loadedUserIdRef = useRef<string | null>(null);

  const loadProfile = async (userId: string, authUser?: User | null) => {
    const activeUser = authUser ?? user;
    let { data: prof } = await supabase
      .from("profiles")
      .select("*")
      .eq("id", userId)
      .maybeSingle();

    // Brief single retry in case a freshly provisioned invite profile just committed
    if (!prof && !userId.startsWith("usr_inv_")) {
      await new Promise((r) => setTimeout(r, 300));
      const retryProf = await supabase
        .from("profiles")
        .select("*")
        .eq("id", userId)
        .maybeSingle();
      if (retryProf.data) {
        prof = retryProf.data;
      }
    }

    // Self-heal invited users whose profile was not yet moved from default org by handle_new_user()
    const metaInviteToken = activeUser?.user_metadata?.invite_token as string | undefined;
    const metaOrgId = activeUser?.user_metadata?.organisation_id as string | undefined;
    const needsInviteLink =
      !userId.startsWith("usr_inv_") &&
      metaInviteToken &&
      (!prof || (metaOrgId && prof.organisation_id !== metaOrgId));

    if (needsInviteLink) {
      try {
        await (supabase as any).rpc("accept_org_invite", { _token: metaInviteToken });
        const refreshed = await supabase
          .from("profiles")
          .select("*")
          .eq("id", userId)
          .maybeSingle();
        if (refreshed.data) {
          prof = refreshed.data;
        }
      } catch {
        // non-fatal if RPC is unavailable
      }
    }

    // Also self-heal if user has ANY pending invite for their email (moves profiles.organisation_id + department)
    let inviteDept: string | null = null;
    let invitePosition: string | null = null;
    if (!userId.startsWith("usr_inv_") && activeUser?.email) {
      try {
        const { data: myInvites } = await supabase
          .from("org_invites")
          .select("token, organisation_id, status, department, position, created_at")
          .ilike("email", activeUser.email.trim().toLowerCase())
          .order("created_at", { ascending: false })
          .limit(5);

        const pendingInv = (myInvites || []).find((inv: any) => inv.status === "pending");
        if (pendingInv?.token) {
          await (supabase as any).rpc("accept_org_invite", { _token: pendingInv.token });
          const refreshed = await supabase
            .from("profiles")
            .select("*")
            .eq("id", userId)
            .maybeSingle();
          if (refreshed.data) {
            prof = refreshed.data;
          }
        }

        const latestValid = (myInvites || []).find((inv: any) => inv.status !== "revoked");
        if (latestValid) {
          if (latestValid.department) inviteDept = latestValid.department;
          if ((latestValid as any).position) invitePosition = (latestValid as any).position;
        }
      } catch {
        // Retry without optional `position` column if live DB has not run position migration yet
        try {
          const { data: myInvitesFallback } = await supabase
            .from("org_invites")
            .select("token, organisation_id, status, department, created_at")
            .ilike("email", activeUser.email.trim().toLowerCase())
            .order("created_at", { ascending: false })
            .limit(5);

          const pendingInv = (myInvitesFallback || []).find((inv: any) => inv.status === "pending");
          if (pendingInv?.token) {
            await (supabase as any).rpc("accept_org_invite", { _token: pendingInv.token });
            const refreshed = await supabase
              .from("profiles")
              .select("*")
              .eq("id", userId)
              .maybeSingle();
            if (refreshed.data) {
              prof = refreshed.data;
            }
          }

          const latestValid = (myInvitesFallback || []).find((inv: any) => inv.status !== "revoked");
          if (latestValid?.department) inviteDept = latestValid.department;
        } catch {
          // non-fatal
        }
      }
    }

    const effectiveDept =
      inviteDept ||
      prof?.department ||
      (activeUser?.user_metadata?.department as string | undefined) ||
      null;

    // Persist resolved department to own profile row (`profiles update self` RLS allows this)
    if (prof && effectiveDept && prof.department !== effectiveDept && !userId.startsWith("usr_inv_")) {
      supabase
        .from("profiles")
        .update({ department: effectiveDept })
        .eq("id", userId)
        .then(() => {})
        .catch(() => {});
    }

    const enrichedProfile: Profile | null = prof
      ? ({
          ...prof,
          email: (prof as any).email || activeUser?.email || null,
          department: effectiveDept,
          position:
            (prof as any).position ||
            invitePosition ||
            (activeUser?.user_metadata?.position as string | undefined) ||
            null,
        } as Profile)
      : null;
    setProfile(enrichedProfile);

    const isAdmin = isPlatformAdmin(activeUser?.email || (prof as any)?.email);
    const pinnedOrgId =
      isAdmin && typeof window !== "undefined"
        ? localStorage.getItem("mc_admin_active_org_id")
        : null;
    const effectiveOrgId = pinnedOrgId || prof?.organisation_id;

    if (effectiveOrgId) {
      setActiveCloudSyncOrgId(effectiveOrgId);
      let { data: org } = await supabase
        .from("organisations")
        .select("*")
        .eq("id", effectiveOrgId)
        .maybeSingle();

      if (!org) {
        await new Promise((r) => setTimeout(r, 250));
        const retryOrg = await supabase
          .from("organisations")
          .select("*")
          .eq("id", effectiveOrgId)
          .maybeSingle();
        if (retryOrg.data) org = retryOrg.data;
      }

      if (org) {
        const metaCompany =
          activeUser?.user_metadata?.company_name ||
          activeUser?.user_metadata?.organisation_name;
        if (
          metaCompany &&
          (org.name === "My Company" || org.name === "MachineCare") &&
          metaCompany.trim() !== org.name.trim()
        ) {
          await supabase
            .from("organisations")
            .update({ name: metaCompany.trim() })
            .eq("id", org.id);
          org.name = metaCompany.trim();
        }

        const metaPlan = activeUser?.user_metadata?.plan;
        if (metaPlan && (!org.plan || org.plan === "free")) {
          await supabase
            .from("organisations")
            .update({ plan: metaPlan })
            .eq("id", org.id);
          org.plan = metaPlan;
        }
        if (
          !org.logo_url &&
          (org.id === "df6b0c4b-e56b-4694-838a-0381eb480043" ||
            org.name?.toLowerCase().includes("logistix"))
        ) {
          org.logo_url = LOGISTIXWARE_DEFAULT_LOGO;
        }
        setOrganisation(org as Organisation | null);
      } else {
        setOrganisation(null);
      }
    } else {
      setOrganisation(null);
    }
  };

  const applyFallbackSession = () => {
    // Offline fallback sessions have no real Supabase JWT, which causes Postgres RLS
    // to return 0 rows (0 drivers, 0 vehicles, 0 HR records). Always clear them so
    // users authenticate with a real Supabase session and see identical live org data.
    if (typeof window !== "undefined") {
      try {
        localStorage.removeItem("mc_fallback_auth_session");
      } catch {
        // ignore storage errors
      }
    }
    return false;
  };

  const refresh = async () => {
    try {
      const {
        data: { session: liveSess },
      } = await supabase.auth.getSession();
      if (liveSess?.user) {
        if (typeof window !== "undefined") {
          localStorage.removeItem("mc_fallback_auth_session");
        }
        setSession(liveSess);
        setUser(liveSess.user);
        await loadProfile(liveSess.user.id, liveSess.user);
        return;
      }
    } catch {
      // ignore and fall back to existing state
    }

    if (user) {
      if (user.id?.startsWith("usr_inv_")) {
        applyFallbackSession();
      } else {
        await loadProfile(user.id, user);
      }
    } else {
      applyFallbackSession();
    }
  };

  useEffect(() => {
    const handleAuthChanged = () => {
      applyFallbackSession();
    };
    if (typeof window !== "undefined") {
      window.addEventListener("mc_auth_changed", handleAuthChanged);
    }

    const { data: sub } = supabase.auth.onAuthStateChange((_event, sess) => {
      if (sess?.user) {
        if (typeof window !== "undefined") {
          localStorage.removeItem("mc_fallback_auth_session");
        }
        const isNewUser = loadedUserIdRef.current !== sess.user.id;
        setSession(sess);
        setUser(sess.user);
        if (isNewUser) {
          setLoading(true);
        }
        setTimeout(() => {
          loadProfile(sess.user.id, sess.user)
            .then(() => {
              loadedUserIdRef.current = sess.user.id;
            })
            .finally(() => {
              setLoading(false);
            });
        }, 0);
      } else {
        loadedUserIdRef.current = null;
        setActiveCloudSyncOrgId(null);
        const hasFb = applyFallbackSession();
        if (!hasFb) {
          setSession(null);
          setUser(null);
          setProfile(null);
          setOrganisation(null);
          setLoading(false);
        }
      }
    });

    supabase.auth.getSession().then(({ data: { session: sess } }) => {
      if (sess?.user) {
        if (typeof window !== "undefined") {
          localStorage.removeItem("mc_fallback_auth_session");
        }
        setSession(sess);
        setUser(sess.user);
        loadProfile(sess.user.id, sess.user)
          .then(() => {
            loadedUserIdRef.current = sess.user.id;
          })
          .finally(() => setLoading(false));
      } else {
        loadedUserIdRef.current = null;
        setActiveCloudSyncOrgId(null);
        const hasFb = applyFallbackSession();
        if (!hasFb) {
          setSession(null);
          setUser(null);
        }
        setLoading(false);
      }
    });

    return () => {
      sub.subscription.unsubscribe();
      if (typeof window !== "undefined") {
        window.removeEventListener("mc_auth_changed", handleAuthChanged);
      }
    };
  }, []);

  useEffect(() => {
    setSentryUser(user ? { id: user.id, email: user.email } : null, profile?.organisation_id);
  }, [user, profile]);

  const switchOrganisation = async (orgId: string): Promise<boolean> => {
    if (!user) return false;
    if (typeof window !== "undefined") {
      localStorage.setItem("mc_admin_active_org_id", orgId);
    }
    try {
      await switchAdminOrganisation(orgId);
    } catch (e) {
      console.warn("switchAdminOrganisation notice:", e);
    }
    await loadProfile(user.id);
    return true;
  };

  const signOut = async () => {
    loadedUserIdRef.current = null;
    setActiveCloudSyncOrgId(null);
    if (typeof window !== "undefined") {
      localStorage.removeItem("mc_admin_active_org_id");
      localStorage.removeItem("mc_fallback_auth_session");
    }
    setUser(null);
    setProfile(null);
    setOrganisation(null);
    setSession(null);
    await supabase.auth.signOut();
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        session,
        profile,
        organisation,
        loading,
        refresh,
        switchOrganisation,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
