import React from "react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { BudgetApprovalReviewDialog } from "@/components/finance/BudgetApprovalReviewDialog";
import { groupDailyBudgetsForApproval } from "@/lib/dailyBudgetUtils";
import type { ManagedBudgetEntry } from "@/services/dailyBudgetApprovalService";

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

function makeSampleEntries(): ManagedBudgetEntry[] {
  return [
    {
      id: "local-b1",
      budget_date: "2026-12-17",
      description: "Diesel top-up for Dar-Kigali convoy",
      expenses_for: "T 442 DAA",
      expenses_code: "Fuel",
      requested_by: "Fleet Ops",
      category: "Fuel",
      truck_no: "T 442 DAA",
      amount_tzs: 1200000,
      paid_tzs: 0,
      balance_tzs: 1200000,
      amount_usd: 0,
      paid_usd: 0,
      balance_usd: 0,
      received_by: "ASAS Kibaha",
      approval_status: "pending_approval",
      submitted_by_name: "Accountant",
      submitted_for_approval_at: "2026-12-17T08:00:00Z",
    },
    {
      id: "local-b2",
      budget_date: "2026-12-17",
      description: "Office stationery & toners",
      expenses_for: "HQ Office",
      expenses_code: "Printing and Stationary",
      requested_by: "Admin",
      category: "Printing and Stationary",
      truck_no: "--",
      amount_tzs: 350000,
      paid_tzs: 0,
      balance_tzs: 350000,
      amount_usd: 0,
      paid_usd: 0,
      balance_usd: 0,
      received_by: "Stationery Mart",
      approval_status: "pending_approval",
      submitted_by_name: "Accountant",
      submitted_for_approval_at: "2026-12-17T08:00:00Z",
    },
    {
      id: "local-b3",
      budget_date: "2026-12-17",
      description: "Workshop air spring replacement",
      expenses_for: "T 774 DQL",
      expenses_code: "Spare parts",
      requested_by: "Workshop",
      category: "Spare parts",
      truck_no: "T 774 DQL",
      amount_tzs: 480000,
      paid_tzs: 0,
      balance_tzs: 480000,
      amount_usd: 0,
      paid_usd: 0,
      balance_usd: 0,
      received_by: "Auto Spares Ltd",
      approval_status: "pending_approval",
      submitted_by_name: "Accountant",
      submitted_for_approval_at: "2026-12-17T08:00:00Z",
    },
  ];
}

describe("Bulk Budget Accept / Reject with Shared Reason & Single Submit", () => {
  const orgId = "org-bulk-budget-test";

  beforeEach(() => {
    localStorage.clear();
  });

  it("lets Manager Reject All with one shared reason and submit once", async () => {
    const entries = makeSampleEntries();
    localStorage.setItem(`mc_daily_budget_${orgId}_2026-12-17`, JSON.stringify(entries));
    const batch = groupDailyBudgetsForApproval(entries)[0];
    const onUpdated = vi.fn();
    const onOpenChange = vi.fn();

    render(
      <BudgetApprovalReviewDialog
        open={true}
        onOpenChange={onOpenChange}
        batch={batch}
        orgId={orgId}
        organisationName="LOGISTIXWARE TANZANIA LIMITED"
        canApprove={true}
        actor={{ userId: "mgr-1", name: "General Manager", role: "owner" }}
        onUpdated={onUpdated}
      />
    );

    // Click Reject All (3)
    fireEvent.click(screen.getByRole("button", { name: /Reject All \(3\)/i }));

    // Enter one shared reason for all 3 rejected items
    const reasonInput = screen.getByPlaceholderText(/Write one clear reason for all rejected items/i);
    fireEvent.change(reasonInput, {
      target: { value: "Deferred to next Monday cash-flow cycle" },
    });

    // Submit all 3 decisions at once
    fireEvent.click(screen.getByRole("button", { name: /Submit Decisions \(3\)/i }));

    await waitFor(() => {
      expect(onUpdated).toHaveBeenCalledTimes(1);
    });

    const saved = JSON.parse(
      localStorage.getItem(`mc_daily_budget_${orgId}_2026-12-17`) || "[]"
    );
    expect(saved).toHaveLength(3);
    for (const row of saved) {
      expect(row.approval_status).toBe("rejected");
      expect(row.rejection_reason).toBe("Deferred to next Monday cash-flow cycle");
    }
  });

  it("lets Manager Accept All, flip selected rows to Reject with one shared reason, and submit together", async () => {
    const entries = makeSampleEntries();
    localStorage.setItem(`mc_daily_budget_${orgId}_2026-12-17`, JSON.stringify(entries));
    const batch = groupDailyBudgetsForApproval(entries)[0];
    const onUpdated = vi.fn();

    render(
      <BudgetApprovalReviewDialog
        open={true}
        onOpenChange={() => {}}
        batch={batch}
        orgId={orgId}
        organisationName="MachineCare Fleet"
        canApprove={true}
        actor={{ userId: "mgr-1", name: "Managing Director", role: "owner" }}
        onUpdated={onUpdated}
      />
    );

    // 1. Mark all 3 as Accept
    fireEvent.click(screen.getByRole("button", { name: /Accept All \(3\)/i }));

    // 2. Flip the 2nd row (Office stationery) to Reject
    const rowRejectButtons = screen.getAllByRole("button", { name: /^Reject$/i });
    fireEvent.click(rowRejectButtons[1]);

    // 3. Enter shared reason for rejected items
    const reasonInput = screen.getByPlaceholderText(/Write one clear reason for all rejected items/i);
    fireEvent.change(reasonInput, {
      target: { value: "Non-urgent office supplies deferred" },
    });

    // 4. Submit all 3 decisions in one click
    fireEvent.click(screen.getByRole("button", { name: /Submit Decisions \(3\)/i }));

    await waitFor(() => {
      expect(onUpdated).toHaveBeenCalledTimes(1);
    });

    const saved = JSON.parse(
      localStorage.getItem(`mc_daily_budget_${orgId}_2026-12-17`) || "[]"
    );
    expect(saved[0].approval_status).toBe("approved");
    expect(saved[1].approval_status).toBe("rejected");
    expect(saved[1].rejection_reason).toBe("Non-urgent office supplies deferred");
    expect(saved[2].approval_status).toBe("approved");
  });
});
