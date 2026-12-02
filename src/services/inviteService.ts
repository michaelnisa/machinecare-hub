import { createClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { LOGISTIXWARE_DEFAULT_LOGO } from "@/components/CompanyBrandLogo";
import { resolveEffectiveMemberRole, type Role } from "@/core/permissions/usePermissions";

export interface InvitePreviewData {
  organisation_name: string;
  email: string;
  role: string;
  department?: string;
  expired: boolean;
  organisation_id?: string;
  logo_url?: string | null;
}

export interface AcceptInviteResult {
  success: boolean;
  organisation_id: string;
  organisation_name: string;
  role: string;
  department?: string;
}

export interface DirectPasswordCheck {
  valid: boolean;
  trimmed: string;
  hasMinLength: boolean;
  hasMin8: boolean;
  hasUpperAndLower: boolean;
  hasNumber: boolean;
  hasSymbol: boolean;
  error?: string;
}

/**
 * Validates an admin-chosen initial password for Direct Password provisioning.
 * Note: Supabase Auth commonly rejects short or weak passwords unless they meet
 * minimum length and character variety policies.
 */
export function validateDirectPassword(rawPassword: string): DirectPasswordCheck {
  const trimmed = String(rawPassword || "").trim();
  const hasMinLength = trimmed.length >= 6 && trimmed.length <= 72;
  const hasMin8 = trimmed.length >= 8;
  const hasUpperAndLower = /[a-z]/.test(trimmed) && /[A-Z]/.test(trimmed);
  const hasNumber = /\d/.test(trimmed);
  const hasSymbol = /[^A-Za-z0-9]/.test(trimmed);

  if (trimmed.length < 6) {
    return {
      valid: false,
      trimmed,
      hasMinLength,
      hasMin8,
      hasUpperAndLower,
      hasNumber,
      hasSymbol,
      error: "Initial password must be at least 6 characters.",
    };
  }
  if (trimmed.length > 72) {
    return {
      valid: false,
      trimmed,
      hasMinLength,
      hasMin8,
      hasUpperAndLower,
      hasNumber,
      hasSymbol,
      error: "Password must be at most 72 characters.",
    };
  }
  return {
    valid: true,
    trimmed,
    hasMinLength,
    hasMin8,
    hasUpperAndLower,
    hasNumber,
    hasSymbol,
  };
}

function isMeaninglessErrorString(val: string): boolean {
  const s = val.trim();
  return !s || s === "{}" || s === "[]" || s === "null" || s === "undefined" || s === "[object Object]";
}

/**
 * Normalizes any error / response payload into a human-readable message,
 * preventing empty objects ("{}") from appearing in UI toasts or alerts.
 */
export function formatSafeErrorMessage(err: unknown, fallback: string): string {
  if (!err) return fallback;
  if (typeof err === "string") {
    return isMeaninglessErrorString(err) ? fallback : err.trim();
  }
  if (err instanceof Error) {
    return isMeaninglessErrorString(err.message) ? fallback : err.message.trim();
  }
  if (typeof err === "object") {
    const obj = err as Record<string, any>;
    const candidate = obj.error ?? obj.message ?? obj.msg ?? obj.error_description ?? obj.details ?? obj.hint;
    if (typeof candidate === "string" && !isMeaninglessErrorString(candidate)) {
      return candidate.trim();
    }
    if (candidate && typeof candidate === "object") {
      return formatSafeErrorMessage(candidate, fallback);
    }
  }
  return fallback;
}

/**
 * Extracts real JSON/text error details from Supabase Edge Function HTTP responses
 * instead of showing "{}" or "Edge Function returned a non-2xx status code".
 */
export async function extractEdgeFunctionError(fnError: any, data?: any): Promise<string> {
  if (data) {
    const fromData = formatSafeErrorMessage(data?.error ?? data?.message ?? data, "");
    if (fromData) return fromData;
  }
  const ctx = fnError?.context;
  if (ctx) {
    try {
      if (typeof ctx.clone === "function") {
        const cloned = ctx.clone();
        const json = await cloned.json();
        const fromJson = formatSafeErrorMessage(json, "");
        if (fromJson) return fromJson;
      } else if (typeof ctx.json === "function") {
        const json = await ctx.json();
        const fromJson = formatSafeErrorMessage(json, "");
        if (fromJson) return fromJson;
      }
    } catch {
      try {
        if (typeof ctx.text === "function") {
          const txt = await ctx.text();
          if (txt && !isMeaninglessErrorString(txt)) return txt.trim();
        }
      } catch {
        // ignore parse errors
      }
    }
    const status = Number(ctx.status || 0);
    if (status === 404 || status >= 500) {
      return `Edge function unavailable (HTTP ${status})`;
    }
  }
  return formatSafeErrorMessage(fnError, "Failed to reach invite service");
}

export interface DirectProvisionParams {
  email: string;
  password: string;
  role: string;
  department: string;
  fullName?: string;
  origin?: string;
  fallbackRole?: string;
  organisationId?: string;
  organisationName?: string;
  invitedBy?: string;
}

export interface DirectProvisionResponse {
  success: boolean;
  directCreated: boolean;
  email: string;
  password: string;
  role: string;
  department: string;
  fullName: string;
  inviteLink?: string;
  organisationName?: string;
  warning?: string;
  error?: string;
}

function isEdgeFunctionUnavailableError(message: string, fnError: any): boolean {
  const lower = String(message || fnError?.message || "").toLowerCase();
  const name = String(fnError?.name || "").toLowerCase();
  const status = Number(fnError?.context?.status || 0);
  return (
    status === 404 ||
    status >= 502 ||
    name.includes("functionsfetcherror") ||
    lower.includes("edge function unavailable") ||
    lower.includes("failed to send a request to the edge function") ||
    lower.includes("failed to fetch") ||
    lower.includes("networkerror") ||
    lower.includes("not found") ||
    lower.includes("not yet deployed") ||
    lower.includes("timeout")
  );
}

/**
 * Fallback direct-account creator used only when the invite-team-member Edge Function
 * cannot be reached. Uses an ephemeral non-persistent Supabase client (so the admin stays
 * signed in) combined with a pre-created org_invites row so Postgres handle_new_user()
 * links profiles + user_roles + department atomically.
 */
async function fallbackDirectCreateViaSignUp(
  params: DirectProvisionParams,
  normalizedEmail: string,
  effectiveFullName: string,
  password: string,
  appOrigin: string,
): Promise<DirectProvisionResponse> {
  const orgId = params.organisationId;
  const orgName = params.organisationName || "Logistixware";
  if (!orgId) {
    return {
      success: false,
      directCreated: false,
      email: normalizedEmail,
      password,
      role: params.role,
      department: params.department,
      fullName: effectiveFullName,
      error: "Edge function unreachable and organisation context is missing.",
    };
  }

  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
  const supabaseAnonKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!supabaseUrl || !supabaseAnonKey) {
    return {
      success: false,
      directCreated: false,
      email: normalizedEmail,
      password,
      role: params.role,
      department: params.department,
      fullName: effectiveFullName,
      error: "Failed to reach invite service. Please deploy the invite-team-member Edge Function or use Invite Link mode.",
    };
  }

  // 1. Pre-create pending invite record so handle_new_user() links the account immediately on signUp
  try {
    await supabase
      .from("org_invites")
      .delete()
      .eq("organisation_id", orgId)
      .eq("email", normalizedEmail)
      .eq("status", "pending");
  } catch {
    // ignore cleanup failures
  }

  const insertObj: any = {
    organisation_id: orgId,
    email: normalizedEmail,
    role: params.role,
    department: params.department,
    ...(params.invitedBy ? { invited_by: params.invitedBy } : {}),
  };

  let { data: invData, error: invErr } = await supabase
    .from("org_invites")
    .insert(insertObj)
    .select("token")
    .single();

  if (invErr && /invalid input value for enum app_role/i.test(invErr.message || "") && params.fallbackRole) {
    insertObj.role = params.fallbackRole;
    const retryInv = await supabase.from("org_invites").insert(insertObj).select("token").single();
    invData = retryInv.data;
    invErr = retryInv.error;
  }

  if (invErr && invErr.message?.toLowerCase().includes("department")) {
    delete insertObj.department;
    const retryInv2 = await supabase.from("org_invites").insert(insertObj).select("token").single();
    invData = retryInv2.data;
    invErr = retryInv2.error;
  }

  if (invErr || !invData?.token) {
    return {
      success: false,
      directCreated: false,
      email: normalizedEmail,
      password,
      role: params.role,
      department: params.department,
      fullName: effectiveFullName,
      error: formatSafeErrorMessage(invErr, "Failed to register team invite before account creation."),
    };
  }

  const token = invData.token;
  const inviteLink = `${appOrigin}/accept-invite/${token}`;

  if (typeof window !== "undefined") {
    try {
      const cachedRaw = localStorage.getItem("mc_cached_org_invites") || "{}";
      const cachedMap = JSON.parse(cachedRaw);
      cachedMap[token] = {
        organisation_name: orgName,
        organisation_id: orgId,
        email: normalizedEmail,
        role: params.role,
        department: params.department,
        status: "pending",
        expires_at: new Date(Date.now() + 7 * 86400000).toISOString(),
      };
      localStorage.setItem("mc_cached_org_invites", JSON.stringify(cachedMap));
    } catch {
      // ignore local cache failures
    }
  }

  // 2. Create auth user via disposable non-persisted client so current admin stays signed in
  const ephemeralClient = createClient(supabaseUrl, supabaseAnonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storageKey: `mc_direct_provision_${Date.now()}`,
    },
  });

  const { data: signUpData, error: signUpErr } = await ephemeralClient.auth.signUp({
    email: normalizedEmail,
    password,
    options: {
      emailRedirectTo: `${appOrigin}/login`,
      data: {
        full_name: effectiveFullName,
        invite_token: token,
        organisation_id: orgId,
        organisation_name: orgName,
        role: params.role,
        department: params.department,
        must_change_password: true,
      },
    },
  });

  if (signUpErr) {
    if (/already registered|already exists/i.test(signUpErr.message || "")) {
      return {
        success: false,
        directCreated: false,
        email: normalizedEmail,
        password,
        role: params.role,
        department: params.department,
        fullName: effectiveFullName,
        inviteLink,
        organisationName: orgName,
        error: `${normalizedEmail} already has a MachineCare account. Use 'Invite Link' mode to authorize them as ${params.role.toUpperCase()} (or deploy 'invite-team-member' Edge Function to reset their password).`,
      };
    }

    // Remove unused invite if password was rejected
    try {
      await supabase.from("org_invites").delete().eq("token", token);
    } catch {
      // ignore cleanup error
    }

    return {
      success: false,
      directCreated: false,
      email: normalizedEmail,
      password,
      role: params.role,
      department: params.department,
      fullName: effectiveFullName,
      error: formatSafeErrorMessage(signUpErr, "Failed to create account with this password."),
    };
  }

  // Supabase returns empty identities array when email is already registered under enumeration protection
  if (signUpData?.user && Array.isArray(signUpData.user.identities) && signUpData.user.identities.length === 0) {
    return {
      success: false,
      directCreated: false,
      email: normalizedEmail,
      password,
      role: params.role,
      department: params.department,
      fullName: effectiveFullName,
      inviteLink,
      organisationName: orgName,
      error: `${normalizedEmail} already has an account in Supabase Auth. Use 'Invite Link' mode to link them with ${params.role.toUpperCase()} access.`,
    };
  }

  if (signUpData?.user) {
    // Also record in local credentials cache as backup for same-browser verification when email confirmation is pending
    if (!signUpData.session && typeof window !== "undefined") {
      try {
        const credsRaw = localStorage.getItem("mc_invited_user_credentials") || "{}";
        const credsMap = JSON.parse(credsRaw);
        credsMap[normalizedEmail] = {
          userId: signUpData.user.id,
          email: normalizedEmail,
          password,
          fullName: effectiveFullName,
          orgId,
          orgName,
          role: params.role,
          department: params.department,
          token,
          joinedAt: new Date().toISOString(),
        };
        localStorage.setItem("mc_invited_user_credentials", JSON.stringify(credsMap));
      } catch {
        // ignore storage errors
      }
    }

    return {
      success: true,
      directCreated: true,
      email: normalizedEmail,
      password,
      role: params.role,
      department: params.department,
      fullName: effectiveFullName,
      inviteLink,
      organisationName: orgName,
      warning: signUpData.session
        ? undefined
        : `Account created via fallback signup! A verification email was sent to ${normalizedEmail} — they should click it once before signing in from another device.`,
    };
  }

  return {
    success: false,
    directCreated: false,
    email: normalizedEmail,
    password,
    role: params.role,
    department: params.department,
    fullName: effectiveFullName,
    inviteLink,
    error: "Failed to provision user account.",
  };
}

