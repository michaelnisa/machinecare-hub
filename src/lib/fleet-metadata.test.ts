import { describe, it, expect } from "vitest";
import {
  parseCargoMeta,
  extractCleanCargo,
  parseTrip,
  serializeTripPayload,
  hashDriverPin,
  verifyDriverPin,
  verifyDriverIdentitySecret,
  generateStaffNumber,
  updateStaffNumberYear,
  formatDriverContract,
  parseDriver,
  serializeDriverPayload,
} from "./fleet-metadata";

describe("fleet-metadata cargo and corridor parser", () => {
  it("should extract fields from intact JSON cargo description", () => {
    const rawJson = JSON.stringify({
      client: "RTW - DUBAI",
      order_no: "ORD-9921",
      cargo: "CONTAINER",
      purpose: "Transit Run: Zambia Corridor",
      client_billing_amount: 7300,
      billing_currency: "USD",
      exchange_rate: 2600,
    });

    const parsed = parseCargoMeta(rawJson);
    expect(parsed).not.toBeNull();
    expect(parsed?.client).toBe("RTW - DUBAI");
    expect(parsed?.order_no).toBe("ORD-9921");
    expect(parsed?.cargo).toBe("CONTAINER");
    expect(parsed?.client_billing_amount).toBe(7300);

    const clean = extractCleanCargo(rawJson);
    expect(clean).toBe("CONTAINER");
  });

  it("should gracefully extract fields from truncated JSON strings without error", () => {
    // Truncated string missing closing brackets/braces (identical to user reported error)
    const truncatedPayload = `{"client":"RTW - DUBAI","order_no":"NONE","client_billing_amount":7300,"billing_currency":"USD","payment_terms":"70% Adance and 30% after submission POD and interchange","tax_percent":0,"include_statutory_tolls":true,"est_hours":96,"is_round_trip":true,"purpose":"Transit Run: Zambia Corridor – Tunduma / Nakonde Border","cargo":"CONTAINER","route_notes":"Primary SADC freight corridor connecting Dar Port to Zambia, DRC Katanga, and Zimbabwe via Tunduma/Nakonde OSBP. (Primary Border: Tunduma / Nakonde OSBP)","estimated_return_at":"2026-11-14T07:18:13.417Z","corridor_id":"zambia_tunduma_nakonde","corridor_name":"Zambia Corridor – Tunduma / Nakonde Border","border_post":"Tunduma / Nakonde OSBP","currency":"USD","exchange_rate":2600,"expenses":[{"id":"zm_road_toll","title":"Road Toll (RDA User Charges)","category":"toll","amountUsd":369,"amountTzs":959400,"amount":369,"currency":"USD","notes":"Road Development Agency (RDA) heavy`;

    const parsed = parseCargoMeta(truncatedPayload);
    expect(parsed).not.toBeNull();
    expect(parsed?.client).toBe("RTW - DUBAI");
    expect(parsed?.order_no).toBe("NONE");
    expect(parsed?.cargo).toBe("CONTAINER");
    expect(parsed?.client_billing_amount).toBe(7300);
    expect(parsed?.billing_currency).toBe("USD");
    expect(parsed?.exchange_rate).toBe(2600);
    expect(parsed?.corridor_id).toBe("zambia_tunduma_nakonde");

    const clean = extractCleanCargo(truncatedPayload);
    expect(clean).toBe("CONTAINER");
    // Ensure raw JSON never leaks
    expect(clean.startsWith("{")).toBe(false);
  });

  it("should preserve plain text cargo description", () => {
    expect(extractCleanCargo("20ft Container of Copper Cathodes")).toBe("20ft Container of Copper Cathodes");
    expect(extractCleanCargo(null, "Fertilizer Delivery")).toBe("Fertilizer Delivery");
    expect(extractCleanCargo(undefined, null)).toBe("Commercial Freight");
  });

  it("should never leave raw_cargo as raw JSON string in parseTrip", () => {
    const rawTrip = {
      id: "trip-123",
      cargo_description: `{"client":"Bollore Logistics","order_no":"BOL-55","cargo":"Loose Timber","est_hours":48`,
      origin: "Dar es Salaam",
      destination: "Mbeya",
    };

    const trip = parseTrip(rawTrip);
    expect(trip.client_name).toBe("Bollore Logistics");
    expect(trip.client_order_number).toBe("BOL-55");
    expect(trip.raw_cargo).toBe("Loose Timber");
    expect(trip.raw_cargo?.startsWith("{")).toBe(false);
  });
});

