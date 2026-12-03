import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  normalizeTrakzeeDriverKey,
  parseDriver,
  serializeDriverPayload,
} from "@/lib/fleet-metadata";

const LOGISTIX_ORG_ID = "df6b0c4b-e56b-4694-838a-0381eb480043";

type DriverRow = {
  id: string;
  organisation_id: string;
  full_name: string;
  phone: string | null;
  status: string;
  photo_url?: string | null;
  notes: string | null;
};

const dbState = vi.hoisted(() => ({
  orgExcludedDrivers: [] as string[],
  drivers: [] as DriverRow[],
  machines: [] as Array<{
    id: string;
    organisation_id: string;
    name: string;
    plate_number: string | null;
    category: string;
    status: string;
    notes: string | null;
  }>,
  deletedDriverIds: [] as string[],
  insertedDrivers: [] as DriverRow[],
}));

vi.mock("@/integrations/supabase/client", () => {
  const buildFrom = (table: string) => {
    const filters: Record<string, any> = {};
    let inIds: string[] = [];

    const builder: any = {
      select: (_cols?: string) => builder,
      eq: (col: string, val: any) => {
        filters[col] = val;
        return builder;
      },
      in: (col: string, vals: any[]) => {
        if (col === "id") inIds = vals;
        return builder;
      },
      maybeSingle: async () => {
        if (table === "organisations") {
          return {
            data: {
              id: LOGISTIX_ORG_ID,
              name: "LOGISTIXWARE TANZANIA",
              trakzee_enabled: true,
              trakzee_excluded_drivers: dbState.orgExcludedDrivers,
            },
            error: null,
          };
        }
        return { data: null, error: null };
      },
      insert: async (payload: any) => {
        const items = Array.isArray(payload) ? payload : [payload];
        for (const item of items) {
          const row: DriverRow = {
            id: item.id || `drv-${dbState.drivers.length + 1}`,
            organisation_id: item.organisation_id,
            full_name: item.full_name,
            phone: item.phone ?? null,
            status: item.status || "active",
            notes: item.notes ?? null,
          };
          dbState.drivers.push(row);
          dbState.insertedDrivers.push(row);
        }
        return { data: items, error: null };
      },
      update: (payload: any) => {
        return {
          eq: async (col: string, val: any) => {
            if (table === "organisations" && col === "id" && val === LOGISTIX_ORG_ID) {
              if (Array.isArray(payload.trakzee_excluded_drivers)) {
                dbState.orgExcludedDrivers = [...payload.trakzee_excluded_drivers];
              }
            }
            if (table === "drivers" && col === "id") {
              dbState.drivers = dbState.drivers.map((d) => (d.id === val ? { ...d, ...payload } : d));
            }
            return { error: null };
          },
        };
      },
      delete: () => {
        const delBuilder: any = {
          in: async (_col: string, ids: string[]) => {
            dbState.deletedDriverIds.push(...ids);
            dbState.drivers = dbState.drivers.filter((d) => !ids.includes(d.id));
            return { error: null };
          },
          eq: async (_col: string, id: string) => {
            dbState.deletedDriverIds.push(id);
            dbState.drivers = dbState.drivers.filter((d) => d.id !== id);
            return { error: null };
          },
        };
        return delBuilder;
      },
      then: (resolve: (res: { data: any; error: any }) => void) => {
        if (table === "drivers") {
          const rows = filters.organisation_id
            ? dbState.drivers.filter((d) => d.organisation_id === filters.organisation_id)
            : dbState.drivers;
          resolve({ data: rows, error: null });
          return;
        }
        if (table === "machines") {
          const rows = filters.organisation_id
            ? dbState.machines.filter((m) => m.organisation_id === filters.organisation_id)
            : dbState.machines;
          resolve({ data: rows, error: null });
          return;
        }
        resolve({ data: [], error: null });
      },
    };
    return builder;
  };

  return {
    supabase: {
      from: buildFrom,
      functions: {
        invoke: vi.fn(async () => ({
          data: { success: true, vehicles_returned: 0, vehicles_updated: 0, last_synced_at: new Date().toISOString() },
          error: null,
        })),
      },
    },
  };
});

import {
  excludeTrakzeeDriver,
  getExcludedTrakzeeDrivers,
  isDeletedDriverRecord,
  reconcileTrakzeeDrivers,
  softDeleteTrakzeeDriver,
  syncTrakzeeDrivers,
  unexcludeTrakzeeDriver,
} from "@/services/trakzeeService";

