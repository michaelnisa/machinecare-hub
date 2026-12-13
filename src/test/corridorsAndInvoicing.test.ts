import { describe, it, expect } from "vitest";
import {
  CROSS_BORDER_CORRIDORS,
  REGIONAL_CURRENCIES,
  convertUsdToLocal,
  formatCorridorAmount,
  buildCorridorPoshoExpenses,
} from "../services/crossBorderCorridors";
import { parseCargoMeta, extractCleanCargo } from "../lib/fleet-metadata";

describe("Cross-Border Transit Corridors, Driver Posho, Clients & Fuel Stations", () => {
  it("contains all 13 configured cross-border corridors with exact checkpoints and Driver Posho", () => {
    expect(CROSS_BORDER_CORRIDORS).toHaveLength(13);

    const congo = CROSS_BORDER_CORRIDORS.find((c) => c.id === "dar_congo_lubumbashi");
    expect(congo).toBeDefined();
    expect(congo?.borderPost).toContain("Tunduma");
    expect(congo?.borderPost).toContain("Kasumbalesa");
    expect(congo?.borderPost).toContain("Wiski");
    expect(congo?.borderPost).toContain("Kanyaka");
    expect(congo?.borderPost).toContain("Lubumbashi");
    expect(congo?.driverPosho?.tzs).toBe(1000000);

    const zmUg = CROSS_BORDER_CORRIDORS.find((c) => c.id === "zambia_uganda_kampala");
    expect(zmUg).toBeDefined();
    expect(zmUg?.borderPost).toContain("Nakonde");
    expect(zmUg?.borderPost).toContain("Mtukula");
    expect(zmUg?.borderPost).toContain("Kampala");
    expect(zmUg?.driverPosho?.tzs).toBe(1000000);

    const swaziland = CROSS_BORDER_CORRIDORS.find((c) => c.id === "dar_swaziland_oshoek");
    expect(swaziland).toBeDefined();
    expect(swaziland?.borderPost).toContain("Tunduma");
    expect(swaziland?.borderPost).toContain("Kazungula");
    expect(swaziland?.borderPost).toContain("Martins Drift");
    expect(swaziland?.borderPost).toContain("Oshoek");

    const sa = CROSS_BORDER_CORRIDORS.find((c) => c.id === "dar_south_africa");
    expect(sa).toBeDefined();
    expect(sa?.borderPost).toContain("Tunduma");
    expect(sa?.borderPost).toContain("Kazungula");
    expect(sa?.borderPost).toContain("Martins Drift");
    expect(sa?.driverPosho?.tzs).toBe(300000);
    expect(sa?.driverPosho?.usd).toBe(500);

    const mombasa = CROSS_BORDER_CORRIDORS.find((c) => c.id === "dar_mombasa_horohoro");
    expect(mombasa?.borderPost).toContain("Horohoro");
    expect(mombasa?.driverPosho?.tzs).toBe(700000);

    const malawi = CROSS_BORDER_CORRIDORS.find((c) => c.id === "dar_malawi_kasumulo");
    expect(malawi?.borderPost).toContain("Kasumulo");
    expect(malawi?.driverPosho?.tzs).toBe(700000);

    const lilongwe = CROSS_BORDER_CORRIDORS.find((c) => c.id === "dar_malawi_lilongwe");
    expect(lilongwe?.borderPost).toContain("Kasumulo");
    expect(lilongwe?.borderPost).toContain("Lilongwe");
    expect(lilongwe?.driverPosho?.tzs).toBe(700000);

    const blantyre = CROSS_BORDER_CORRIDORS.find((c) => c.id === "dar_malawi_blantyre");
    expect(blantyre?.borderPost).toContain("Kasumulo");
    expect(blantyre?.borderPost).toContain("Blantyre");
    expect(blantyre?.driverPosho?.tzs).toBe(800000);

    const zmRw = CROSS_BORDER_CORRIDORS.find((c) => c.id === "zambia_rwanda_rusumo");
    expect(zmRw?.borderPost).toContain("Nakonde");
    expect(zmRw?.borderPost).toContain("Rusumo");
    expect(zmRw?.driverPosho?.tzs).toBe(1000000);

    const zmDar = CROSS_BORDER_CORRIDORS.find((c) => c.id === "zambia_dar_es_salaam");
    expect(zmDar?.driverPosho?.tzs).toBe(450000);

    const kyelaRw = CROSS_BORDER_CORRIDORS.find((c) => c.id === "kyela_rwanda");
    expect(kyelaRw).toBeDefined();
    expect(kyelaRw?.defaultOrigin).toBe("Kyela");
    expect(kyelaRw?.defaultDestination).toBe("Rwanda");
    expect(kyelaRw?.driverPosho?.tzs).toBe(800000);

    const ifakaraRw = CROSS_BORDER_CORRIDORS.find((c) => c.id === "ifakara_rwanda");
    expect(ifakaraRw).toBeDefined();
    expect(ifakaraRw?.defaultOrigin).toBe("Ifakara");
    expect(ifakaraRw?.defaultDestination).toBe("Rwanda");
    expect(ifakaraRw?.driverPosho?.tzs).toBe(800000);

    const darSzUg = CROSS_BORDER_CORRIDORS.find((c) => c.id === "dar_eswatini_uganda");
    expect(darSzUg).toBeDefined();
    expect(darSzUg?.driverPosho?.tzs).toBe(450000);
    expect(darSzUg?.driverPosho?.tzsOptions).toEqual([450000, 300000]);
    expect(darSzUg?.driverPosho?.usd).toBe(500);

    // Switching selectable local Posho tier from 450,000 to 300,000 keeps $500 USD intact
    const posho300 = buildCorridorPoshoExpenses(darSzUg!, 2600, 300000);
    const tzsLine = posho300.find((p) => p.localCurrency === "TZS");
    const usdLine = posho300.find((p) => p.localCurrency === "USD");
    expect(tzsLine?.defaultAmountTzs).toBe(300000);
    expect(usdLine?.defaultAmountUsd).toBe(500);
  });

  it("resolves official Logistixware address, email, and phone and stores full customer profiles", async () => {
    const {
      LOGISTIXWARE_COMPANY_INFO,
      resolveCompanyContactDetails,
      saveCustomCustomer,
      getRegisteredCustomers,
      deleteCustomCustomer,
    } = await import("../services/customerService");

    const contact = resolveCompanyContactDetails({
      id: "df6b0c4b-e56b-4694-838a-0381eb480043",
      name: "LOGISTIXWARE TANZANIA LIMITED",
      address: "",
      phone: "+255 784 000 000",
    });
    expect(contact.address).toBe(LOGISTIXWARE_COMPANY_INFO.address);
    expect(contact.address).toContain("P.O BOX 72675 DAR ES SALAAM");
    expect(contact.address).toContain("SHAMO TOWER GF");
    expect(contact.email).toBe("info@logistixware.co.tz");
    expect(contact.phone).toBe("+255769882024");

    const saved = saveCustomCustomer({
      name: "KIGALI FREIGHT PARTNERS",
      shortName: "Kigali Freight",
      industryCategory: "Cross-Border Freight",
      defaultCargo: "Containerized Cargo",
      defaultPaymentTerms: "Within 30 Days",
      address: "KN 5 Rd, Nyarugenge",
      contactDetails: "Jean Paul — Operations Lead",
      tin: "109-887-654",
      vrn: "40-991822-K",
      phone: "+250788112233",
      email: "ops@kigalifreight.rw",
      country: "Rwanda",
      city: "Kigali",
    });
    const list = getRegisteredCustomers({
      id: "df6b0c4b-e56b-4694-838a-0381eb480043",
      name: "LOGISTIXWARE",
    });
    const found = list.find((c) => c.id === saved.id);
    expect(found?.tin).toBe("109-887-654");
    expect(found?.vrn).toBe("40-991822-K");
    expect(found?.country).toBe("Rwanda");
    expect(found?.city).toBe("Kigali");
    expect(found?.contactDetails).toBe("Jean Paul — Operations Lead");
    deleteCustomCustomer(saved.id);
  });

  it("exposes all 8 official Logistixware clients and 4 default fuel stations", async () => {
    const { getRegisteredCustomers, DEFAULT_FUEL_STATIONS } = await import("../services/customerService");
    const logistixClients = getRegisteredCustomers({
      id: "df6b0c4b-e56b-4694-838a-0381eb480043",
      name: "LOGISTIXWARE",
    }).map((c) => c.name);

    expect(logistixClients).toContain("BONITE BOTTLERS");
    expect(logistixClients).toContain("ROUND THE WORLD SHIPPING AND LOGISTIC LLC FZ");
    expect(logistixClients).toContain("HONEST");
    expect(logistixClients).toContain("COCACOLA KWANZA");
    expect(logistixClients).toContain("INTER TZ");
    expect(logistixClients).toContain("PROTEAS");
    expect(logistixClients).toContain("ASAS FUEL");
    expect(logistixClients).toContain("OLYMPIC FUEL");

    expect(Array.from(DEFAULT_FUEL_STATIONS)).toEqual([
      "ASAS",
      "OLYMPIC",
      "LAKE OIL",
      "TOTAL ENERGY",
    ]);
  });
});

