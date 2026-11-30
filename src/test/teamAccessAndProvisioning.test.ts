import { describe, it, expect, vi, beforeEach } from "vitest";
import { FLEET_ROLE_TITLES, FLEET_ROLE_DESCRIPTIONS } from "@/core/permissions/usePermissions";
import { acceptOrgInviteWithPassword } from "@/services/inviteService";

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