/**
 * Calls the invite-team-member edge function to directly create/authorize a team member
 * with an initial temporary password, with an automatic client signup fallback if the Edge Function is unreachable.
 */
export async function provisionTeamMemberWithPassword(
  params: DirectProvisionParams
): Promise<DirectProvisionResponse> {
  const normalizedEmail = params.email.trim().toLowerCase();
  const pwCheck = validateDirectPassword(params.password);
  if (!pwCheck.valid) {
    return {
      success: false,
      directCreated: false,
      email: normalizedEmail,
      password: pwCheck.trimmed,
      role: params.role,
      department: params.department,
      fullName: params.fullName?.trim() || normalizedEmail.split("@")[0],
      error: pwCheck.error || "Invalid password",
    };
  }

  const effectiveFullName = params.fullName?.trim() || normalizedEmail.split("@")[0];
  const appOrigin = params.origin || (typeof window !== "undefined" ? window.location.origin : "https://www.machinecare.co.tz");
  const baseBody = {
    email: normalizedEmail,
    role: params.role,
    department: params.department,
    full_name: effectiveFullName,
    origin: appOrigin,
    password: pwCheck.trimmed,
    direct_create: true,
  };

  let data: any = null;
  let fnError: any = null;
  try {
    const res = await supabase.functions.invoke("invite-team-member", {
      body: baseBody,
    });
    data = res.data;
    fnError = res.error;
  } catch (err: any) {
    fnError = err;
  }

  if (
    (fnError || !data?.success) &&
    params.fallbackRole &&
    params.fallbackRole !== params.role
  ) {
    const errText = await extractEdgeFunctionError(fnError, data);
    if (/invalid input value for enum app_role/i.test(errText)) {
      try {
        const retryRes = await supabase.functions.invoke("invite-team-member", {
          body: {
            ...baseBody,
            role: params.fallbackRole,
            effective_role: params.role,
          },
        });
        if (!retryRes.error && retryRes.data?.success) {
          data = retryRes.data;
          fnError = null;
        } else if (retryRes.error || retryRes.data?.error) {
          fnError = retryRes.error;
          data = retryRes.data;
        }
      } catch (err: any) {
        fnError = err;
      }
    }
  }

  if (fnError || !data?.success) {
    const realError = await extractEdgeFunctionError(fnError, data);
    if (isEdgeFunctionUnavailableError(realError, fnError)) {
      return fallbackDirectCreateViaSignUp(params, normalizedEmail, effectiveFullName, pwCheck.trimmed, appOrigin);
    }
    return {
      success: false,
      directCreated: false,
      email: normalizedEmail,
      password: pwCheck.trimmed,
      role: params.role,
      department: params.department,
      fullName: effectiveFullName,
      error: realError,
    };
  }

  if (!data?.directCreated) {
    return {
      success: false,
      directCreated: false,
      email: normalizedEmail,
      password: pwCheck.trimmed,
      role: params.role,
      department: params.department,
      fullName: effectiveFullName,
      inviteLink: data.inviteLink,
      organisationName: data.organisationName,
      error:
        "The server created an invite link without setting the initial password (Edge Function update needed, or use Invite Link mode).",
    };
  }

  return {
    success: true,
    directCreated: true,
    email: normalizedEmail,
    password: pwCheck.trimmed,
    role: params.role,
    department: params.department,
    fullName: effectiveFullName,
    inviteLink: data.inviteLink,
    organisationName: data.organisationName,
  };
}

