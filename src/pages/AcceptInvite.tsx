import { useEffect, useMemo, useState } from "react";
import { Link, useParams, useNavigate, useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { getFriendlyInviteRoleTitle } from "@/core/permissions/usePermissions";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Loader2,
  CheckCircle2,
  ShieldCheck,
  UserCheck,
  AlertTriangle,
  LogOut,
  Eye,
  EyeOff,
  KeyRound,
  Building2,
} from "lucide-react";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { CompanyBrandLogo } from "@/components/CompanyBrandLogo";
import { toast } from "sonner";
import {
  getInvitePreview,
  acceptOrgInvite,
  acceptOrgInviteWithPassword,
  parseInviteLinkHints,
  type InvitePreviewData,
} from "@/services/inviteService";

export default function AcceptInvite() {
  const { token } = useParams<{ token: string }>();
  const [searchParams] = useSearchParams();
  const { user, refresh } = useAuth();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [accepting, setAccepting] = useState(false);
  const [preview, setPreview] = useState<InvitePreviewData | null>(null);
  const [error, setError] = useState<string | null>(null);

  const urlHints = useMemo(() => parseInviteLinkHints(searchParams), [searchParams]);

  // In-page password creation states for logged out invited users
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isExistingUserMode, setIsExistingUserMode] = useState(false);

  useEffect(() => {
    (async () => {
      if (!token) {
        setError("Invalid invite link");
        setLoading(false);
        return;
      }

      const { data, error: previewErr } = await getInvitePreview(token, urlHints);
      if (previewErr || !data) {
        setError("This invite link is no longer valid or has already been used.");
        setLoading(false);
        return;
      }

      setPreview(data);
      setLoading(false);
    })();
  }, [token, urlHints]);

  const friendlyRoleLabel = preview
    ? getFriendlyInviteRoleTitle(preview.role, preview.department, preview.position, true)
    : "";

  const handleAcceptInvite = async () => {
    if (!token) return;
    setAccepting(true);
    try {
      const result = await acceptOrgInvite(token, urlHints);
      const joinedLabel = getFriendlyInviteRoleTitle(
        result.role,
        result.department || preview?.department,
        preview?.position,
        true
      );
      toast.success(
        `Welcome to ${result.organisation_name}! You have joined as ${joinedLabel}.`
      );
      if (typeof window !== "undefined") {
        localStorage.removeItem("mc_admin_active_org_id");
      }
      await refresh();
      navigate("/dashboard", { replace: true });
    } catch (err: any) {
      console.error("Accept invite error:", err);
      toast.error(err.message || "Failed to accept invite. Please try again.");
    } finally {
      setAccepting(false);
    }
  };

  const handleJoinWithPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !preview) return;

    if (password.length < 6) {
      return toast.error("Password must be at least 6 characters");
    }

    if (!isExistingUserMode && password !== confirmPassword) {
      return toast.error("Passwords do not match");
    }

    setAccepting(true);
    try {
      if (isExistingUserMode) {
        // Sign in first with existing account
        const { error: signInErr } = await supabase.auth.signInWithPassword({
          email: preview.email,
          password: password.trim(),
        });
        if (signInErr) throw signInErr;
        const res = await acceptOrgInvite(token, urlHints);
        const joinedLabel = getFriendlyInviteRoleTitle(
          res.role,
          res.department || preview.department,
          preview.position,
          true
        );
        toast.success(`Welcome to ${res.organisation_name}! You have joined as ${joinedLabel}.`);
      } else {
        const res = await acceptOrgInviteWithPassword(
          token,
          password,
          fullName || preview.email.split("@")[0],
          preview.email,
          urlHints
        );
        const joinedLabel = getFriendlyInviteRoleTitle(
          res.role,
          res.department || preview.department,
          preview.position,
          true
        );
        toast.success(`Welcome to ${res.organisation_name}! You have joined as ${joinedLabel}.`);
      }

      if (typeof window !== "undefined") {
        localStorage.removeItem("mc_admin_active_org_id");
      }
      await refresh();
      navigate("/dashboard", { replace: true });
    } catch (err: any) {
      console.error("Join with password error:", err);
      toast.error(err.message || "Failed to join. Please check your password and try again.");
    } finally {
      setAccepting(false);
    }
  };

  const handleSwitchAccount = async () => {
    if (typeof window !== "undefined") {
      localStorage.removeItem("mc_fallback_auth_session");
    }
    await supabase.auth.signOut();
    const qs = searchParams.toString();
    navigate(`/login?next=${encodeURIComponent(`/accept-invite/${token}${qs ? `?${qs}` : ""}`)}`);
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Loader2 className="h-7 w-7 animate-spin text-primary" />
      </div>
    );
  }

  const emailMatches =
    Boolean(user?.email) &&
    Boolean(preview?.email) &&
    String(user?.email || "").toLowerCase() === String(preview?.email || "").toLowerCase();

  return (
    <div className="min-h-screen bg-background">
      <div className="absolute right-4 top-4">
        <LanguageSwitcher />
      </div>
      <div className="mx-auto flex min-h-screen max-w-md items-center justify-center px-4">
        <div className="w-full rounded-2xl border border-border bg-card p-8 shadow-xl">
          <div className="mb-6 flex items-center gap-3">
            <div className="h-12 w-12 shrink-0">
              <CompanyBrandLogo
                logoUrl={preview?.logo_url}
                companyName={preview?.organisation_name}
                className="h-12 w-12 rounded-2xl shadow-sm"
              />
            </div>
            <div>
              <span className="text-xl font-bold tracking-tight block">
                {preview?.organisation_name || "MachineCare"}
              </span>
              <span className="text-xs text-muted-foreground uppercase tracking-wider font-semibold">
                Organisation Invitation
              </span>
            </div>
          </div>

          {error || !preview ? (
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-destructive">
                <AlertTriangle className="h-5 w-5" />
                <h1 className="text-xl font-bold">Invalid Invite</h1>
              </div>
              <p className="text-sm text-muted-foreground">
                {error ?? "This link is no longer valid. Please ask your administrator for a new one."}
              </p>
              <Button asChild className="mt-4 w-full">
                <Link to="/">Go Home</Link>
              </Button>
            </div>
          ) : preview.expired ? (
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-amber-600">
                <AlertTriangle className="h-5 w-5" />
                <h1 className="text-xl font-bold">Invite Expired</h1>
              </div>
              <p className="text-sm text-muted-foreground">
                This invitation has expired. Please ask your organisation administrator to send a new invite link.
              </p>
              <Button asChild className="mt-4 w-full">
                <Link to="/">Go Home</Link>
              </Button>
            </div>
          ) : (
            <div className="space-y-5">
              <div>
                <h1 className="text-2xl font-bold tracking-tight">You're Invited</h1>
                <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">
                  Join <span className="font-semibold text-foreground">{preview.organisation_name}</span> with assigned permissions:
                </p>
              </div>

              <div className="flex items-start gap-2.5 p-3.5 rounded-xl border border-primary/20 bg-primary/5">
                <ShieldCheck className="h-5 w-5 text-primary shrink-0 mt-0.5" />
                <div className="flex-1 space-y-1">
                  <div className="text-xs text-muted-foreground font-medium">Assigned Position &amp; Role</div>
                  <div className="font-semibold text-sm text-foreground flex flex-wrap items-center gap-2">
                    <span>{friendlyRoleLabel}</span>
                    <Badge variant="outline" className="bg-primary/10 text-primary border-primary/30 uppercase text-[10px]">
                      Verified Invite
                    </Badge>
                  </div>
                  {preview.department && (
                    <div className="flex items-center gap-1.5 text-xs text-muted-foreground pt-0.5">
                      <Building2 className="h-3.5 w-3.5 text-primary/80 shrink-0" />
                      <span>Department: <strong className="text-foreground">{preview.department}</strong></span>
                    </div>
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-border bg-muted/40 p-3.5 text-xs space-y-1">
                <div className="text-muted-foreground font-medium">Invited Email Address</div>
                <div className="font-semibold text-sm text-foreground">{preview.email}</div>
              </div>

              {/* Logged in state */}
              {user ? (
                <div className="space-y-3 pt-2">
                  {emailMatches ? (
                    <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-3 flex items-center gap-2.5 text-xs text-emerald-800 dark:text-emerald-300">
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                      <span>
                        Signed in as <strong className="font-semibold">{user.email}</strong>. Ready to join.
                      </span>
                    </div>
                  ) : (
                    <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-3 flex items-start gap-2.5 text-xs text-amber-800 dark:text-amber-300">
                      <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <div>
                          Invite was sent to <strong className="font-semibold">{preview.email}</strong>, but you are logged in as <strong className="font-semibold">{user.email}</strong>.
                        </div>
                        <button
                          type="button"
                          onClick={handleSwitchAccount}
                          className="font-medium underline hover:text-amber-900 cursor-pointer block mt-1"
                        >
                          Sign out & login as {preview.email}
                        </button>
                      </div>
                    </div>
                  )}

                  <Button
                    onClick={handleAcceptInvite}
                    disabled={accepting}
                    className="w-full gap-2 text-sm font-semibold shadow-md cursor-pointer"
                    style={{ background: "var(--gradient-primary)" }}
                  >
                    {accepting ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Joining {preview.organisation_name}...
                      </>
                    ) : (
                      <>
                        <UserCheck className="h-4 w-4" />
                        Accept Invite & Join {preview.organisation_name}
                      </>
                    )}
                  </Button>

                  <div className="flex items-center justify-between pt-1 text-xs">
                    <button
                      type="button"
                      onClick={handleSwitchAccount}
                      className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 cursor-pointer"
                    >
                      <LogOut className="h-3 w-3" /> Switch account
                    </button>
                    <Link to="/dashboard" className="text-muted-foreground hover:text-foreground">
                      Go to dashboard
                    </Link>
                  </div>
                </div>
              ) : (
                /* Logged out state - Frictionless In-Page Setup */
                <form onSubmit={handleJoinWithPassword} className="space-y-3 pt-2">
                  <div className="rounded-xl border border-primary/20 bg-primary/5 p-3 text-xs text-muted-foreground flex items-start gap-2">
                    <KeyRound className="h-4 w-4 text-primary shrink-0 mt-0.5" />
                    <span>
                      {isExistingUserMode
                        ? "Enter your existing account password to join this organisation."
                        : "Set your password below to activate your account and join immediately."}
                    </span>
                  </div>

                  {!isExistingUserMode && (
                    <div className="space-y-1">
                      <Label htmlFor="join_name" className="text-xs">Your Full Name</Label>
                      <Input
                        id="join_name"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="e.g. Farida Mwaimu"
                        className="h-9 text-xs"
                      />
                    </div>
                  )}

                  <div className="space-y-1">
                    <Label htmlFor="join_password" className="text-xs">
                      {isExistingUserMode ? "Your Existing Account Password" : "Create Password (min 6 characters) *"}
                    </Label>
                    <div className="relative">
                      <Input
                        id="join_password"
                        type={showPassword ? "text" : "password"}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••••"
                        required
                        className="h-9 text-xs pr-10"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                      >
                        {showPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                  </div>

                  {!isExistingUserMode && (
                    <div className="space-y-1">
                      <Label htmlFor="join_confirm_password" className="text-xs">Confirm Password *</Label>
                      <Input
                        id="join_confirm_password"
                        type={showPassword ? "text" : "password"}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Repeat password"
                        required
                        className="h-9 text-xs"
                      />
                    </div>
                  )}

                  <Button
                    type="submit"
                    disabled={accepting}
                    className="w-full gap-2 font-semibold shadow-md cursor-pointer mt-1"
                    style={{ background: "var(--gradient-primary)" }}
                  >
                    {accepting ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Joining {preview.organisation_name}...
                      </>
                    ) : (
                      <>
                        <UserCheck className="h-4 w-4" />
                        {isExistingUserMode ? `Sign In & Join ${preview.organisation_name}` : `Set Password & Join ${preview.organisation_name}`}
                      </>
                    )}
                  </Button>

                  <div className="flex items-center justify-between pt-1 text-[11px] text-muted-foreground">
                    <button
                      type="button"
                      onClick={() => {
                        setIsExistingUserMode(!isExistingUserMode);
                        setPassword("");
                        setConfirmPassword("");
                      }}
                      className="text-primary hover:underline cursor-pointer"
                    >
                      {isExistingUserMode ? "New user? Create a password" : "Already have an account? Sign in"}
                    </button>
                    <Link to="/login" className="hover:underline">
                      Standard login
                    </Link>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