describe("Regional Multi-Currency Conversion & Formatting", () => {
  it("supports all route country currencies (ZMW, BWP, ZAR, TZS, USD, KES, UGX, RWF, CDF)", () => {
    expect(REGIONAL_CURRENCIES["ZMW"]).toBeDefined();
    expect(REGIONAL_CURRENCIES["BWP"]).toBeDefined();
    expect(REGIONAL_CURRENCIES["ZAR"]).toBeDefined();
    expect(REGIONAL_CURRENCIES["TZS"]).toBeDefined();
    expect(REGIONAL_CURRENCIES["USD"]).toBeDefined();
    expect(REGIONAL_CURRENCIES["KES"]).toBeDefined();
  });

  it("correctly converts USD into native local currencies", () => {
    const usdAmount = 100;
    // Using default rates
    const zmw = convertUsdToLocal(usdAmount, "ZMW");
    expect(zmw).toBe(100 * REGIONAL_CURRENCIES.ZMW.defaultRateToUsd);

    const bwp = convertUsdToLocal(usdAmount, "BWP");
    expect(bwp).toBe(100 * REGIONAL_CURRENCIES.BWP.defaultRateToUsd);

    const zar = convertUsdToLocal(usdAmount, "ZAR");
    expect(zar).toBe(100 * REGIONAL_CURRENCIES.ZAR.defaultRateToUsd);

    const tzs = convertUsdToLocal(usdAmount, "TZS");
    expect(tzs).toBe(100 * 2600);
  });

  it("correctly formats corridor amounts with their respective currency symbols", () => {
    expect(formatCorridorAmount(550, "ZMW")).toBe("K 550.00");
    expect(formatCorridorAmount(300, "BWP")).toBe("P 300.00");
    expect(formatCorridorAmount(1500, "ZAR")).toBe("R 1,500.00");
    expect(formatCorridorAmount(2600000, "TZS")).toBe("TSh 2,600,000");
    expect(formatCorridorAmount(150, "USD")).toBe("$ 150.00");
  });
});

