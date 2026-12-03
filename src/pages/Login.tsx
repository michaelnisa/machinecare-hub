import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { acceptOrgInviteWithPassword } from "@/services/inviteService";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Wrench, Loader2, ArrowLeft, ShieldCheck, Eye, EyeOff } from "lucide-react";
import { toast } from "sonner";
import { useI18n } from "@/i18n/I18nProvider";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";

const schema = z.object({
  email: z.string().trim().email("Enter a valid email").max(255),
  password: z.string().min(6, "At least 6 characters").max(72),
});

type FormValues = z.infer<typeof schema>;

export default function Login() {
  const { user, profile, loading: authLoading, refresh } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = params.get("next") || "/dashboard";
  const { t, currentLang } = useI18n();
  const isSwahili = currentLang === "sw";
  const [submitting, setSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [unconfirmedEmail, setUnconfirmedEmail] = useState<string | null>(null);
  const [resending, setResending] = useState(false);

  useEffect(() => {
    if (!authLoading && user && profile) {
      navigate(next, { replace: true });
    }
  }, [authLoading, user, profile, navigate, next]);

  const {
    register,
    handleSubmit,
    getValues,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
  });

  const onSubmit = async (values: FormValues) => {
    setSubmitting(true);
    setUnconfirmedEmail(null);
    const normalizedEmail = values.email.trim().toLowerCase();
    const rawPassword = values.password;
    const trimmedPassword = values.password.trim();

    let { error } = await supabase.auth.signInWithPassword({
      email: normalizedEmail,
      password: rawPassword,
    });
    if (error && rawPassword !== trimmedPassword) {
      const trimmedRetry = await supabase.auth.signInWithPassword({
        email: normalizedEmail,
        password: trimmedPassword,
      });
      if (!trimmedRetry.error) {
        error = null;
      }
    }
    setSubmitting(false);
    if (error) {
      // If an earlier offline fallback saved a pending invite token for this email + password,
      // automatically activate the real Supabase account on the server instead of using a fake offline session.
      try {
        const credsRaw = localStorage.getItem("mc_invited_user_credentials");
        if (credsRaw) {
          const credsMap = JSON.parse(credsRaw);
          const userCred = credsMap[normalizedEmail];
          if (
            userCred &&
            (userCred.password === rawPassword ||
              userCred.password === trimmedPassword ||
              String(userCred.password || "").trim() === trimmedPassword)
          ) {
            if (userCred.token) {
              setSubmitting(true);
              try {
                await acceptOrgInviteWithPassword(
                  userCred.token,
                  trimmedPassword,
                  userCred.fullName || normalizedEmail.split("@")[0],
                  normalizedEmail,
                );
                delete credsMap[normalizedEmail];
                localStorage.setItem("mc_invited_user_credentials", JSON.stringify(credsMap));
                localStorage.removeItem("mc_fallback_auth_session");
                await refresh();
                setSubmitting(false);
                toast.success(t.auth.welcomeBack);
                navigate(next, { replace: true });
                return;
              } catch (activateErr: any) {
                setSubmitting(false);
                console.warn("Pending invite auto-activation notice:", activateErr);
                delete credsMap[normalizedEmail];
                localStorage.setItem("mc_invited_user_credentials", JSON.stringify(credsMap));
                localStorage.removeItem("mc_fallback_auth_session");
                toast.error(
                  activateErr?.message ||
                    "This account has not been activated on the server yet. Please open your latest invite link or ask your GM to invite you with Direct Password."
                );
                return;
              }
            }

            // Never log into a fake offline session with no Supabase JWT (which causes 0 live data).
            delete credsMap[normalizedEmail];
            localStorage.setItem("mc_invited_user_credentials", JSON.stringify(credsMap));
            localStorage.removeItem("mc_fallback_auth_session");
            toast.error(
              "This account is not yet activated in the live database. Please accept your latest invite link or ask your GM to create it with Direct Password."
            );
            return;
          }
        }
      } catch (checkErr) {
        console.warn("Pending invite login check notice:", checkErr);
      }

      if (
        error.message?.toLowerCase().includes("email not confirmed") ||
        (error as any).code === "email_not_confirmed"
      ) {
        setUnconfirmedEmail(normalizedEmail);
        toast.error(
          isSwahili
            ? "Barua pepe haijathibitishwa. Tafadhali thibitisha kiungo ulichotumiwa au bofya kutuma tena."
            : "Email not confirmed yet. Click the confirmation link sent to your inbox/spam (or Resend below) once, then sign in."
        );
      } else {
        toast.error(error.message);
      }
      return;
    }
    if (typeof window !== "undefined") {
      localStorage.removeItem("mc_fallback_auth_session");
    }
    await refresh();
    toast.success(t.auth.welcomeBack);
    navigate(next, { replace: true });
  };

  const handleResendConfirmation = async (targetEmail?: string) => {
    const emailToUse = targetEmail || unconfirmedEmail || getValues("email");
    if (!emailToUse || !emailToUse.includes("@")) {
      toast.error("Please enter a valid email address first");
      return;
    }
    setResending(true);
    const { error } = await supabase.auth.resend({
      type: "signup",
      email: emailToUse.trim(),
      options: {
        emailRedirectTo: `${window.location.origin}/dashboard`,
      },
    });
    setResending(false);
    if (error) {
      toast.error(error.message);
    } else {
      toast.success(
        isSwahili
          ? `Barua pepe imetumwa kwa ${emailToUse}. Hakikisha kuangalia kwenye folda ya Spam/Junk!`
          : `Verification email sent to ${emailToUse}. Please check your Inbox and Spam/Junk folder!`
      );
    }
  };

  return (
    <div className="grid min-h-screen md:grid-cols-2">
      {/* Left: form */}
      <div className="relative flex items-center justify-center px-4 py-10">
        <div className="absolute left-4 top-4 flex items-center gap-2">
          <Button asChild variant="ghost" size="sm">
            <Link to="/">
              <ArrowLeft className="mr-1 h-4 w-4" /> {t.common.back}
            </Link>
          </Button>
        </div>
        <div className="absolute right-4 top-4">
          <LanguageSwitcher />
        </div>

        <div className="w-full max-w-sm">
          <div className="mb-6 flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary text-primary-foreground">
              <Wrench className="h-5 w-5" />
            </div>
            <span className="text-xl font-semibold">{t.common.appName}</span>
          </div>
          <h1 className="mb-1 text-3xl font-bold tracking-tight">
            {t.auth.welcomeBack}
          </h1>
          <p className="mb-6 text-sm text-muted-foreground">
            {t.auth.welcomeSub}
          </p>

          {next.startsWith("/accept-invite/") && (
            <div className="mb-4 rounded-xl border border-primary/30 bg-primary/10 p-3.5 text-xs text-primary flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 shrink-0" />
              <span>Sign in to accept your team invitation and access your new organisation.</span>
            </div>
          )}

          {unconfirmedEmail && (
            <div className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-900 dark:text-amber-200 animate-fade-in">
              <p className="font-semibold mb-1">
                {isSwahili ? "Uthibitisho wa Barua Pepe Unahitajika" : "Email Verification Pending"}
              </p>
              <p className="mb-3 opacity-90 leading-relaxed">
                {isSwahili
                  ? `Barua pepe ya kuthibitisha ilitumwa kwa ${unconfirmedEmail}. Hakikisha kuangalia pia folda ya Spam/Junk.`
                  : `A confirmation link was sent to ${unconfirmedEmail}. If you haven't received it, please check your Spam or Junk folder.`}
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleResendConfirmation(unconfirmedEmail)}
                disabled={resending}
                className="w-full bg-background/80 hover:bg-background text-xs"
              >
                {resending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                {isSwahili ? "Tuma Kiungo cha Uthibitisho Tena" : "Resend Verification Email"}
              </Button>
            </div>
          )}

          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="email">{t.auth.email}</Label>
              <Input
                id="email"
                type="email"
                autoComplete="email"
                {...register("email")}
              />
              {errors.email && (
                <p className="text-xs text-destructive">
                  {errors.email.message}
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="password">{t.auth.password}</Label>
                <Link
                  to="/forgot-password"
                  className="text-xs font-medium text-primary hover:underline"
                >
                  {t.auth.forgotPassword}
                </Link>
              </div>
              <div className="relative">
                <Input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  className="pr-10"
                  {...register("password")}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  title={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {errors.password && (
                <p className="text-xs text-destructive">
                  {errors.password.message}
                </p>
              )}
            </div>
            <Button
              type="submit"
              className="h-11 w-full text-base"
              disabled={submitting}
              style={{ background: "var(--gradient-primary)" }}
            >
              {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {t.common.login}
            </Button>
          </form>

          <div className="mt-4 text-center">
            <button
              type="button"
              onClick={() => handleResendConfirmation()}
              className="text-xs text-muted-foreground hover:text-primary transition-colors underline underline-offset-4"
            >
              {isSwahili ? "Hukupokea barua pepe ya uthibitisho? Bofya kutuma tena" : "Didn't receive verification email? Click to resend"}
            </button>
          </div>

          <p className="mt-6 text-center text-sm text-muted-foreground">
            {t.auth.noAccount}{" "}
            <Link
              to="/signup"
              className="font-medium text-primary hover:underline"
            >
              {t.auth.createOne} / {isSwahili ? "Omba Kujiunga" : "Request Access"}
            </Link>
          </p>
        </div>
      </div>

      {/* Right: brand panel */}
      <div
        className="hidden md:flex md:flex-col md:items-center md:justify-center md:p-12 md:text-primary-foreground"
        style={{ background: "var(--gradient-primary)" }}
      >
        <div className="max-w-md text-center">
          <Wrench className="mx-auto mb-6 h-12 w-12 opacity-90" />
          <h2 className="text-3xl font-bold leading-tight">{t.home.tagline}</h2>
          <p className="mt-3 text-sm opacity-90">{t.home.hero}</p>
        </div>
      </div>
    </div>
  );
}
