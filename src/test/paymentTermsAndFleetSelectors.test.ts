import { describe, it, expect, beforeEach } from "vitest";
import { DEFAULT_PAYMENT_TERM_PRESETS } from "@/components/fleet/PaymentTermsDesignerDialog";
import {
  parsePaymentTerms,
  buildPaymentPlanMetadata,
  extractPaymentTermsFromNotes,
  upsertPaymentTermsInNotes,
  formatPaymentScheduleSummary,
} from "@/lib/payment-terms";
import {
  CROSS_BORDER_CORRIDORS,
  buildCorridorPoshoExpenses,
  getCorridorOptionalExpenses,
  type CrossBorderCorridor,
} from "@/services/crossBorderCorridors";

describe("Payment Terms Presets & Configuration", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("contains all 4 requested default presets", () => {
    expect(DEFAULT_PAYMENT_TERM_PRESETS).toContain("100% Full Payment");
    expect(DEFAULT_PAYMENT_TERM_PRESETS).toContain("Advance 70% and 30% after 30 days");
    expect(DEFAULT_PAYMENT_TERM_PRESETS).toContain("30 days after delivery Invoicing");
    expect(DEFAULT_PAYMENT_TERM_PRESETS).toContain("50% advance 50% after delivery");
    expect(DEFAULT_PAYMENT_TERM_PRESETS.length).toBe(4);
  });

  it("saves and loads custom presets in localStorage", () => {
    const key = "machinecare_custom_payment_terms";
    const customList = [
      "Advance 60% upon loading and 40% after 15 days",
      "Net 45 days after verified POD submission",
    ];

    localStorage.setItem(key, JSON.stringify(customList));
    const retrieved = JSON.parse(localStorage.getItem(key) || "[]");

    expect(retrieved).toHaveLength(2);
    expect(retrieved[0]).toBe("Advance 60% upon loading and 40% after 15 days");
  });
});

describe("Payment Terms Model Engine (Fleet & Finance Integration)", () => {
  const start = "2026-12-01T08:00:00Z";

  it("parses 100% Full Payment as immediate upfront settlement", () => {
    const res = parsePaymentTerms("100% Full Payment", {
      totalAmount: 3000,
      currency: "USD",
      startDate: start,
      estimatedTurnaroundDays: 5,
    });
    expect(res.model).toBe("full_upfront");
    expect(res.advancePercent).toBe(100);
    expect(res.balancePercent).toBe(0);
    expect(res.advanceAmount).toBe(3000);
    expect(res.balanceAmount).toBe(0);
    expect(res.creditDays).toBe(0);
    expect(res.dueDate).toBe("2026-12-01");
    expect(res.shortBadge).toBe("100% Full");
  });

  it("parses Advance 70% and 30% after 30 days accurately", () => {
    const res = parsePaymentTerms("Advance 70% and 30% after 30 days", {
      totalAmount: 10000000,
      currency: "TZS",
      startDate: start,
      estimatedTurnaroundDays: 4,
    });
    expect(res.model).toBe("split");
    expect(res.advancePercent).toBe(70);
    expect(res.balancePercent).toBe(30);
    expect(res.advanceAmount).toBe(7000000);
    expect(res.balanceAmount).toBe(3000000);
    expect(res.creditDays).toBe(30);
    expect(res.advanceDueDate).toBe("2026-12-01");
    expect(res.dueDate).toBe("2027-01-04");
    expect(res.shortBadge).toBe("70/30 · 30d");
  });

  it("parses 30 days after delivery Invoicing as post-delivery credit", () => {
    const res = parsePaymentTerms("30 days after delivery Invoicing", {
      totalAmount: 7800000,
      currency: "TZS",
      startDate: start,
      estimatedTurnaroundDays: 5,
    });
    expect(res.model).toBe("post_delivery_credit");
    expect(res.advancePercent).toBe(0);
    expect(res.balancePercent).toBe(100);
    expect(res.advanceAmount).toBe(0);
    expect(res.balanceAmount).toBe(7800000);
    expect(res.creditDays).toBe(30);
    expect(res.dueDate).toBe("2027-01-05");
    expect(res.shortBadge).toBe("Net 30d");
  });

  it("parses 50% advance 50% after delivery accurately", () => {
    const res = parsePaymentTerms("50% advance 50% after delivery", {
      totalAmount: 2800,
      currency: "USD",
      startDate: start,
      estimatedTurnaroundDays: 6,
    });
    expect(res.model).toBe("split");
    expect(res.advancePercent).toBe(50);
    expect(res.balancePercent).toBe(50);
    expect(res.advanceAmount).toBe(1400);
    expect(res.balanceAmount).toBe(1400);
    expect(res.creditDays).toBe(0);
    expect(res.dueDate).toBe("2026-12-07");
    expect(res.shortBadge).toBe("50/50 · Deliv");
  });

  it("parses Upon Delivery & Offloading and custom designer terms accurately", () => {
    const cod = parsePaymentTerms("Upon Delivery & Offloading", {
      totalAmount: 5000000,
      currency: "TZS",
      startDate: start,
      estimatedTurnaroundDays: 3,
    });
    expect(cod.model).toBe("on_delivery");
    expect(cod.advanceAmount).toBe(0);
    expect(cod.balanceAmount).toBe(5000000);
    expect(cod.dueDate).toBe("2026-12-04");
    expect(cod.shortBadge).toBe("On Delivery");

    const customSplit = parsePaymentTerms("Advance 60% upon loading and 40% after 15 days", {
      totalAmount: 5000,
      currency: "USD",
      startDate: start,
      estimatedTurnaroundDays: 5,
    });
    expect(customSplit.model).toBe("split");
    expect(customSplit.advancePercent).toBe(60);
    expect(customSplit.balancePercent).toBe(40);
    expect(customSplit.advanceAmount).toBe(3000);
    expect(customSplit.balanceAmount).toBe(2000);
    expect(customSplit.creditDays).toBe(15);
    expect(customSplit.dueDate).toBe("2026-12-21");
  });

  it("round-trips Payment Terms & Schedule inside invoice notes and builds metadata snapshot", () => {
    const terms = "Advance 70% and 30% after 30 days";
    const notes = upsertPaymentTermsInNotes("Client Order / DO: DO-445", terms, {
      totalAmount: 10000000,
      currency: "TZS",
      startDate: start,
      estimatedTurnaroundDays: 4,
    });
    expect(extractPaymentTermsFromNotes(notes)).toBe(terms);
    expect(notes).toContain("Payment Schedule:");

    const meta = buildPaymentPlanMetadata(terms, {
      totalAmount: 10000000,
      currency: "TZS",
      startDate: start,
      estimatedTurnaroundDays: 4,
    });
    expect(meta.advance_amount).toBe(7000000);
    expect(meta.balance_amount).toBe(3000000);
    expect(meta.due_date).toBe("2027-01-04");
    expect(formatPaymentScheduleSummary(parsePaymentTerms(terms, { totalAmount: 10000000, currency: "TZS", startDate: start, estimatedTurnaroundDays: 4 }))).toContain("70% Advance");
  });
});

