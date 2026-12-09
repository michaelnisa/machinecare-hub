import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  FLEET_ROLE_TITLES,
  FLEET_ROLE_DESCRIPTIONS,
  getFriendlyInviteRoleTitle,
  resolveDepartmentScope,
  resolveEffectiveMemberRole,
  resolveRoleFromDepartment,
  isRouteAllowedForScope,
} from "@/core/permissions/usePermissions";
import {
  acceptOrgInviteWithPassword,
  buildInviteLink,
  deleteAllInvitedMembersAndAccounts,
  deleteTeamMemberAccount,
  extractEdgeFunctionError,
  formatSafeErrorMessage,
  getInvitePreview,
  getLocalMemberPositions,
  getRemovedTeamMembers,
  linkExistingMemberByEmail,
  parseInviteLinkHints,
  provisionTeamMemberWithPassword,
  updateMemberAccessAndPosition,
  validateDirectPassword,
} from "@/services/inviteService";
import { createClient } from "@supabase/supabase-js";
import { getHrEmployees, getLeaveBalances, syncHrDataFromCloud } from "@/services/hrService";
import { syncAllOrgDataFromCloud } from "@/services/orgCloudSyncService";

vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => ({
    auth: {
      signUp: vi.fn(async ({ email }: any) => ({
        data: {
          user: { id: "usr-ephemeral-hr", email, identities: [{ id: "id-1" }] },
          session: { access_token: "ephemeral-tok" },
        },
        error: null,
      })),
    },
  })),
}));

vi.mock("@/integrations/supabase/client", () => {
  const chain: any = {
    delete: () => chain,
    insert: () => chain,
    update: () => chain,
    select: () => chain,
    eq: () => chain,
    in: () => chain,
    ilike: () => chain,
    single: vi.fn(async () => ({ data: { token: "fallback-tok-hr" }, error: null })),
    then: (resolve: (res: { data: any; error: any }) => void) => resolve({ data: null, error: null }),
  };
  return {
    supabase: {
      from: vi.fn(() => chain),
      rpc: vi.fn(async () => ({ data: { success: true }, error: null })),
      functions: {
        invoke: vi.fn(),
      },
      auth: {
        signInWithPassword: vi.fn(),
        signUp: vi.fn(),
      },
    },
  };
});

import { supabase } from "@/integrations/supabase/client";

describe("Team Role-Based Access Titles & Descriptions", () => {
  it("includes all specialized fleet roles (hr, accountant, technician, viewer/dispatcher)", () => {
    expect(FLEET_ROLE_TITLES.hr).toBe("Human Resources Officer / Manager");
    expect(FLEET_ROLE_TITLES.accountant).toBe("Fleet Financial Controller / Accountant");
    expect(FLEET_ROLE_TITLES.technician).toBe("Fleet Commercial Mechanic");
    expect(FLEET_ROLE_TITLES.viewer).toBe("Dispatcher / Route Controller");
    expect(FLEET_ROLE_TITLES.engineer).toBe("Workshop Superintendent");
    expect(FLEET_ROLE_TITLES.manager).toBe("Fleet Operations Manager");
    expect(FLEET_ROLE_TITLES.owner).toBe("Fleet Director / GM");
  });

  it("describes clear operational boundaries for each role", () => {
    expect(FLEET_ROLE_DESCRIPTIONS.hr).toContain("Employee and driver registration");
    expect(FLEET_ROLE_DESCRIPTIONS.accountant).toContain("Trip safari float advances");
    expect(FLEET_ROLE_DESCRIPTIONS.technician).toContain("Commercial truck repairs");
    expect(FLEET_ROLE_DESCRIPTIONS.viewer).toContain("Live telematics tracking");
  });

  it("elevates HR and Accountant accounts above DB fallback 'technician' role using department, position, or metadata", () => {
    expect(resolveRoleFromDepartment("Human Resources & Administration")).toBe("hr");
    expect(resolveRoleFromDepartment(null, "HR Manager")).toBe("hr");
    expect(resolveRoleFromDepartment("Finance & Accounts")).toBe("accountant");
    expect(resolveRoleFromDepartment(null, "Fleet Financial Controller")).toBe("accountant");

    // DB user_roles fell back to 'technician', but department is HR -> must resolve strictly to 'hr'
    expect(resolveEffectiveMemberRole("technician", "Human Resources & Administration", "technician")).toBe("hr");
    // DB user_roles fell back to 'technician', metadata carries 'hr' -> must resolve strictly to 'hr'
    expect(resolveEffectiveMemberRole("technician", null, "hr")).toBe("hr");
    // Owner/Manager never downgraded even if department string includes HR
    expect(resolveEffectiveMemberRole("owner", "Human Resources & Administration", "owner")).toBe("owner");
    expect(resolveEffectiveMemberRole("manager", "Human Resources & Administration", "manager")).toBe("manager");
  });

  it("resolves every Fleet Operations department to its dedicated isolated scope", () => {
    // Executive / GM only (owner) gets full executive scope
    expect(resolveDepartmentScope({ role: "owner", department: "Executive Management", isOwner: true })).toBe("executive");
    // Fleet Operations Manager (manager) is strictly isolated to fleet_manager scope (NOT GM/executive!)
    expect(resolveDepartmentScope({ role: "manager", department: "Executive Management", isManager: true })).toBe("fleet_manager");
    expect(resolveDepartmentScope({ role: "manager", department: "Fleet Operations", isManager: true })).toBe("fleet_manager");

    // Fleet Manager route guard blocks Finance, HR, Team, Procurement, and Integrations
    expect(isRouteAllowedForScope("/fleet/trips", "fleet_manager")).toBe(true);
    expect(isRouteAllowedForScope("/fleet/vehicles", "fleet_manager")).toBe(true);
    expect(isRouteAllowedForScope("/fuel", "fleet_manager")).toBe(true);
    expect(isRouteAllowedForScope("/finance", "fleet_manager")).toBe(false);
    expect(isRouteAllowedForScope("/finance/budgeting", "fleet_manager")).toBe(false);
    expect(isRouteAllowedForScope("/hr", "fleet_manager")).toBe(false);
    expect(isRouteAllowedForScope("/team", "fleet_manager")).toBe(false);
    expect(isRouteAllowedForScope("/integrations", "fleet_manager")).toBe(false);
    expect(isRouteAllowedForScope("/finance", "executive")).toBe(true);

    // HR Department (even if DB fell back to technician)
    expect(resolveDepartmentScope({ role: "technician", department: "Human Resources & Administration" })).toBe("hr");

    // Finance & Accounts
    expect(resolveDepartmentScope({ role: "technician", department: "Finance & Accounts" })).toBe("finance");

    // Fleet Operations & Dispatch (never hijacked into workshop even if role was technician)
    expect(resolveDepartmentScope({ role: "viewer", department: "Fleet Operations & Dispatch" })).toBe("fleet_operations");
    expect(resolveDepartmentScope({ role: "technician", department: "Fleet Operations & Dispatch" })).toBe("fleet_operations");

    // Workshop & Maintenance (both Workshop Superintendent 'engineer' and Mechanic 'technician')
    expect(resolveDepartmentScope({ role: "engineer", department: "Workshop & Maintenance" })).toBe("workshop");
    expect(resolveDepartmentScope({ role: "technician", department: "Workshop & Maintenance" })).toBe("workshop");

    // Stores & Spare Parts (never hijacked into workshop when assigned technician role)
    expect(resolveDepartmentScope({ role: "technician", department: "Stores & Spare Parts" })).toBe("stores");

    // Procurement & Sourcing
    expect(resolveDepartmentScope({ role: "engineer", department: "Procurement & Sourcing" })).toBe("procurement");
    expect(resolveDepartmentScope({ role: "technician", department: "Procurement & Sourcing" })).toBe("procurement");

    // Safety & Journey Management
    expect(resolveDepartmentScope({ role: "engineer", department: "Safety & Journey Management" })).toBe("safety");
    expect(resolveDepartmentScope({ role: "viewer", department: "Safety & Journey Management" })).toBe("safety");
  });
});