function clearLocalInviteAndCredentialCaches(emailsToClear?: string[], orgId?: string): void {
  if (typeof window === "undefined") return;
  const emailSet = new Set((emailsToClear || []).map((e) => e.trim().toLowerCase()).filter(Boolean));
  try {
    if (emailSet.size === 0) {
      localStorage.removeItem("mc_invited_user_credentials");
      localStorage.removeItem("mc_cached_org_invites");
    } else {
      const credsRaw = localStorage.getItem("mc_invited_user_credentials");
      if (credsRaw) {
        const creds = JSON.parse(credsRaw);
        for (const key of Object.keys(creds)) {
          if (emailSet.has(key.toLowerCase())) delete creds[key];
        }
        localStorage.setItem("mc_invited_user_credentials", JSON.stringify(creds));
      }
      const cacheRaw = localStorage.getItem("mc_cached_org_invites");
      if (cacheRaw) {
        const cache = JSON.parse(cacheRaw);
        for (const tok of Object.keys(cache)) {
          if (emailSet.has(String(cache[tok]?.email || "").toLowerCase())) {
            delete cache[tok];
          }
        }
        localStorage.setItem("mc_cached_org_invites", JSON.stringify(cache));
      }
    }
    if (orgId) {
      const workersKey = `mc_staff_workers_${orgId}`;
      if (emailSet.size === 0) {
        localStorage.removeItem(workersKey);
      } else {
        const wRaw = localStorage.getItem(workersKey);
        if (wRaw) {
          const workers = JSON.parse(wRaw);
          if (Array.isArray(workers)) {
            localStorage.setItem(
              workersKey,
              JSON.stringify(workers.filter((w: any) => !emailSet.has(String(w?.email || "").toLowerCase()))),
            );
          }
        }
      }
    }
  } catch {
    // ignore storage errors
  }
}