describe("Automatic Corridor Driver Posho Expense Generation", () => {
  it("automatically generates exact Driver Posho lines for every standard route", () => {
    const expectedPosho: Record<string, { tzs: number; usd: number; rows: number }> = {
      dar_congo_lubumbashi: { tzs: 1000000, usd: 0, rows: 1 },
      zambia_uganda_kampala: { tzs: 1000000, usd: 0, rows: 1 },
      dar_swaziland_oshoek: { tzs: 300000, usd: 500, rows: 2 },
      dar_south_africa: { tzs: 300000, usd: 500, rows: 2 },
      dar_mombasa_horohoro: { tzs: 700000, usd: 0, rows: 1 },
      dar_malawi_kasumulo: { tzs: 700000, usd: 0, rows: 1 },
      dar_malawi_lilongwe: { tzs: 700000, usd: 0, rows: 1 },
      dar_malawi_blantyre: { tzs: 800000, usd: 0, rows: 1 },
      zambia_rwanda_rusumo: { tzs: 1000000, usd: 0, rows: 1 },
      zambia_dar_es_salaam: { tzs: 450000, usd: 0, rows: 1 },
      kyela_rwanda: { tzs: 800000, usd: 0, rows: 1 },
      ifakara_rwanda: { tzs: 800000, usd: 0, rows: 1 },
      dar_eswatini_uganda: { tzs: 450000, usd: 500, rows: 2 },
    };

    expect(CROSS_BORDER_CORRIDORS.length).toBe(Object.keys(expectedPosho).length);

    for (const corridor of CROSS_BORDER_CORRIDORS) {
      const poshoRows = buildCorridorPoshoExpenses(corridor, 2600);
      const spec = expectedPosho[corridor.id];
      expect(spec).toBeDefined();
      expect(poshoRows.length).toBe(spec.rows);
      expect(poshoRows.every((r) => r.countryStage === "Driver Posho" && r.isRequired)).toBe(true);

      const tzsRow = poshoRows.find((r) => r.localCurrency === "TZS");
      const usdRow = poshoRows.find((r) => r.localCurrency === "USD");
      expect(tzsRow?.defaultAmountTzs ?? 0).toBe(spec.tzs);
      expect(usdRow?.defaultAmountUsd ?? 0).toBe(spec.usd);

      // Optional corridor expenses must never duplicate Posho items
      const optionals = getCorridorOptionalExpenses(corridor);
      expect(optionals.some((o) => o.countryStage === "Driver Posho")).toBe(false);
    }
  });

  it("synthesizes automatic Posho for custom corridors that specify driverPosho without expense items", () => {
    const customCorridor: CrossBorderCorridor = {
      id: "custom_test_route",
      name: "Dar es Salaam → Dodoma",
      country: "Tanzania",
      countryCode: "TZ",
      flag: "🇹🇿",
      borderPost: "Morogoro → Dodoma",
      defaultOrigin: "Dar es Salaam",
      defaultDestination: "Dodoma",
      estimatedRoundtripHours: 48,
      description: "Custom domestic corridor",
      driverPosho: { tzs: 350000, usd: 0, label: "TZS 350,000" },
      expenses: [],
    };
    const poshoRows = buildCorridorPoshoExpenses(customCorridor, 2600);
    expect(poshoRows).toHaveLength(1);
    expect(poshoRows[0].defaultAmountTzs).toBe(350000);
    expect(poshoRows[0].localCurrency).toBe("TZS");
    expect(poshoRows[0].isRequired).toBe(true);
  });
});