describe("In-Page Invite Password Activation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("successfully invokes accept-invite and auto-signs in the user", async () => {
    const mockInvoke = supabase.functions.invoke as any;
    const mockSignIn = supabase.auth.signInWithPassword as any;

    mockInvoke.mockResolvedValue({
      data: {
        success: true,
        email: "driver.john@example.com",
        organisation_id: "org-123",
        organisation_name: "Logistixware Ltd",
        role: "viewer",
      },
      error: null,
    });

    mockSignIn.mockResolvedValue({
      data: { session: { user: { id: "user-abc" } } },
      error: null,
    });

    const res = await acceptOrgInviteWithPassword("valid-token-123", "Logistix@2026", "John Doe");

    expect(mockInvoke).toHaveBeenCalledWith("accept-invite", {
      body: {
        token: "valid-token-123",
        password: "Logistix@2026",
        full_name: "John Doe",
      },
    });

    expect(mockSignIn).toHaveBeenCalledWith({
      email: "driver.john@example.com",
      password: "Logistix@2026",
    });

    expect(res.success).toBe(true);
    expect(res.role).toBe("viewer");
  });

  it("throws error when server function returns error", async () => {
    const mockInvoke = supabase.functions.invoke as any;
    mockInvoke.mockResolvedValue({
      data: { error: "This invite has expired." },
      error: null,
    });

    await expect(
      acceptOrgInviteWithPassword("expired-token", "Password@123")
    ).rejects.toThrow("This invite has expired.");
  });
});