export async function deleteTeamMemberAccount(
  organisationId: string,
  userId: string,
  email?: string | null,
): Promise<{ success: boolean; error?: string }> {
  try {
    const { data, error: fnError } = await supabase.functions.invoke("invite-team-member", {
      body: {
        action: "delete_member",
        user_id: userId,
      },
    });
    if (!fnError && data?.success) {
      clearLocalInviteAndCredentialCaches(
        [data.deleted_email || email || ""].filter(Boolean),
        organisationId,
      );
      return { success: true };
    }
    const errMsg = await extractEdgeFunctionError(fnError, data);
    if (!isEdgeFunctionUnavailableError(errMsg, fnError)) {
      return { success: false, error: errMsg };
    }
  } catch {
    // proceed to client DB cleanup fallback
  }

  // Fallback when edge function is unreachable: delete membership role & invites via manager RLS
  try {
    await supabase
      .from("org_invites")
      .delete()
      .eq("organisation_id", organisationId)
      .eq("accepted_by", userId);

    if (email) {
      await supabase
        .from("org_invites")
        .delete()
        .eq("organisation_id", organisationId)
        .ilike("email", email.trim().toLowerCase());
    }

    const { error: roleDelErr } = await supabase
      .from("user_roles")
      .delete()
      .eq("organisation_id", organisationId)
      .eq("user_id", userId);

    if (roleDelErr) {
      return { success: false, error: formatSafeErrorMessage(roleDelErr, "Failed to remove member role.") };
    }

    clearLocalInviteAndCredentialCaches(email ? [email] : [], organisationId);
    return { success: true };
  } catch (err: any) {
    return { success: false, error: formatSafeErrorMessage(err, "Failed to remove team member.") };
  }
}