describe("Trakzee Live Driver Sync — Deletions & Manual Edits (Logistixware)", () => {
  beforeEach(() => {
    localStorage.clear();
    dbState.orgExcludedDrivers = [];
    dbState.drivers = [];
    dbState.machines = [];
    dbState.deletedDriverIds = [];
    dbState.insertedDrivers = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (String(url).includes("generateAccessToken")) {
          return new Response(JSON.stringify({ data: { token: "mock-token" } }), { status: 200 });
        }
        return new Response(
          JSON.stringify({
            root: {
              VehicleData: [
                {
                  Vehicle_No: "T 101 AAA",
                  Driver_Name: "Inactive Former Driver",
                },
                {
                  Vehicle_No: "T 202 BBB",
                  Driver_Name: "Active Working Driver",
                },
              ],
            },
          }),
          { status: 200 },
        );
      }),
    );
  });

  it("preserves Trakzee key, assigned vehicle, source, and exact manual name casing when editing a driver", () => {
    const serialized = serializeDriverPayload({
      driver_code: "DRV-014",
      full_name: "J. M. McDonald",
      phone: "+255 754 111 222",
      status: "active",
      assigned_vehicle: "T 444 DKL",
      source: "trakzee_telematics",
      trakzee_driver_key: "  JOHN   MCDONALD ",
      manually_edited: true,
      user_notes: "Senior Dar-Lusaka corridor driver",
    });

    const parsed = parseDriver({
      id: "drv-edited-1",
      ...serialized,
    });

    expect(parsed.full_name).toBe("J. M. McDonald");
    expect(parsed.phone).toBe("+255 754 111 222");
    expect(parsed.assigned_vehicle).toBe("T 444 DKL");
    expect(parsed.source).toBe("trakzee_telematics");
    expect(parsed.trakzee_driver_key).toBe("john mcdonald");
    expect(parsed.manually_edited).toBe(true);
    expect(parsed.user_notes).toBe("Senior Dar-Lusaka corridor driver");
  });

  it("excludes deleted Trakzee drivers so syncTrakzeeDrivers never re-imports them for Logistixware", async () => {
    dbState.machines = [
      {
        id: "mach-1",
        organisation_id: LOGISTIX_ORG_ID,
        name: "T 101 AAA",
        plate_number: "T 101 AAA",
        category: "Vehicle",
        status: "operational",
        notes: JSON.stringify({
          telematics: { driver_name: "Inactive Former Driver" },
        }),
      },
      {
        id: "mach-2",
        organisation_id: LOGISTIX_ORG_ID,
        name: "T 202 BBB",
        plate_number: "T 202 BBB",
        category: "Vehicle",
        status: "operational",
        notes: JSON.stringify({
          telematics: { driver_name: "Active Working Driver" },
        }),
      },
    ];

    await excludeTrakzeeDriver(LOGISTIX_ORG_ID, ["Inactive Former Driver"]);
    const excluded = await getExcludedTrakzeeDrivers(LOGISTIX_ORG_ID);
    expect(excluded.has("inactive former driver")).toBe(true);

    const res = await syncTrakzeeDrivers(LOGISTIX_ORG_ID);

    expect(res.success).toBe(true);
    expect(res.drivers_imported).toBe(1);
    expect(res.drivers).toEqual(["Active Working Driver"]);
    expect(dbState.drivers.map((d) => d.full_name)).toEqual(["Active Working Driver"]);
  });

  it("preserves manually edited/renamed Trakzee driver changes and cleans up stray duplicates", async () => {
    // User edited "musa saidi" in MachineCare -> renamed to "Musa H. Saidi" with phone & status updates
    const editedPayload = serializeDriverPayload({
      driver_code: "DRV-021",
      full_name: "Musa H. Saidi",
      phone: "+255 713 999 000",
      status: "on_leave",
      assigned_vehicle: "T 505 CCC",
      source: "trakzee_telematics",
      trakzee_driver_key: "musa saidi",
      manually_edited: true,
    });

    dbState.drivers = [
      {
        id: "drv-edited-musa",
        organisation_id: LOGISTIX_ORG_ID,
        ...editedPayload,
      },
      // Simulate an older/edge sync inserting an unedited duplicate under the old Trakzee name
      {
        id: "drv-dup-auto",
        organisation_id: LOGISTIX_ORG_ID,
        full_name: "Musa Saidi",
        phone: null,
        status: "active",
        notes: JSON.stringify({
          driver_code: "DRV-999",
          source: "trakzee_telematics",
          trakzee_driver_key: "musa saidi",
          manually_edited: false,
        }),
      },
    ];

    dbState.machines = [
      {
        id: "mach-3",
        organisation_id: LOGISTIX_ORG_ID,
        name: "T 505 CCC",
        plate_number: "T 505 CCC",
        category: "Vehicle",
        status: "operational",
        notes: JSON.stringify({
          telematics: { driver_name: "Musa Saidi" },
        }),
      },
    ];

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (String(url).includes("generateAccessToken")) {
          return new Response(JSON.stringify({ data: { token: "mock-token" } }), { status: 200 });
        }
        return new Response(
          JSON.stringify({
            root: {
              VehicleData: [
                {
                  Vehicle_No: "T 505 CCC",
                  Driver_Name: "Musa Saidi",
                },
              ],
            },
          }),
          { status: 200 },
        );
      }),
    );

    const removed = await reconcileTrakzeeDrivers(LOGISTIX_ORG_ID);
    expect(removed).toBe(1);
    expect(dbState.deletedDriverIds).toContain("drv-dup-auto");

    const syncRes = await syncTrakzeeDrivers(LOGISTIX_ORG_ID);
    expect(syncRes.success).toBe(true);
    expect(syncRes.drivers_imported).toBe(0);
    expect(dbState.drivers).toHaveLength(1);
    expect(dbState.drivers[0].full_name).toBe("Musa H. Saidi");
    expect(dbState.drivers[0].phone).toBe("+255 713 999 000");
    expect(dbState.drivers[0].status).toBe("on_leave");
  });

  it("allows un-excluding a driver key when a manager manually re-registers the driver", async () => {
    await excludeTrakzeeDriver(LOGISTIX_ORG_ID, ["Baraka Juma"]);
    expect((await getExcludedTrakzeeDrivers(LOGISTIX_ORG_ID)).has(normalizeTrakzeeDriverKey("Baraka Juma"))).toBe(true);

    await unexcludeTrakzeeDriver(LOGISTIX_ORG_ID, ["  baraka   juma "]);
    expect((await getExcludedTrakzeeDrivers(LOGISTIX_ORG_ID)).has("baraka juma")).toBe(false);
  });

  it("keeps deleted Trakzee drivers permanently excluded after logout/login (empty localStorage & no org column)", async () => {
    dbState.drivers = [
      {
        id: "drv-old-1",
        organisation_id: LOGISTIX_ORG_ID,
        full_name: "Former Driver One",
        status: "active",
        notes: JSON.stringify({
          source: "trakzee_telematics",
          trakzee_driver_key: "former driver one",
          manually_edited: false,
        }),
      },
    ];

    const delRes = await softDeleteTrakzeeDriver(LOGISTIX_ORG_ID, {
      id: "drv-old-1",
      full_name: "Former Driver One",
      trakzee_driver_key: "former driver one",
    });
    expect(delRes.success).toBe(true);
    expect(isDeletedDriverRecord(dbState.drivers[0])).toBe(true);

    // Simulate logout + login on a completely fresh browser/device where localStorage & orgExcludedDrivers are empty
    localStorage.clear();
    dbState.orgExcludedDrivers = [];

    const excludedAfterRelogin = await getExcludedTrakzeeDrivers(LOGISTIX_ORG_ID);
    expect(excludedAfterRelogin.has("former driver one")).toBe(true);

    // Simulate server-side Trakzee sync updating machines with both the deleted driver and an active new driver
    dbState.machines = [
      {
        id: "m-relogin-1",
        organisation_id: LOGISTIX_ORG_ID,
        name: "T 901 DDD",
        plate_number: "T 901 DDD",
        category: "Vehicle",
        status: "running",
        notes: JSON.stringify({ telematics: { driver_name: "Former Driver One" } }),
      },
      {
        id: "m-relogin-2",
        organisation_id: LOGISTIX_ORG_ID,
        name: "T 902 EEE",
        plate_number: "T 902 EEE",
        category: "Vehicle",
        status: "running",
        notes: JSON.stringify({ telematics: { driver_name: "Active New Driver" } }),
      },
    ];

    const syncRes = await syncTrakzeeDrivers(LOGISTIX_ORG_ID);
    expect(syncRes.success).toBe(true);
    expect(syncRes.drivers_imported).toBe(1);
    const activeVisibleDrivers = dbState.drivers.filter((d) => !isDeletedDriverRecord(d));
    expect(activeVisibleDrivers.map((d) => d.full_name)).toEqual(["Active New Driver"]);
  });
});