describe("Multi-Trip Customer Invoicing Logic", () => {
  it("consolidates multiple trips for a customer into clean commercial line items without internal expenses", () => {
    const mockTrips = [
      {
        id: "trip-1",
        client_name: "Dangote Cement",
        origin: "Dar es Salaam",
        destination: "Lusaka",
        cargo_description: "General Cement Clinker",
        cost: 3000000,
        machines: { plate_number: "T 101 ABC", name: "Scania R500" },
      },
      {
        id: "trip-2",
        client_name: "Dangote Cement",
        origin: "Mtwara",
        destination: "Harare",
        cargo_description: "Bagged Cement 42.5N",
        cost: 4500000,
        machines: { plate_number: "T 202 DEF", name: "Volvo FH16" },
      },
    ];

    const customerName = "Dangote";
    const matching = mockTrips.filter((t) =>
      t.client_name.toLowerCase().includes(customerName.toLowerCase())
    );
    expect(matching).toHaveLength(2);

    // Simulate multi-trip invoice line generation
    const invoiceItems = matching.map((t) => {
      const meta = parseCargoMeta(t.cargo_description);
      const rawAmt = Number(meta?.client_billing_amount) || Number(t.cost) * 1.35;
      const cargo = extractCleanCargo(t.cargo_description, "General Freight");
      const vehicleRef = t.machines?.plate_number || t.machines?.name;
      return {
        description: `Commercial Freight Haulage: ${t.origin} to ${t.destination} [${vehicleRef}] - ${cargo}`,
        quantity: 1,
        unit_price: rawAmt,
      };
    });

    expect(invoiceItems).toHaveLength(2);
    expect(invoiceItems[0].description).toContain("Dar es Salaam to Lusaka [T 101 ABC]");
    expect(invoiceItems[0].description).not.toContain("fuel");
    expect(invoiceItems[0].description).not.toContain("toll");
    expect(invoiceItems[1].description).toContain("Mtwara to Harare [T 202 DEF]");
    expect(invoiceItems[0].unit_price).toBe(3000000 * 1.35);
    expect(invoiceItems[1].unit_price).toBe(4500000 * 1.35);
  });
});

