import { describe, it, expect } from "vitest";
import { classifyTrakzeeAlert } from "@/services/trakzeeService";
import {
  DEFAULT_VEHICLE_SERVICE_INTERVAL_KM,
  STANDARD_FLEET_PM_PACKAGES,
  computeOdoPmStatus,
  getPmAutoWoThresholdKm,
  getPmDueSoonThresholdKm,
} from "@/services/fleetPmService";
import { parseMachine } from "@/lib/fleet-metadata";

describe("Trakzee safety alert classification", () => {
  it("classifies SOS panic, power cut, tampering, fuel drop, and DMS alerts as critical", () => {
    expect(classifyTrakzeeAlert("SOS Button Pressed").alertType).toBe("sos");
    expect(classifyTrakzeeAlert("SOS Button Pressed").severity).toBe("critical");

    expect(classifyTrakzeeAlert("Main Power Disconnect").alertType).toBe("power_cut");
    expect(classifyTrakzeeAlert("Normal", 0, 0).alertType).toBe("power_cut");
    expect(classifyTrakzeeAlert("Normal", 0, 0).severity).toBe("critical");

    expect(classifyTrakzeeAlert("GPS Jamming / Tamper").alertType).toBe("tampering");
    expect(classifyTrakzeeAlert("Sudden Fuel Drop 85L").alertType).toBe("fuel_drop");
    expect(classifyTrakzeeAlert("Driver Fatigue Drowsiness").alertType).toBe("fatigue_dms");
  });

  it("differentiates warning vs critical overspeed thresholds (80 km/h vs 95 km/h)", () => {
    const warn = classifyTrakzeeAlert("Overspeed", 88);
    expect(warn.alertType).toBe("overspeed");
    expect(warn.severity).toBe("warning");
    expect(warn.title).toContain("88 km/h");

    const crit = classifyTrakzeeAlert("Overspeed", 102);
    expect(crit.alertType).toBe("overspeed");
    expect(crit.severity).toBe("critical");
    expect(crit.title).toContain("102 km/h");
  });

  it("classifies harsh driving, geofence, idling, low battery, and offline alerts", () => {
    expect(classifyTrakzeeAlert("Harsh Braking").alertType).toBe("harsh_braking");
    expect(classifyTrakzeeAlert("Harsh Acceleration").alertType).toBe("harsh_acceleration");
    expect(classifyTrakzeeAlert("Sharp Turn / Harsh Cornering").alertType).toBe("harsh_cornering");
    expect(classifyTrakzeeAlert("Geofence Exit").alertType).toBe("geofence_exit");
    expect(classifyTrakzeeAlert("Geofence Entry").alertType).toBe("geofence_entry");
    expect(classifyTrakzeeAlert("Excessive Idling").alertType).toBe("idling");
    expect(classifyTrakzeeAlert("Battery Check", 0, 10.8).alertType).toBe("low_battery");
    expect(classifyTrakzeeAlert("Battery Check", 0, 10.8).severity).toBe("warning");
    expect(classifyTrakzeeAlert("GPS Signal Lost").alertType).toBe("gps_signal_lost");
    expect(classifyTrakzeeAlert("Device Offline").alertType).toBe("device_offline");
  });
});

describe("Trakzee extended live telematics extraction", () => {
  it("extracts rich Trakzee live sensor fields from structured notes & raw payload", () => {
    const vehicle = parseMachine({
      id: "m-1",
      name: "T 123 ABC",
      plate_number: "T 123 ABC",
      category: "Vehicle",
      status: "operational",
      current_odometer_km: 142500,
      notes: JSON.stringify({
        telematics_imei: "864920041234567",
        telematics: {
          speed: 72,
          ignition: true,
          battery_volt: 27.4,
          battery_percentage: 98,
          location: "Morogoro Highway, Chalinze",
          driver_name: "Juma Hassan",
          today_distance_km: 184.6,
          fuel_level: 310,
          temperature_c: 26.5,
          gps_fix: true,
          poi: "Chalinze Weighbridge",
          raw: {
            Status: "Running",
            GPS: "ON",
          },
        },
      }),
    });

    expect(vehicle.telematics_speed).toBe(72);
    expect(vehicle.telematics_ignition).toBe(true);
    expect(vehicle.telematics_battery_volt).toBe(27.4);
    expect(vehicle.telematics_battery_pct).toBe(98);
    expect(vehicle.telematics_today_distance_km).toBe(184.6);
    expect(vehicle.telematics_fuel_level).toBe(310);
    expect(vehicle.telematics_temperature_c).toBe(26.5);
    expect(vehicle.telematics_gps_fix).toBe(true);
    expect(vehicle.telematics_poi).toBe("Chalinze Weighbridge");
    expect(vehicle.telematics_driver_name).toBe("Juma Hassan");
  });
});

describe("2,500 km vehicle maintenance service interval", () => {
  it("uses 2,500 km as the standard default and Service A routine interval", () => {
    expect(DEFAULT_VEHICLE_SERVICE_INTERVAL_KM).toBe(2500);
    const serviceA = STANDARD_FLEET_PM_PACKAGES.find((p) => p.id === "service_a_oil_filter");
    expect(serviceA).toBeDefined();
    expect(serviceA?.intervalKm).toBe(2500);
    expect(serviceA?.description).toContain("2,500 km");
  });

  it("computes scaled due-soon (500 km) and auto-WO (250 km) thresholds for 2,500 km service", () => {
    expect(getPmDueSoonThresholdKm(2500)).toBe(500);
    expect(getPmAutoWoThresholdKm(2500)).toBe(250);
  });

  it("correctly computes ok, due_soon, and overdue PM status on a 2,500 km move distance", () => {
    const baseSchedule = {
      id: "sched-1",
      machine_id: "veh-1",
      name: "Service A: Engine Oil & Filter Service",
      service_type: "small",
      interval_hours: null, // tests fallback to 2,500 km
      last_service_hours: 10000,
      next_due_hours: 12500,
    };

    const ok = computeOdoPmStatus(baseSchedule, 10500);
    expect(ok.intervalKm).toBe(2500);
    expect(ok.remainingKm).toBe(2000);
    expect(ok.progressPct).toBe(20);
    expect(ok.status).toBe("ok");

    const dueSoon = computeOdoPmStatus(baseSchedule, 12100);
    expect(dueSoon.remainingKm).toBe(400);
    expect(dueSoon.progressPct).toBe(84);
    expect(dueSoon.status).toBe("due_soon");

    const overdue = computeOdoPmStatus(baseSchedule, 12650);
    expect(overdue.remainingKm).toBe(-150);
    expect(overdue.progressPct).toBe(100);
    expect(overdue.status).toBe("overdue");
    expect(overdue.statusLabel).toBe("Overdue by 150 km");
  });
});
