import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { supabase } from "@/integrations/supabase/client";
import { setSentryUser } from "@/lib/sentry";
import { switchAdminOrganisation, isPlatformAdmin } from "@/lib/admin";
import { LOGISTIXWARE_DEFAULT_LOGO } from "@/components/CompanyBrandLogo";

export interface Profile {
  id: string;
  organisation_id: string | null;
  full_name: string | null;
  department: string | null;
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

  const loadProfile = async (userId: string) => {
    const { data: prof } = await supabase
      .from("profiles")
      .select("*")
      .eq("id", userId)
      .maybeSingle();
    setProfile(prof as Profile | null);

    const isAdmin = isPlatformAdmin(user?.email || prof?.email);
    const pinnedOrgId =
      isAdmin && typeof window !== "undefined"
        ? localStorage.getItem("mc_admin_active_org_id")
        : null;
    const effectiveOrgId = pinnedOrgId || prof?.organisation_id;

    if (effectiveOrgId) {
      const { data: org } = await supabase
        .from("organisations")
        .select("*")
        .eq("id", effectiveOrgId)
        .maybeSingle();

      if (org) {
        const metaCompany =
          user?.user_metadata?.company_name ||
          user?.user_metadata?.organisation_name;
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

        const metaPlan = user?.user_metadata?.plan;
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
    if (typeof window === "undefined") return false;
    try {
      const raw = localStorage.getItem("mc_fallback_auth_session");
      if (raw) {
        const fb = JSON.parse(raw);
        if (fb?.user) {
          if (
            fb.organisation &&
            !fb.organisation.logo_url &&
            (fb.organisation.id === "df6b0c4b-e56b-4694-838a-0381eb480043" ||
              fb.organisation.name?.toLowerCase().includes("logistix"))
          ) {
            fb.organisation.logo_url = LOGISTIXWARE_DEFAULT_LOGO;
          }
          setUser(fb.user);
          setProfile(fb.profile || null);
          setOrganisation(fb.organisation || null);
          setSession({
            access_token: "fb_token",
            token_type: "bearer",
            user: fb.user,
            expires_in: 86400,
          } as any);
          return true;
        }
      }
    } catch (e) {
      console.warn("Fallback session parse notice:", e);
    }
    return false;
  };

  const refresh = async () => {
    if (user) {
      if (user.id?.startsWith("usr_inv_")) {
        applyFallbackSession();
      } else {
        await loadProfile(user.id);
      }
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
        setSession(sess);
        setUser(sess.user);
        setTimeout(() => loadProfile(sess.user.id), 0);
      } else {
        const hasFb = applyFallbackSession();
        if (!hasFb) {
          setSession(null);
          setUser(null);
          setProfile(null);
          setOrganisation(null);
        }
      }
    });

    supabase.auth.getSession().then(({ data: { session: sess } }) => {
      if (sess?.user) {
        setSession(sess);
        setUser(sess.user);
        loadProfile(sess.user.id).finally(() => setLoading(false));
      } else {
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