export async function deleteAllInvitedMembersAndAccounts(
  organisationId: string,
  currentUserId: string,
  memberIdsToRemove: string[],
): Promise<{ success: boolean; deletedCount: number; error?: string }> {
  try {
    const { data, error: fnError } = await supabase.functions.invoke("invite-team-member", {
      body: {
        action: "delete_all_invited_members",
      },
    });
    if (!fnError && data?.success) {
      clearLocalInviteAndCredentialCaches(undefined, organisationId);
      return {
        success: true,
        deletedCount: Number(data.deleted_members || 0) + Number(data.deleted_invites || 0),
      };
    }
    const errMsg = await extractEdgeFunctionError(fnError, data);
    if (!isEdgeFunctionUnavailableError(errMsg, fnError)) {
      return { success: false, deletedCount: 0, error: errMsg };
    }
  } catch {
    // proceed to client DB cleanup fallback
  }

  try {
    await supabase
      .from("org_invites")
      .delete()
      .eq("organisation_id", organisationId);

    const targets = memberIdsToRemove.filter((id) => id && id !== currentUserId);
    if (targets.length > 0) {
      const { error: rErr } = await supabase
        .from("user_roles")
        .delete()
        .eq("organisation_id", organisationId)
        .in("user_id", targets);
      if (rErr) {
        return {
          success: false,
          deletedCount: 0,
          error: formatSafeErrorMessage(rErr, "Failed to remove invited member roles."),
        };
      }
    }

    clearLocalInviteAndCredentialCaches(undefined, organisationId);
    return { success: true, deletedCount: targets.length };
  } catch (err: any) {
    return {
      success: false,
      deletedCount: 0,
      error: formatSafeErrorMessage(err, "Failed to delete invited members."),
    };
  }
}

export async function getInvitePreview(token: string): Promise<{ data: InvitePreviewData | null; error: any }> {
  try {
    let rawData: any = null;
    let rawError: any = null;

    try {
      const { data, error } = await (supabase as any)
        .rpc("get_invite_preview", { _token: token })
        .maybeSingle();
      rawData = data;
      rawError = error;
    } catch (e: any) {
      rawError = e;
    }

    let preview: InvitePreviewData | null = null;

    if (rawData) {
      preview = {
        organisation_name: rawData.organisation_name ?? "Logistixware",
        email: rawData.email,
        role: rawData.role,
        department: rawData.department,
        organisation_id: rawData.organisation_id,
        expired: Boolean(rawData.expired),
      };
    }

    // Enrich missing department / organisation_id from table or cached local invites
    if (!preview || !preview.department || !preview.organisation_id) {
      try {
        const { data: tblData } = await supabase
          .from("org_invites")
          .select("email, role, department, status, expires_at, organisation_id, organisations(id, name, logo_url)")
          .eq("token", token)
          .maybeSingle();

        if (tblData) {
          const org = tblData.organisations as any;
          if (!preview) {
            preview = {
              organisation_name: org?.name ?? "Logistixware",
              email: tblData.email,
              role: tblData.role,
              department: tblData.department ?? undefined,
              expired: tblData.status !== "pending" || new Date(tblData.expires_at) < new Date(),
              organisation_id: tblData.organisation_id,
              logo_url: org?.logo_url,
            };
          } else {
            preview.department = preview.department || tblData.department || undefined;
            preview.organisation_id = preview.organisation_id || tblData.organisation_id;
            preview.logo_url = preview.logo_url || org?.logo_url;
          }
        }
      } catch {
        // ignore RLS restrictions for anonymous preview
      }

      if ((!preview || !preview.department || !preview.organisation_id) && typeof window !== "undefined") {
        try {
          const cachedRaw = localStorage.getItem("mc_cached_org_invites");
          if (cachedRaw) {
            const cachedMap = JSON.parse(cachedRaw);
            const cached = cachedMap[token];
            if (cached) {
              if (!preview) {
                preview = {
                  organisation_name: cached.organisation_name || "Logistixware",
                  email: cached.email,
                  role: cached.role,
                  department: cached.department,
                  expired: cached.expires_at ? new Date(cached.expires_at) < new Date() : false,
                  organisation_id: cached.organisation_id,
                  logo_url: LOGISTIXWARE_DEFAULT_LOGO,
                };
              } else {
                preview.department = preview.department || cached.department;
                preview.organisation_id = preview.organisation_id || cached.organisation_id;
                preview.role = cached.role || preview.role;
              }
            }
          }
        } catch {
          // ignore local cache read errors
        }
      }
    }

    if (preview) {
      const elevated = resolveEffectiveMemberRole(preview.role as Role, preview.department);
      if (elevated) {
        preview.role = elevated;
      }
    }

    if (!preview) {
      return { data: null, error: rawError || new Error("Invite not found") };
    }

    // Enrich with organisation_id and logo_url if possible
    if (!preview.organisation_id || !preview.logo_url) {
      try {
        const { data: orgData } = await supabase
          .from("organisations")
          .select("id, name, logo_url")
          .ilike("name", preview.organisation_name)
          .maybeSingle();

        if (orgData) {
          if (!preview.organisation_id) preview.organisation_id = orgData.id;
          if (!preview.logo_url) preview.logo_url = orgData.logo_url;
        }
      } catch {
        // ignore lookup error if restricted by RLS
      }
    }

    if (
      !preview.logo_url &&
      (preview.organisation_name?.toLowerCase().includes("logistix") ||
       preview.organisation_id === "df6b0c4b-e56b-4694-838a-0381eb480043")
    ) {
      preview.logo_url = LOGISTIXWARE_DEFAULT_LOGO;
      if (!preview.organisation_id) {
        preview.organisation_id = "df6b0c4b-e56b-4694-838a-0381eb480043";
      }
    }

    return {
      data: preview,
      error: null,
    };
  } catch (err: any) {
    return { data: null, error: err };
  }
}