describe("driver portal PIN & recovery security", () => {
  it("hashes driver PINs with SHA-256 and verifies both hashed and legacy plaintext PINs", async () => {
    const hashed = await hashDriverPin("drv-123", "4829");
    expect(hashed.startsWith("sha256:")).toBe(true);
    expect(hashed).not.toContain("4829");

    const okHashed = await verifyDriverPin("drv-123", "4829", hashed);
    expect(okHashed).toEqual({ valid: true, needsUpgrade: false });

    const wrongHashed = await verifyDriverPin("drv-123", "1111", hashed);
    expect(wrongHashed).toEqual({ valid: false, needsUpgrade: false });

    const legacy = await verifyDriverPin("drv-123", "4829", "4829");
    expect(legacy).toEqual({ valid: true, needsUpgrade: true });
  });

  it("rejects phone number last-4 digits for PIN recovery and requires Driver ID or Licence", () => {
    const driver = {
      driver_code: "DRV-042",
      licence_number: "TZ-LIC-9981",
      phone: "+255754123456",
    };

    expect(verifyDriverIdentitySecret(driver, "3456")).toBe(false);
    expect(verifyDriverIdentitySecret(driver, "DRV-042")).toBe(true);
    expect(verifyDriverIdentitySecret(driver, "TZ-LIC-9981")).toBe(true);
  });

  it("serializes and parses seal_number and container_number cleanly", () => {
    const payload = serializeTripPayload({
      machine_id: "m-1",
      driver_id: "d-1",
      status: "in_progress",
      start_at: "2026-12-03T10:00:00Z",
      end_at: null,
      start_odo: 120000,
      end_odo: null,
      origin: "Dar es Salaam",
      destination: "Lusaka",
      client_name: "Logistix Client",
      client_order_number: "DO-551",
      cargo: "40ft Container",
      estimated_hours: 96,
      seal_number: "SL-884920",
      container_number: "MSKU 904821-0",
      trailer_id: "trl-1",
      trailer_number: "T 882 EFG",
    });

    const parsed = parseTrip({ id: "t-1", ...payload });
    expect(parsed.seal_number).toBe("SL-884920");
    expect(parsed.container_number).toBe("MSKU 904821-0");
    expect(parsed.trailer_id).toBe("trl-1");
    expect(parsed.trailer_number).toBe("T 882 EFG");
    expect(parsed.raw_cargo).toBe("40ft Container");
  });

  it("generates LW/{YEAR}/{0000N} staff and driver numbers and updates year when start date changes", () => {
    expect(generateStaffNumber([], "2026-03-10")).toBe("LW/2026/00001");
    expect(
      generateStaffNumber(["LW/2026/00001", "LW/2025/00007"], "2026-12-04")
    ).toBe("LW/2026/00008");
    expect(
      generateStaffNumber(["LW/2026/00007"], "2024-06-01")
    ).toBe("LW/2024/00008");
    expect(updateStaffNumberYear("LW/2026/00008", "2023-08-15")).toBe("LW/2023/00008");
    expect(updateStaffNumberYear("CUSTOM-99", "2023-08-15")).toBe("CUSTOM-99");
  });

  it("serializes and parses 1-year, 2-year, and 3-year driver contracts and start working date", () => {
    expect(formatDriverContract("1_year")).toBe("1 Year Contract");
    expect(formatDriverContract("2_year")).toBe("2 Year Contract");
    expect(formatDriverContract("3_year")).toBe("3 Year Contract");

    const serialized = serializeDriverPayload({
      driver_code: "LW/2026/00008",
      full_name: "Hassan Mwinyi",
      phone: "+255754999111",
      status: "active",
      contract_type: "2_year",
      date_of_joining: "2026-01-15",
    });
    const parsed = parseDriver({ id: "drv-test-1", ...serialized });
    expect(parsed.driver_code).toBe("LW/2026/00008");
    expect(parsed.contract_type).toBe("2_year");
    expect(parsed.date_of_joining).toBe("2026-01-15");
  });
});
