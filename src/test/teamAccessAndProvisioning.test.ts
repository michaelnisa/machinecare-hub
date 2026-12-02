import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  FLEET_ROLE_TITLES,
  FLEET_ROLE_DESCRIPTIONS,
  resolveEffectiveMemberRole,
  resolveRoleFromDepartment,
} from "@/core/permissions/usePermissions";
import {
  acceptOrgInviteWithPassword,
  provisionTeamMemberWithPassword,
  validateDirectPassword,
} from "@/services/inviteService";

vi.mock("@/integrations/supabase/client", () => {
  return {
    supabase: {
      functions: {
        invoke: vi.fn(),
      },
      auth: {
        signInWithPassword: vi.fn(),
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

  it("elevates HR and Accountant accounts above DB fallback 'technician' role using department or metadata", () => {
    expect(resolveRoleFromDepartment("Human Resources & Administration")).toBe("hr");
    expect(resolveRoleFromDepartment("Finance & Accounts")).toBe("accountant");

    // DB user_roles fell back to 'technician', but department is HR -> must resolve strictly to 'hr'
    expect(resolveEffectiveMemberRole("technician", "Human Resources & Administration", "technician")).toBe("hr");
    // DB user_roles fell back to 'technician', metadata carries 'hr' -> must resolve strictly to 'hr'
    expect(resolveEffectiveMemberRole("technician", null, "hr")).toBe("hr");
    // Owner/Manager never downgraded even if department string includes HR
    expect(resolveEffectiveMemberRole("owner", "Human Resources & Administration", "owner")).toBe("owner");
    expect(resolveEffectiveMemberRole("manager", "Human Resources & Administration", "manager")).toBe("manager");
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
});