describe("Direct Password Team Member Provisioning", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("validates direct password length and complexity markers accurately", () => {
    expect(validateDirectPassword("12345").valid).toBe(false);
    const strong = validateDirectPassword("  Logistix@2026 ");
    expect(strong.valid).toBe(true);
    expect(strong.trimmed).toBe("Logistix@2026");
    expect(strong.hasMin8).toBe(true);
    expect(strong.hasUpperAndLower).toBe(true);
    expect(strong.hasNumber).toBe(true);
    expect(strong.hasSymbol).toBe(true);
  });

  it("creates direct password account cleanly when edge function succeeds with directCreated=true", async () => {
    const mockInvoke = supabase.functions.invoke as any;
    mockInvoke.mockResolvedValue({
      data: {
        success: true,
        directCreated: true,
        email: "hr.officer@logistixware.co.tz",
        password: "Logistix@2026",
        role: "hr",
        department: "Human Resources & Administration",
        fullName: "Farida Mwaimu",
        inviteLink: "https://www.machinecare.co.tz/accept-invite/tok-1",
        organisationName: "LOGISTIXWARE",
      },
      error: null,
    });

    const res = await provisionTeamMemberWithPassword({
      email: "  hr.officer@logistixware.co.tz ",
      password: " Logistix@2026 ",
      role: "hr",
      department: "Human Resources & Administration",
      fullName: "Farida Mwaimu",
      fallbackRole: "technician",
    });

    expect(res.success).toBe(true);
    expect(res.directCreated).toBe(true);
    expect(res.email).toBe("hr.officer@logistixware.co.tz");
    expect(res.password).toBe("Logistix@2026");
  });

  it("extracts Supabase password policy errors instead of silently ignoring invalid password failures", async () => {
    const mockInvoke = supabase.functions.invoke as any;
    mockInvoke.mockResolvedValue({
      data: null,
      error: {
        message: "Edge Function returned a non-2xx status code",
        context: new Response(
          JSON.stringify({ error: "Password should be at least 8 characters and contain uppercase, lowercase, and digit." }),
          { status: 400, headers: { "Content-Type": "application/json" } },
        ),
      },
    });

    const res = await provisionTeamMemberWithPassword({
      email: "driver@logistixware.co.tz",
      password: "simple",
      role: "viewer",
      department: "Fleet Operations & Dispatch",
    });

    expect(res.success).toBe(false);
    expect(res.directCreated).toBe(false);
    expect(res.error).toContain("Password should be at least 8 characters");
  });

  it("refuses silent success when edge function returns invite-link-only without directCreated=true", async () => {
    const mockInvoke = supabase.functions.invoke as any;
    mockInvoke.mockResolvedValue({
      data: {
        success: true,
        emailSent: false,
        token: "tok-link-only",
        inviteLink: "https://www.machinecare.co.tz/accept-invite/tok-link-only",
      },
      error: null,
    });

    const res = await provisionTeamMemberWithPassword({
      email: "mechanic@logistixware.co.tz",
      password: "Logistix@2026",
      role: "technician",
      department: "Workshop & Maintenance",
    });

    expect(res.success).toBe(false);
    expect(res.directCreated).toBe(false);
    expect(res.error).toContain("without setting the initial password");
  });

  it("falls back seamlessly to non-persistent client signUp + org_invites when Edge Function fetch fails", async () => {
    const mockInvoke = supabase.functions.invoke as any;
    mockInvoke.mockResolvedValue({
      data: null,
      error: {
        name: "FunctionsFetchError",
        message: "Failed to send a request to the Edge Function",
      },
    });

    const res = await provisionTeamMemberWithPassword({
      email: "farida@logistixware.co.tz",
      password: "Logistix@2026",
      role: "hr",
      department: "Human Resources & Administration",
      fullName: "Farida Mwaimu",
      fallbackRole: "technician",
      organisationId: "df6b0c4b-e56b-4694-838a-0381eb480043",
      organisationName: "LOGISTIXWARE",
      invitedBy: "admin-1",
    });

    expect(res.success).toBe(true);
    expect(res.directCreated).toBe(true);
    expect(res.emailConfirmed).toBe(true);
    expect(res.role).toBe("hr");
    expect(res.department).toBe("Human Resources & Administration");
    expect(res.inviteLink).toContain("/accept-invite/fallback-tok-hr");
    expect(supabase.rpc).toHaveBeenCalledWith(
      "confirm_and_link_invited_member",
      expect.objectContaining({
        _user_id: "usr-ephemeral-hr",
        _org_id: "df6b0c4b-e56b-4694-838a-0381eb480043",
        _role: "hr",
      }),
    );
  });

  it("never exposes '{}' or '[object Object]' errors and handles bulk deletion of invited members", async () => {
    expect(formatSafeErrorMessage({}, "Fallback error")).toBe("Fallback error");
    expect(formatSafeErrorMessage("{}", "Fallback error")).toBe("Fallback error");
    expect(formatSafeErrorMessage({ error: {} }, "Fallback error")).toBe("Fallback error");

    const emptyErrMsg = await extractEdgeFunctionError(
      { context: new Response("{}", { status: 500, headers: { "Content-Type": "application/json" } }) },
      {},
    );
    expect(emptyErrMsg).not.toBe("{}");
    expect(emptyErrMsg).toContain("unavailable");

    const mockInvoke = supabase.functions.invoke as any;
    mockInvoke.mockResolvedValue({
      data: { success: true, deleted_members: 2, deleted_invites: 3, deleted_emails: ["a@test.com", "b@test.com"] },
      error: null,
    });

    const bulkRes = await deleteAllInvitedMembersAndAccounts("org-1", "owner-1", ["u-1", "u-2"]);
    expect(bulkRes.success).toBe(true);
    expect(bulkRes.deletedCount).toBe(5);

    mockInvoke.mockResolvedValue({
      data: null,
      error: { name: "FunctionsFetchError", message: "Failed to send a request to the Edge Function" },
    });
    const singleDel = await deleteTeamMemberAccount("org-1", "u-1", "a@test.com");
    expect(singleDel.success).toBe(true);
  });

  it("extracts AuthWeakPasswordError reasons and preserves inviteLink when fallback signUp hits rate-limit/email error", async () => {
    expect(
      formatSafeErrorMessage({ name: "AuthWeakPasswordError", reasons: ["pwned", "characters"] }, "Fallback"),
    ).toContain("non-breached password");
    expect(
      formatSafeErrorMessage({ status: 429, code: "over_email_send_rate_limit", message: "{}" }, "Fallback"),
    ).toContain("over_email_send_rate_limit");

    const mockInvoke = supabase.functions.invoke as any;
    mockInvoke.mockResolvedValue({
      data: null,
      error: { name: "FunctionsFetchError", message: "Failed to send a request to the Edge Function" },
    });

    (createClient as any).mockReturnValueOnce({
      auth: {
        signUp: vi.fn(async () => ({
          data: { user: null, session: null },
          error: { name: "AuthApiError", status: 429, code: "over_email_send_rate_limit", message: "Email rate limit exceeded" },
        })),
      },
    });

    const res = await provisionTeamMemberWithPassword({
      email: "farida.mwaimu@logistixware.co.tz",
      password: "Logistix@2026",
      role: "hr",
      department: "Human Resources & Administration",
      position: "HR Manager",
      fullName: "Farida A. Mwaimu",
      organisationId: "df6b0c4b-e56b-4694-838a-0381eb480043",
      organisationName: "LOGISTIXWARE",
    });

    expect(res.success).toBe(false);
    expect(res.inviteLink).toContain("/accept-invite/fallback-tok-hr");
    expect(res.error).toContain("Email rate limit exceeded");
    expect(res.error).toContain("Invite Link");
  });

  it("updates member position, role & department and links existing members even when Edge Function is offline", async () => {
    const mockInvoke = supabase.functions.invoke as any;
    mockInvoke.mockResolvedValue({
      data: null,
      error: { name: "FunctionsFetchError", message: "Failed to send a request to the Edge Function" },
    });

    const upd = await updateMemberAccessAndPosition({
      organisationId: "df6b0c4b-e56b-4694-838a-0381eb480043",
      userId: "usr-farida",
      role: "hr",
      fallbackRole: "technician",
      department: "Human Resources & Administration",
      position: "HR Manager",
      email: "farida.mwaimu@logistixware.co.tz",
      fullName: "Farida A. Mwaimu",
    });

    expect(upd.success).toBe(true);
    expect(getLocalMemberPositions("df6b0c4b-e56b-4694-838a-0381eb480043")["usr-farida"]).toBe("HR Manager");

    const linked = await linkExistingMemberByEmail({
      organisationId: "df6b0c4b-e56b-4694-838a-0381eb480043",
      email: "farida.mwaimu@logistixware.co.tz",
      role: "hr",
      department: "Human Resources & Administration",
      position: "HR Manager",
      fullName: "Farida A. Mwaimu",
    });
    expect(linked.success).toBe(true);

    // When live DB has not run migration yet (schema cache PGRST202), falls back seamlessly to auto-link org_invites
    (supabase.rpc as any).mockResolvedValueOnce({
      data: null,
      error: {
        code: "PGRST202",
        message: "Could not find the function public.link_member_by_email(_department, _email, _full_name, _org_id, _position, _role) in the schema cache",
      },
    });
    const fallbackLinked = await linkExistingMemberByEmail({
      organisationId: "df6b0c4b-e56b-4694-838a-0381eb480043",
      organisationName: "LOGISTIXWARE",
      email: "farida.mwaimu@logistixware.co.tz",
      role: "hr",
      fallbackRole: "technician",
      department: "Human Resources & Administration",
      position: "HR Manager",
      fullName: "Farida A. Mwaimu",
    });
    expect(fallbackLinked.success).toBe(true);
    expect(fallbackLinked.linkedViaPendingInvite).toBe(true);
    expect(fallbackLinked.inviteLink).toContain("/accept-invite/fallback-tok-hr");
  });

  it("establishes fallback session when accept-invite is 404 and signUp returns unconfirmed session=null, and rejects empty-identities existing users clearly", async () => {
    const mockInvoke = supabase.functions.invoke as any;
    const mockSignIn = supabase.auth.signInWithPassword as any;
    const mockSignUp = (supabase.auth as any).signUp;

    mockInvoke.mockResolvedValue({
      data: null,
      error: { name: "FunctionsHttpError", message: "Requested function was not found" },
    });
    mockSignIn.mockResolvedValue({
      data: { user: null, session: null },
      error: { message: "Invalid login credentials" },
    });

    // Case 1: Existing email returns identities: [] -> must throw actionable error instead of bouncing to /login
    mockSignUp.mockResolvedValueOnce({
      data: { user: { id: "u-existing", identities: [] }, session: null },
      error: null,
    });
    await expect(
      acceptOrgInviteWithPassword("tok-existing", "Logistix@2026", "Farida Mwaimu", "farida.mwaimu@logistixware.co.tz"),
    ).rejects.toThrow(/already exists/i);

    // Case 2: Fresh email with mailer_autoconfirm=false (session: null) -> establishes fallback session cleanly
    mockSignUp.mockResolvedValueOnce({
      data: { user: { id: "u-fresh-hr", identities: [{ id: "id-new" }] }, session: null },
      error: null,
    });
    localStorage.setItem(
      "mc_cached_org_invites",
      JSON.stringify({
        "tok-fresh-hr": {
          organisation_id: "df6b0c4b-e56b-4694-838a-0381eb480043",
          organisation_name: "LOGISTIXWARE",
          email: "hr.new@logistixware.co.tz",
          role: "hr",
          department: "Human Resources & Administration",
          position: "HR Manager",
          status: "pending",
          expires_at: new Date(Date.now() + 86400000).toISOString(),
        },
      }),
    );

    const res = await acceptOrgInviteWithPassword(
      "tok-fresh-hr",
      "Logistix@2026",
      "Farida Mwaimu",
      "hr.new@logistixware.co.tz",
    );
    expect(res.success).toBe(true);
    const fb = JSON.parse(localStorage.getItem("mc_fallback_auth_session") || "{}");
    expect(fb?.user?.id).toBe("u-fresh-hr");
    expect(fb?.profile?.department).toBe("Human Resources & Administration");
  });

  it("auto-recovers from HTTP 500 inside handle_new_user invite branch by retrying signUp without invite_token", async () => {
    const mockInvoke = supabase.functions.invoke as any;
    mockInvoke.mockResolvedValue({
      data: null,
      error: { name: "FunctionsFetchError", message: "Failed to send a request to the Edge Function" },
    });

    const signUpMock = vi
      .fn()
      .mockResolvedValueOnce({
        data: { user: null, session: null },
        error: { name: "AuthRetryableFetchError", status: 500, message: "{}" },
      })
      .mockResolvedValueOnce({
        data: {
          user: { id: "usr-recovered-500", email: "hr.retry@logistixware.co.tz", identities: [{ id: "id-1" }] },
          session: { access_token: "ephemeral-tok" },
        },
        error: null,
      });

    (createClient as any).mockReturnValueOnce({
      auth: { signUp: signUpMock },
    });

    const res = await provisionTeamMemberWithPassword({
      email: "hr.retry@logistixware.co.tz",
      password: "Logistix@2026",
      role: "hr",
      department: "Human Resources & Administration",
      position: "HR Manager",
      fullName: "Farida A. Mwaimu",
      organisationId: "df6b0c4b-e56b-4694-838a-0381eb480043",
      organisationName: "LOGISTIXWARE",
    });

    expect(signUpMock).toHaveBeenCalledTimes(2);
    expect(signUpMock.mock.calls[0][0].options.data.invite_token).toBe("fallback-tok-hr");
    expect(signUpMock.mock.calls[1][0].options.data.invite_token).toBeUndefined();
    expect(res.success).toBe(true);
    expect(res.directCreated).toBe(true);
  });

  it("never displays DB fallback 'technician' on invite links for HR, Finance, Stores, Procurement, Fleet Dispatch, or Safety", async () => {
    localStorage.clear();
    const link = buildInviteLink("https://www.machinecare.co.tz", "tok-hr-cross-device", {
      role: "hr",
      department: "Human Resources & Administration",
      position: "HR Manager",
    });
    expect(link).toContain("/accept-invite/tok-hr-cross-device?");
    const hints = parseInviteLinkHints(new URL(link).search);
    expect(hints).toEqual({
      role: "hr",
      department: "Human Resources & Administration",
      position: "HR Manager",
    });

    // Simulate legacy live Postgres get_invite_preview returning ONLY role='technician' without department/position
    (supabase.rpc as any).mockReturnValueOnce({
      maybeSingle: vi.fn(async () => ({
        data: {
          organisation_name: "LOGISTIXWARE",
          email: "farida.mwaimu@logistixware.co.tz",
          role: "technician",
          expired: false,
        },
        error: null,
      })),
    });

    const preview = await getInvitePreview("tok-hr-cross-device", hints);
    expect(preview.error).toBeNull();
    expect(preview.data?.role).toBe("hr");
    expect(preview.data?.department).toBe("Human Resources & Administration");
    expect(preview.data?.position).toBe("HR Manager");
    expect(
      getFriendlyInviteRoleTitle(preview.data?.role, preview.data?.department, preview.data?.position, true),
    ).toBe("HR Manager");

    // Friendly labels for every department never leak raw "technician"
    expect(getFriendlyInviteRoleTitle("technician", "Stores & Spare Parts", null, true)).toBe("Stores & Spares Controller");
    expect(getFriendlyInviteRoleTitle("technician", "Procurement & Sourcing", null, true)).toBe("Procurement Officer");
    expect(getFriendlyInviteRoleTitle("technician", "Safety & Journey Management", null, true)).toBe("Safety & Journey Officer");
    expect(getFriendlyInviteRoleTitle("viewer", "Fleet Operations & Dispatch", null, true)).toBe("Dispatcher / Route Controller");

    // Security: URL hints must NEVER escalate a technician invite to owner or manager
    (supabase.rpc as any).mockReturnValueOnce({
      maybeSingle: vi.fn(async () => ({
        data: {
          organisation_name: "LOGISTIXWARE",
          email: "mech@logistixware.co.tz",
          role: "technician",
          expired: false,
        },
        error: null,
      })),
    });
    const escalatedCheck = await getInvitePreview("tok-no-escalate", { role: "owner", department: "Workshop & Maintenance" });
    expect(escalatedCheck.data?.role).toBe("technician");
  });

  it("safely deletes synthetic inv_ member IDs without UUID syntax errors and remembers removed members", async () => {
    localStorage.clear();
    const mockInvoke = supabase.functions.invoke as any;
    mockInvoke.mockResolvedValue({
      data: null,
      error: { name: "FunctionsFetchError", message: "Failed to send a request to the Edge Function" },
    });
    (supabase.rpc as any).mockResolvedValueOnce({
      data: null,
      error: { code: "PGRST202", message: "Could not find the function remove_org_member_and_account" },
    });

    const res = await deleteTeamMemberAccount(
      "df6b0c4b-e56b-4694-838a-0381eb480043",
      "inv_11111111-1111-1111-1111-111111111111",
      "farida.mwaimu@logistixware.co.tz",
    );
    expect(res.success).toBe(true);
    const removed = getRemovedTeamMembers("df6b0c4b-e56b-4694-838a-0381eb480043");
    expect(removed.emails).toContain("farida.mwaimu@logistixware.co.tz");
    expect(removed.ids).toContain("inv_11111111-1111-1111-1111-111111111111");
  });

  it("never fabricates a fake usr_inv_ offline session when invite signup fails, and clears stale fallback on real accept-invite", async () => {
    localStorage.clear();
    localStorage.setItem(
      "mc_fallback_auth_session",
      JSON.stringify({ user: { id: "usr_inv_stale" }, organisation: { id: "org_logistixware" } }),
    );
    const mockInvoke = supabase.functions.invoke as any;
    const mockSignIn = supabase.auth.signInWithPassword as any;
    const mockSignUp = (supabase.auth as any).signUp;

    // 1. When accept-invite succeeds, stale mc_fallback_auth_session is cleared so real Supabase JWT is used
    mockInvoke.mockResolvedValueOnce({
      data: {
        success: true,
        email: "farida.mwaimu@logistixware.co.tz",
        organisation_id: "df6b0c4b-e56b-4694-838a-0381eb480043",
        organisation_name: "LOGISTIXWARE",
        role: "hr",
      },
      error: null,
    });
    mockSignIn.mockResolvedValueOnce({
      data: { session: { user: { id: "real-user-1" } } },
      error: null,
    });

    const ok = await acceptOrgInviteWithPassword("tok-live-1", "Logistix@2026", "Farida Mwaimu");
    expect(ok.success).toBe(true);
    expect(localStorage.getItem("mc_fallback_auth_session")).toBeNull();

    // 2. When accept-invite is unavailable AND signUp returns a server error, throw clearly instead of creating usr_inv_
    mockInvoke.mockResolvedValueOnce({
      data: null,
      error: { name: "FunctionsFetchError", message: "Failed to send a request to the Edge Function" },
    });
    mockSignIn.mockResolvedValueOnce({
      data: { user: null, session: null },
      error: { message: "Invalid login credentials" },
    });
    mockSignUp.mockResolvedValueOnce({
      data: { user: null, session: null },
      error: { message: "Database error creating new user" },
    });

    await expect(
      acceptOrgInviteWithPassword("tok-fail-1", "Logistix@2026", "Farida Mwaimu", "farida.mwaimu@logistixware.co.tz"),
    ).rejects.toThrow(/Database error creating new user/i);
    expect(localStorage.getItem("mc_fallback_auth_session")).toBeNull();
  });

  it("syncHrDataFromCloud hydrates identical HR employees from Supabase hr_records across GM and HR devices", async () => {
    localStorage.clear();
    const orgId = "df6b0c4b-e56b-4694-838a-0381eb480043";
    const cloudEmployee = {
      id: "emp-1799999999999",
      employee_id: "EMP-001",
      full_name: "Farida A. Mwaimu",
      department: "Administration & HR",
      designation: "HR Manager",
      employment_type: "permanent",
      location: "Dar-es-salaam",
      phone: "+255 754 889 011",
      residential_address: "Mikocheni B",
      date_of_joining: "2026-01-01",
      base_salary_tzs: 1500000,
      payment_method: "bank",
      status: "active",
      next_of_kin_1: { name: "Ahmed", relation: "Spouse", phone: "+255700000001", address: "DSM" },
      created_at: "2026-01-01T08:00:00Z",
    };

    const origFrom = (supabase as any).from;
    (supabase as any).from = vi.fn((table: string) => {
      if (table === "hr_records") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              order: vi.fn(async () => ({
                data: [
                  {
                    entity_type: "employee",
                    record_id: cloudEmployee.id,
                    payload: cloudEmployee,
                    updated_at: "2026-12-03T08:00:00Z",
                  },
                ],
                error: null,
              })),
            })),
          })),
          upsert: vi.fn(async () => ({ data: null, error: null })),
        };
      }
      return origFrom(table);
    });

    try {
      const synced = await syncHrDataFromCloud(orgId);
      expect(synced).toBe(true);
      const loaded = getHrEmployees(orgId);
      expect(loaded).toHaveLength(1);
      expect(loaded[0].full_name).toBe("Farida A. Mwaimu");
      expect(loaded[0].designation).toBe("HR Manager");
    } finally {
      (supabase as any).from = origFrom;
    }
  });

  it("syncAllOrgDataFromCloud hydrates shared org datasets for invited accounts and uploads GM local data when cloud is empty", async () => {
    localStorage.clear();
    const orgId = "df6b0c4b-e56b-4694-838a-0381eb480043";
    localStorage.setItem(
      `company_budgets_${orgId}`,
      JSON.stringify([{ id: "b-1", title: "Fuel Budget", allocatedAmountTzs: 5000000 }]),
    );

    const upsertedBatches: any[] = [];
    const origFrom = (supabase as any).from;
    (supabase as any).from = vi.fn((table: string) => {
      if (table === "hr_records") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              order: vi.fn(async () => ({ data: [], error: null })),
            })),
          })),
          upsert: vi.fn(async () => ({ data: null, error: null })),
        };
      }
      if (table === "org_shared_store") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(async () => ({
              data: [
                {
                  store_key: "fleet_approvals",
                  payload: [{ id: "app-live-1", title: "Tyre Purchase" }],
                  updated_at: "2026-12-03T09:00:00Z",
                },
              ],
              error: null,
            })),
          })),
          upsert: vi.fn(async (rows: any) => {
            upsertedBatches.push(rows);
            return { data: null, error: null };
          }),
        };
      }
      return origFrom(table);
    });

    try {
      const ok = await syncAllOrgDataFromCloud(orgId);
      expect(ok).toBe(true);
      // Invited account receives cloud fleet_approvals (canonical fleetApprovalService key)
      const hydratedApprovals = JSON.parse(localStorage.getItem(`machinecare_fleet_approvals_v1_${orgId}`) || "[]");
      expect(hydratedApprovals).toHaveLength(1);
      expect(hydratedApprovals[0].id).toBe("app-live-1");
      // GM's pre-existing local company_budgets gets uploaded to cloud automatically
      expect(upsertedBatches.length).toBeGreaterThan(0);
      expect(upsertedBatches[0].some((r: any) => r.store_key === "company_budgets")).toBe(true);
    } finally {
      (supabase as any).from = origFrom;
    }
  });

  it("syncAllOrgDataFromCloud honors finance_module_reset_epoch once without touching non-Finance caches", async () => {
    localStorage.clear();
    const orgId = "df6b0c4b-e56b-4694-838a-0381eb480043";

    // Seed stale Finance caches AND non-Finance operational caches
    localStorage.setItem(`company_budgets_${orgId}`, JSON.stringify([{ id: "old-b-1", title: "Old Budget" }]));
    localStorage.setItem(`mc_daily_budget_${orgId}_2026-12-01`, JSON.stringify([{ id: "old-d-1", description: "Old Daily" }]));
    localStorage.setItem(`mc_staff_workers_${orgId}`, JSON.stringify([{ id: "old-w-1", full_name: "Old Worker" }]));
    localStorage.setItem(`mc_staff_overtime_${orgId}`, JSON.stringify([{ id: "old-ot-1", overtime_hours: 4 }]));
    localStorage.setItem(`mc_payroll_deductions_${orgId}_2026_12`, JSON.stringify({ "old-w-1": 50000 }));

    // Non-Finance operational caches that MUST remain untouched
    localStorage.setItem(`machinecare_fleet_approvals_v1_${orgId}`, JSON.stringify([{ id: "app-keep-1", title: "Keep Approval" }]));
    localStorage.setItem(`mc_hr_employees_${orgId}`, JSON.stringify([{ id: "hr-keep-1", full_name: "Keep HR Staff" }]));
    localStorage.setItem(`machinecare_driver_complaints_${orgId}`, JSON.stringify([{ id: "cmp-keep-1" }]));
    localStorage.setItem("fleet_corridor_bank_settings", JSON.stringify({ bankName: "CRDB" }));

    const upsertedBatches: any[] = [];
    const origFrom = (supabase as any).from;
    (supabase as any).from = vi.fn((table: string) => {
      if (table === "hr_records") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              order: vi.fn(async () => ({ data: [], error: null })),
            })),
          })),
          upsert: vi.fn(async () => ({ data: null, error: null })),
        };
      }
      if (table === "org_shared_store") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(async () => ({
              data: [
                { store_key: "company_budgets", payload: [], updated_at: "2026-12-07T20:00:00Z" },
                { store_key: "staff_workers_cache", payload: [], updated_at: "2026-12-07T20:00:00Z" },
                { store_key: "staff_overtime_cache", payload: [], updated_at: "2026-12-07T20:00:00Z" },
                {
                  store_key: "finance_module_reset_epoch",
                  payload: { version: "20261207_finance_clean_v1", reset_at: "2026-12-07T20:00:00Z" },
                  updated_at: "2026-12-07T20:00:00Z",
                },
              ],
              error: null,
            })),
          })),
          upsert: vi.fn(async (rows: any) => {
            upsertedBatches.push(rows);
            return { data: null, error: null };
          }),
        };
      }
      return origFrom(table);
    });

    try {
      const ok = await syncAllOrgDataFromCloud(orgId);
      expect(ok).toBe(true);

      // Finance caches purged and NOT re-uploaded
      expect(localStorage.getItem(`mc_daily_budget_${orgId}_2026-12-01`)).toBeNull();
      expect(localStorage.getItem(`mc_payroll_deductions_${orgId}_2026_12`)).toBeNull();
      expect(JSON.parse(localStorage.getItem(`company_budgets_${orgId}`) || "null")).toEqual([]);
      expect(JSON.parse(localStorage.getItem(`mc_staff_workers_${orgId}`) || "null")).toEqual([]);
      expect(JSON.parse(localStorage.getItem(`mc_staff_overtime_${orgId}`) || "null")).toEqual([]);
      expect(localStorage.getItem(`mc_payroll_workers_seeded_${orgId}`)).toBe("1");
      expect(localStorage.getItem(`mc_payroll_overtime_seeded_${orgId}`)).toBe("1");
      expect(localStorage.getItem(`mc_finance_reset_applied_${orgId}`)).toBe("20261207_finance_clean_v1");

      const allUploadedKeys = upsertedBatches.flat().map((r: any) => r.store_key);
      expect(allUploadedKeys).not.toContain("company_budgets");
      expect(allUploadedKeys).not.toContain("staff_workers_cache");
      expect(allUploadedKeys).not.toContain("staff_overtime_cache");
      expect(allUploadedKeys.some((k: string) => k.startsWith("daily_budget:"))).toBe(false);
      expect(allUploadedKeys.some((k: string) => k.startsWith("payroll_deductions:"))).toBe(false);

      // Non-Finance operational caches remain completely intact
      expect(JSON.parse(localStorage.getItem(`machinecare_fleet_approvals_v1_${orgId}`) || "[]")).toHaveLength(1);
      expect(JSON.parse(localStorage.getItem(`mc_hr_employees_${orgId}`) || "[]")).toHaveLength(1);
      expect(JSON.parse(localStorage.getItem(`machinecare_driver_complaints_${orgId}`) || "[]")).toHaveLength(1);
      expect(JSON.parse(localStorage.getItem("fleet_corridor_bank_settings") || "{}").bankName).toBe("CRDB");

      // New Finance entries created AFTER the reset are NOT wiped on subsequent syncs
      localStorage.setItem(
        `mc_daily_budget_${orgId}_2026-12-08`,
        JSON.stringify([{ id: "fresh-d-1", description: "Fresh Daily Entry" }]),
      );
      await syncAllOrgDataFromCloud(orgId);
      const freshAfterSync = JSON.parse(localStorage.getItem(`mc_daily_budget_${orgId}_2026-12-08`) || "[]");
      expect(freshAfterSync).toHaveLength(1);
      expect(freshAfterSync[0].id).toBe("fresh-d-1");
    } finally {
      (supabase as any).from = origFrom;
    }
  });

  it("never throws toLowerCase errors when HR employee records have missing optional fields", () => {
    localStorage.clear();
    const orgId = "df6b0c4b-e56b-4694-838a-0381eb480043";
    localStorage.setItem(
      `mc_hr_employees_${orgId}`,
      JSON.stringify([
        { full_name: undefined, employee_id: undefined, id: undefined },
        { id: "emp-partial-1", full_name: "Partial Staff" },
      ]),
    );

    expect(() => getLeaveBalances(orgId)).not.toThrow();
    const balances = getLeaveBalances(orgId);
    expect(balances.some((b) => b.employee_id === "emp-partial-1")).toBe(true);
  });

  it("propagates live HR deletions across accounts instead of resurrecting deleted records from localStorage", async () => {
    localStorage.clear();
    const orgId = "df6b0c4b-e56b-4694-838a-0381eb480043";
    // Simulate a browser that already synced once and still holds a cached employee
    localStorage.setItem(`mc_hr_cloud_seeded_${orgId}`, "1");
    localStorage.setItem(
      `mc_hr_employees_${orgId}`,
      JSON.stringify([{ id: "emp-deleted-1", full_name: "Deleted Staff", employee_id: "EMP-99" }]),
    );

    const upsertSpy = vi.fn(async () => ({ data: null, error: null }));
    const origFrom = (supabase as any).from;
    (supabase as any).from = vi.fn((table: string) => {
      if (table === "hr_records") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              order: vi.fn(async () => ({ data: [], error: null })),
            })),
          })),
          upsert: upsertSpy,
        };
      }
      return origFrom(table);
    });

    try {
      const ok = await syncHrDataFromCloud(orgId);
      expect(ok).toBe(true);
      expect(getHrEmployees(orgId)).toHaveLength(0);
      expect(upsertSpy).not.toHaveBeenCalled();
    } finally {
      (supabase as any).from = origFrom;
    }
  });

  it("propagates live shared-store deletions across accounts once cloud is seeded", async () => {
    localStorage.clear();
    const orgId = "df6b0c4b-e56b-4694-838a-0381eb480043";
    localStorage.setItem(`mc_org_store_seeded_${orgId}`, "1");
    localStorage.setItem(
      `machinecare_fleet_approvals_v1_${orgId}`,
      JSON.stringify([{ id: "app-deleted-1", title: "Old Requisition" }]),
    );

    const upsertSpy = vi.fn(async () => ({ data: null, error: null }));
    const origFrom = (supabase as any).from;
    (supabase as any).from = vi.fn((table: string) => {
      if (table === "hr_records") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              order: vi.fn(async () => ({ data: [], error: null })),
            })),
          })),
          upsert: vi.fn(async () => ({ data: null, error: null })),
        };
      }
      if (table === "org_shared_store") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(async () => ({
              data: [
                {
                  store_key: "fleet_approvals",
                  payload: [],
                  updated_at: "2026-12-03T10:00:00Z",
                },
              ],
              error: null,
            })),
          })),
          upsert: upsertSpy,
        };
      }
      return origFrom(table);
    });

    try {
      const ok = await syncAllOrgDataFromCloud(orgId);
      expect(ok).toBe(true);
      const approvals = JSON.parse(localStorage.getItem(`machinecare_fleet_approvals_v1_${orgId}`) || "[]");
      expect(approvals).toHaveLength(0);
      expect(upsertSpy).not.toHaveBeenCalled();
    } finally {
      (supabase as any).from = origFrom;
    }
  });
});
