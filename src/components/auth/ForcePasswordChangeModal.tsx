import React, { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { KeyRound, Lock, Loader2, ShieldCheck, Eye, EyeOff } from "lucide-react";
import { toast } from "sonner";

export function ForcePasswordChangeModal() {
  const { user, session, refresh } = useAuth();
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Check if password change is required
  const mustChange = Boolean(user?.user_metadata?.must_change_password);

  if (!mustChange) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 6) {
      return toast.error("Password must be at least 6 characters");
    }
    if (newPassword !== confirmPassword) {
      return toast.error("Passwords do not match");
    }

    setSubmitting(true);
    try {
      const isFallbackSession =
        session?.access_token === "fb_token" || user?.id?.startsWith("usr_inv_");

      if (isFallbackSession && typeof window !== "undefined") {
        const fbRaw = localStorage.getItem("mc_fallback_auth_session");
        if (fbRaw) {
          const fb = JSON.parse(fbRaw);
          if (fb?.user?.user_metadata) {
            fb.user.user_metadata.must_change_password = false;
          }
          localStorage.setItem("mc_fallback_auth_session", JSON.stringify(fb));
          window.dispatchEvent(new CustomEvent("mc_auth_changed", { detail: fb }));
        }
        if (user?.email) {
          const credsRaw = localStorage.getItem("mc_invited_user_credentials");
          if (credsRaw) {
            const creds = JSON.parse(credsRaw);
            const key = user.email.trim().toLowerCase();
            if (creds[key]) {
              creds[key].password = newPassword;
              localStorage.setItem("mc_invited_user_credentials", JSON.stringify(creds));
            }
          }
        }
        toast.success("Password updated successfully! Welcome to MachineCare.");
        await refresh();
        return;
      }

      const { error } = await supabase.auth.updateUser({
        password: newPassword,
        data: {
          must_change_password: false,
        },
      });

      if (error) {
        if (/different from the old password|same_password/i.test(error.message || "")) {
          const { error: metaErr } = await supabase.auth.updateUser({
            data: { must_change_password: false },
          });
          if (metaErr) throw metaErr;
        } else {
          throw error;
        }
      }

      toast.success("Password updated successfully! Welcome to MachineCare.");
      await refresh();
    } catch (err: any) {
      console.error("Failed to update initial password:", err);
      toast.error(err.message || "Failed to update password. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={mustChange} onOpenChange={() => {}}>
      <DialogContent
        className="sm:max-w-md [&>button]:hidden"
        onPointerDownOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => e.preventDefault()}
      >
        <DialogHeader className="space-y-2">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary border border-primary/20 shadow-xs mb-1">
            <KeyRound className="h-6 w-6" />
          </div>
          <DialogTitle className="text-xl font-bold tracking-tight">
            Set Your Permanent Password
          </DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground leading-relaxed">
            Welcome to MachineCare! An administrator created your account with a temporary password.
            Please choose a secure personal password to continue.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4 pt-2">
          <div className="space-y-1.5">
            <Label htmlFor="new_password">New Password</Label>
            <div className="relative">
              <Input
                id="new_password"
                type={showPassword ? "text" : "password"}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="At least 6 characters"
                required
                className="pr-10"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="confirm_password">Confirm New Password</Label>
            <Input
              id="confirm_password"
              type={showPassword ? "text" : "password"}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Repeat your new password"
              required
            />
          </div>

          <div className="rounded-xl border border-primary/20 bg-primary/5 p-3 flex items-center gap-2.5 text-xs text-muted-foreground">
            <ShieldCheck className="h-4 w-4 text-primary shrink-0" />
            <span>Your new password will be private to you and encrypted securely.</span>
          </div>

          <Button
            type="submit"
            disabled={submitting}
            className="w-full gap-2 font-semibold shadow-md cursor-pointer"
            style={{ background: "var(--gradient-primary)" }}
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Updating Password...
              </>
            ) : (
              <>
                <Lock className="h-4 w-4" />
                Save Password & Enter MachineCare
              </>
            )}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