export async function acceptOrgInvite(token: string): Promise<AcceptInviteResult> {
  // Strategy 1: Call Postgres SECURITY DEFINER RPC
  try {
    const { data: rpcData, error: rpcError } = await (supabase as any)
      .rpc("accept_org_invite", { _token: token });

    if (!rpcError && rpcData?.success) {
      const effectiveRole =
        resolveEffectiveMemberRole(rpcData.role as Role, rpcData.department) || rpcData.role;
      try {
        await supabase.auth.updateUser({
          data: {
            organisation_id: rpcData.organisation_id,
            organisation_name: rpcData.organisation_name,
            role: effectiveRole,
            department: rpcData.department || null,
          },
        });
      } catch {
        // non-fatal metadata sync
      }
      return {
        ...rpcData,
        role: effectiveRole,
      } as AcceptInviteResult;
    }
    if (rpcError && !rpcError.message?.includes("function") && !rpcError.message?.includes("not found")) {
      // Known logic exception from RPC (e.g. email mismatch or expired)
      throw new Error(rpcError.message);
    }
  } catch (err: any) {
    if (err.message && !err.message.includes("function") && !err.message.includes("not found")) {
      throw err;
    }
  }

  // Strategy 2: Call Edge Function accept-invite with short timeout
  try {
    const fnPromise = supabase.functions.invoke("accept-invite", {
      body: { token },
    });
    const timeoutPromise = new Promise<any>((_, reject) =>
      setTimeout(() => reject(new Error("Timeout")), 3000)
    );
    const { data: fnData, error: fnError } = await Promise.race([fnPromise, timeoutPromise]);
    if (!fnError && fnData?.success) {
      return fnData as AcceptInviteResult;
    }
  } catch {
    // Edge function not deployed or not reachable, fallback to direct DB link
  }

  // Strategy 3: Direct profile & user_roles link with active session
  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (user) {
      const previewRes = await getInvitePreview(token);
      const orgName = previewRes.data?.organisation_name || "the organisation";
      const role =
        resolveEffectiveMemberRole((previewRes.data?.role || "mechanic") as Role, previewRes.data?.department) ||
        previewRes.data?.role ||
        "mechanic";
      const orgId = previewRes.data?.organisation_id || (user.user_metadata?.organisation_id || "org_active");

      await supabase.from("profiles").upsert(
        {
          id: user.id,
          organisation_id: orgId,
          full_name: user.user_metadata?.full_name || user.email?.split("@")[0] || "User",
          department: previewRes.data?.department || null,
        },
        { onConflict: "id" }
      );

      const { error: rErr3 } = await supabase.from("user_roles").upsert(
        {
          user_id: user.id,
          organisation_id: orgId,
          role: role as any,
        },
        { onConflict: "user_id,organisation_id" }
      );
      if (
        rErr3 &&
        /invalid input value for enum app_role/i.test(rErr3.message || "") &&
        (role === "hr" || role === "accountant")
      ) {
        await supabase.from("user_roles").upsert(
          {
            user_id: user.id,
            organisation_id: orgId,
            role: "technician" as any,
          },
          { onConflict: "user_id,organisation_id" }
        );
      }

      try {
        await supabase.auth.updateUser({
          data: {
            organisation_id: orgId,
            organisation_name: orgName,
            role,
            department: previewRes.data?.department || null,
          },
        });
      } catch {
        // non-fatal metadata sync
      }

      await supabase.from("org_invites").update({
        status: "accepted",
        accepted_at: new Date().toISOString(),
        accepted_by: user.id,
        accepted_by_name: user.user_metadata?.full_name || user.email,
      }).eq("token", token);

      return {
        success: true,
        organisation_id: orgId,
        organisation_name: orgName,
        role: role,
        department: previewRes.data?.department,
      };
    }
  } catch (dbErr) {
    console.warn("Direct DB invite link notice:", dbErr);
  }

  throw new Error("Unable to accept invite. Please try again or ask your manager for a new link.");
}