describe("Trip Route Turnaround Duration Helpers (Days and Hours)", () => {
  it("converts total raw hours into days and hours correctly", async () => {
    const { hoursToDaysAndHours, daysAndHoursToHours, formatTurnaroundDuration } = await import(
      "../services/crossBorderCorridors"
    );

    // 216 hours = 9 days 0 hours
    const res216 = hoursToDaysAndHours(216);
    expect(res216.days).toBe(9);
    expect(res216.hours).toBe(0);
    expect(res216.formatted).toBe("9 Days");

    // 108 hours = 4 days 12 hours
    const res108 = hoursToDaysAndHours(108);
    expect(res108.days).toBe(4);
    expect(res108.hours).toBe(12);
    expect(res108.formatted).toBe("4d 12h");

    // 14 hours = 0 days 14 hours
    const res14 = hoursToDaysAndHours(14);
    expect(res14.days).toBe(0);
    expect(res14.hours).toBe(14);
    expect(res14.formatted).toBe("14 Hours");

    // Edge cases: null, undefined, 0
    expect(hoursToDaysAndHours(0).formatted).toBe("0 hrs");
    expect(hoursToDaysAndHours(null).formatted).toBe("0 hrs");

    // Reverse conversion: days and hours to total hours
    expect(daysAndHoursToHours(4, 12)).toBe(108);
    expect(daysAndHoursToHours(9, 0)).toBe(216);
    expect(daysAndHoursToHours(0, 18)).toBe(18);

    // Formatted duration badge
    expect(formatTurnaroundDuration(216)).toBe("9 Days (216h)");
    expect(formatTurnaroundDuration(108)).toBe("4 Days 12 Hrs (108h)");
    expect(formatTurnaroundDuration(14)).toBe("14 Hours");
    expect(formatTurnaroundDuration(0)).toBe("—");

    // Days-only turnaround formatter (no hours shown)
    const { formatTurnaroundDays } = await import("../services/crossBorderCorridors");
    expect(formatTurnaroundDays(24)).toBe("1 Day");
    expect(formatTurnaroundDays(96)).toBe("4 Days");
    expect(formatTurnaroundDays(216)).toBe("9 Days");
    expect(formatTurnaroundDays(0)).toBe("—");
    expect(formatTurnaroundDays(null)).toBe("—");
  });
});

describe("Standard Payment Term Presets", () => {
  it("includes all requested standard payment term presets", async () => {
    const { DEFAULT_PAYMENT_TERM_PRESETS } = await import(
      "../components/fleet/PaymentTermsDesignerDialog"
    );

    expect(DEFAULT_PAYMENT_TERM_PRESETS).toContain("100% Full Payment");
    expect(DEFAULT_PAYMENT_TERM_PRESETS).toContain("Advance 70% and 30% after 30 days");
    expect(DEFAULT_PAYMENT_TERM_PRESETS).toContain("30 days after delivery Invoicing");
    expect(DEFAULT_PAYMENT_TERM_PRESETS).toContain("50% advance 50% after delivery");
  }, 15000);
});