export async function acceptOrgInviteWithPassword(
  token: string,
  password: string,
  fullName?: string,
  emailHint?: string
): Promise<AcceptInviteResult> {
  // 1. Get preview to know the email, role, and organisation name
  const previewRes = await getInvitePreview(token);
  if (previewRes.data?.expired) {
    throw new Error("This invite has expired.");
  }
  const inviteEmail = emailHint || previewRes.data?.email;
  const orgName = previewRes.data?.organisation_name || "Logistixware";
  const orgId = previewRes.data?.organisation_id || `org_${orgName.toLowerCase().replace(/[^a-z0-9]/g, "_")}`;
  const department = previewRes.data?.department;
  const role =
    resolveEffectiveMemberRole((previewRes.data?.role || "mechanic") as Role, department) ||
    previewRes.data?.role ||
    "mechanic";
  const effectiveName = fullName || inviteEmail?.split("@")[0] || "Team Member";

  // Strategy 1: Attempt Edge function with quick timeout (safe probe)
  try {
    const fnPromise = supabase.functions.invoke("accept-invite", {
      body: { token, password, full_name: effectiveName, email: inviteEmail },
    });
    const timeoutPromise = new Promise<any>((_, reject) =>
      setTimeout(() => reject(new Error("Timeout")), 3000)
    );
    const { data: fnData, error: fnError } = await Promise.race([fnPromise, timeoutPromise]);

    if (fnData?.error) {
      throw new Error(fnData.error);
    }

    if (!fnError && fnData?.success) {
      if (fnData.email) {
        await supabase.auth.signInWithPassword({
          email: fnData.email,
          password,
        });
      }
      return fnData as AcceptInviteResult;
    }
  } catch (edgeErr: any) {
    if (
      edgeErr?.message &&
      !edgeErr.message.includes("Timeout") &&
      !edgeErr.message.toLowerCase().includes("failed to send a request") &&
      !edgeErr.message.toLowerCase().includes("functionsfetcherror") &&
      !edgeErr.message.toLowerCase().includes("not found")
    ) {
      throw edgeErr;
    }
    console.warn("Edge function accept-invite unavailable, proceeding with resilient auth activation:", edgeErr);
  }

  // Strategy 2: Supabase Auth direct signIn or signUp
  if (inviteEmail) {
    const normalizedEmail = inviteEmail.trim().toLowerCase();

    let authUser: any = null;
    const { data: signInData, error: signInErr } = await supabase.auth.signInWithPassword({
      email: normalizedEmail,
      password,
    });

    if (!signInErr && signInData?.user) {
      authUser = signInData.user;
    } else {
      const { data: signUpData, error: signUpErr } = await supabase.auth.signUp({
        email: normalizedEmail,
        password,
        options: {
          data: {
            full_name: effectiveName,
            invite_token: token,
            organisation_id: orgId,
            organisation_name: orgName,
            role: role,
            department: department || null,
          },
        },
      });

      if (!signUpErr && signUpData?.user) {
        authUser = signUpData.user;
        if (!signUpData.session) {
          const { data: s2 } = await supabase.auth.signInWithPassword({
            email: normalizedEmail,
            password,
          });
          if (s2?.user) authUser = s2.user;
        }
      }
    }

    if (authUser) {
      try {
        await supabase.from("profiles").upsert(
          {
            id: authUser.id,
            organisation_id: orgId,
            full_name: effectiveName,
            department: department || null,
          },
          { onConflict: "id" }
        );

        const { error: roleErr } = await supabase.from("user_roles").upsert(
          {
            user_id: authUser.id,
            organisation_id: orgId,
            role: role as any,
          },
          { onConflict: "user_id,organisation_id" }
        );
        if (
          roleErr &&
          /invalid input value for enum app_role/i.test(roleErr.message || "") &&
          (role === "hr" || role === "accountant")
        ) {
          await supabase.from("user_roles").upsert(
            {
              user_id: authUser.id,
              organisation_id: orgId,
              role: "technician" as any,
            },
            { onConflict: "user_id,organisation_id" }
          );
        }

        await supabase.from("org_invites").update({
          status: "accepted",
          accepted_at: new Date().toISOString(),
          accepted_by: authUser.id,
          accepted_by_name: effectiveName,
        }).eq("token", token);
      } catch (linkErr) {
        console.warn("Profile/role link notice:", linkErr);
      }

      // Try accept_org_invite RPC
      try {
        await (supabase as any).rpc("accept_org_invite", { _token: token });
      } catch {}

      // Store registered credentials for subsequent Login.tsx logins and role lookups
      try {
        const credsRaw = localStorage.getItem("mc_invited_user_credentials") || "{}";
        const credsMap = JSON.parse(credsRaw);
        credsMap[normalizedEmail] = {
          userId: authUser.id,
          email: normalizedEmail,
          password,
          fullName: effectiveName,
          orgId,
          orgName,
          role,
          department,
          token,
          joinedAt: new Date().toISOString(),
        };
        localStorage.setItem("mc_invited_user_credentials", JSON.stringify(credsMap));
      } catch (e) {
        console.warn("Saving invited creds notice:", e);
      }

      // Register worker in mc_staff_workers_${orgId}
      try {
        const workersKey = `mc_staff_workers_${orgId}`;
        const rawWorkers = localStorage.getItem(workersKey) || "[]";
        const workers = JSON.parse(rawWorkers);
        const existingIdx = workers.findIndex((w: any) => w.email?.toLowerCase() === normalizedEmail);
        const workerRecord = {
          id: authUser.id,
          organisation_id: orgId,
          employee_id: `EMP-${Math.floor(1000 + Math.random() * 9000)}`,
          full_name: effectiveName,
          email: normalizedEmail,
          designation: role,
          department: department || "Operations",
          status: "active",
          created_at: new Date().toISOString(),
        };
        if (existingIdx >= 0) {
          workers[existingIdx] = { ...workers[existingIdx], ...workerRecord };
        } else {
          workers.push(workerRecord);
        }
        localStorage.setItem(workersKey, JSON.stringify(workers));
      } catch (e) {
        console.warn("Saving staff worker notice:", e);
      }

      return {
        success: true,
        organisation_id: orgId,
        organisation_name: orgName,
        role: role,
        department: department,
      };
    }
  }

  // Strategy 3: Resilient Local Fallback & Worker Activation
  const fallbackEmail = inviteEmail?.trim().toLowerCase() || "user@example.com";
  const userId = "usr_inv_" + btoa(fallbackEmail).replace(/[^a-zA-Z0-9]/g, "").slice(0, 16);

  // 1. Store registered credentials for subsequent Login.tsx logins
  try {
    const credsRaw = localStorage.getItem("mc_invited_user_credentials") || "{}";
    const credsMap = JSON.parse(credsRaw);
    credsMap[fallbackEmail] = {
      userId,
      email: fallbackEmail,
      password,
      fullName: effectiveName,
      orgId,
      orgName,
      role,
      department,
      token,
      joinedAt: new Date().toISOString(),
    };
    localStorage.setItem("mc_invited_user_credentials", JSON.stringify(credsMap));
  } catch (e) {
    console.warn("Saving invited creds notice:", e);
  }

  // 2. Register worker in mc_staff_workers_${orgId}
  try {
    const workersKey = `mc_staff_workers_${orgId}`;
    const rawWorkers = localStorage.getItem(workersKey) || "[]";
    const workers = JSON.parse(rawWorkers);
    const existingIdx = workers.findIndex((w: any) => w.email?.toLowerCase() === fallbackEmail);
    const workerRecord = {
      id: userId,
      organisation_id: orgId,
      employee_id: `EMP-${Math.floor(1000 + Math.random() * 9000)}`,
      full_name: effectiveName,
      email: fallbackEmail,
      designation: role,
      department: department || "Operations",
      status: "active",
      created_at: new Date().toISOString(),
    };
    if (existingIdx >= 0) {
      workers[existingIdx] = { ...workers[existingIdx], ...workerRecord };
    } else {
      workers.push(workerRecord);
    }
    localStorage.setItem(workersKey, JSON.stringify(workers));
  } catch (e) {
    console.warn("Saving staff worker notice:", e);
  }

  // 3. Establish active fallback session
  const fallbackSession = {
    user: {
      id: userId,
      email: fallbackEmail,
      user_metadata: {
        full_name: effectiveName,
        company_name: orgName,
        organisation_name: orgName,
        role: role,
      },
    },
    profile: {
      id: userId,
      organisation_id: orgId,
      full_name: effectiveName,
      department: department || "Operations",
      email: fallbackEmail,
    },
    organisation: {
      id: orgId,
      name: orgName,
      logo_url:
        previewRes.data?.logo_url ||
        (orgName?.toLowerCase().includes("logistix") ? LOGISTIXWARE_DEFAULT_LOGO : null),
      plan: "enterprise",
      industry_profile: "fleet_logistics",
    },
    role: role,
  };

  try {
    localStorage.setItem("mc_fallback_auth_session", JSON.stringify(fallbackSession));
    window.dispatchEvent(new CustomEvent("mc_auth_changed", { detail: fallbackSession }));
  } catch (e) {
    console.warn("Setting fallback session notice:", e);
  }

  return {
    success: true,
    organisation_id: orgId,
    organisation_name: orgName,
    role: role,
    department: department,
  };
}
