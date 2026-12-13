import { describe, it, expect } from "vitest";
import {
  calculateHaversineDistance,
  knotsToKmh,
  isPointInCircleGeofence,
  isPointInPolygonGeofence,
  computeRouteMetricsFromBreadcrumbs,
  classifyOfflineReplayPacket,
  generateTrackerSmsCommands,
  aggregateDailyDistanceFromPositions,
  resolveTraccarProtocol,
  resolveVehicleMotionStatus,
  escapeHtml,
  toEatDateString,
  computeDeviceHealthSummary,
  GPS_HARDWARE_PROFILES,
  type RouteBreadcrumb,
  type GpsDevice,
} from "../services/gpsService";
import { computeOdoPmStatus } from "../services/fleetPmService";

describe("GPS Telematics Engine & Geofencing Math", () => {
  describe("Haversine Distance Calculation", () => {
    it("should compute 0 distance for identical coordinates", () => {
      const dist = calculateHaversineDistance(-6.816064, 39.280358, -6.816064, 39.280358);
      expect(dist).toBe(0);
    });

    it("should calculate correct real-world distance between Dar es Salaam and Morogoro (~180km)", () => {
      // Dar es Salaam: -6.8235, 39.2695
      // Morogoro: -6.8278, 37.6698
      const dist = calculateHaversineDistance(-6.8235, 39.2695, -6.8278, 37.6698);
      expect(dist).toBeGreaterThan(170);
      expect(dist).toBeLessThan(185);
    });

    it("should calculate correct distance between Dar es Salaam and Dodoma (~450km)", () => {
      // Dodoma: -6.1630, 35.7516
      const dist = calculateHaversineDistance(-6.8235, 39.2695, -6.1630, 35.7516);
      expect(dist).toBeGreaterThan(390);
      expect(dist).toBeLessThan(420);
    });
  });

  describe("Speed Conversion (Knots to KM/H)", () => {
    it("should convert 0 knots to 0 km/h", () => {
      expect(knotsToKmh(0)).toBe(0);
    });

    it("should correctly convert nautical knots to km/h (1 knot = 1.852 km/h)", () => {
      expect(knotsToKmh(10)).toBeCloseTo(18.52, 2);
      expect(knotsToKmh(50)).toBeCloseTo(92.6, 1);
    });
  });

  describe("Circular Geofence Evaluation", () => {
    // Dar es Salaam Port: -6.8235, 39.2695, radius = 1000m (1km)
    const portLat = -6.8235;
    const portLon = 39.2695;
    const radiusMeters = 1000;

    it("should return true when vehicle is exactly at center", () => {
      expect(isPointInCircleGeofence(portLat, portLon, portLat, portLon, radiusMeters)).toBe(true);
    });

    it("should return true when vehicle is 300m away (inside perimeter)", () => {
      // small delta ~ 0.002 deg is approx 220m
      const testLat = portLat + 0.002;
      const testLon = portLon + 0.001;
      expect(isPointInCircleGeofence(testLat, testLon, portLat, portLon, radiusMeters)).toBe(true);
    });

    it("should return false when vehicle is 5km away (outside perimeter)", () => {
      // 0.05 deg is ~5.5km away
      const testLat = portLat + 0.05;
      const testLon = portLon + 0.05;
      expect(isPointInCircleGeofence(testLat, testLon, portLat, portLon, radiusMeters)).toBe(false);
    });
  });

  describe("Polygon Geofence Ray-Casting Algorithm", () => {
    // Triangular yard: [ [0, 0], [0, 10], [10, 0] ]
    const triangleYard: [number, number][] = [
      [0, 0],
      [0, 10],
      [10, 0],
    ];

    it("should identify point inside polygon", () => {
      expect(isPointInPolygonGeofence(2, 2, triangleYard)).toBe(true);
    });

    it("should identify point clearly outside polygon", () => {
      expect(isPointInPolygonGeofence(8, 8, triangleYard)).toBe(false);
      expect(isPointInPolygonGeofence(-1, -1, triangleYard)).toBe(false);
    });

    // Rectangular yard: Dar Depot [ [-6.80, 39.20], [-6.80, 39.30], [-6.90, 39.30], [-6.90, 39.20] ]
    const darDepot: [number, number][] = [
      [-6.80, 39.20],
      [-6.80, 39.30],
      [-6.90, 39.30],
      [-6.90, 39.20],
    ];

    it("should detect truck inside Dar Depot boundary", () => {
      expect(isPointInPolygonGeofence(-6.85, 39.25, darDepot)).toBe(true);
    });

    it("should detect truck outside Dar Depot boundary", () => {
      expect(isPointInPolygonGeofence(-6.70, 39.25, darDepot)).toBe(false);
      expect(isPointInPolygonGeofence(-6.85, 39.35, darDepot)).toBe(false);
    });

    it("should handle degenerate / empty polygons safely without throwing", () => {
      expect(isPointInPolygonGeofence(0, 0, [])).toBe(false);
      expect(isPointInPolygonGeofence(0, 0, [[0, 0], [1, 1]])).toBe(false);
    });
  });

  describe("GPS Multipath & Anomaly Detection Logic", () => {
    it("should flag impossible jump (> 150km between consecutive pings) as anomaly", () => {
      // Dar es Salaam to Nairobi: ~670km
      const darLat = -6.8235;
      const darLon = 39.2695;
      const nairobiLat = -1.2921;
      const nairobiLon = 36.8219;

      const jumpKm = calculateHaversineDistance(darLat, darLon, nairobiLat, nairobiLon);
      const isMultipathAnomaly = jumpKm > 150;

      expect(isMultipathAnomaly).toBe(true);
    });

    it("should accept realistic highway transit between consecutive pings (< 10km)", () => {
      // 1 minute at 80 km/h = ~1.33 km
      const p1Lat = -6.8235;
      const p1Lon = 39.2695;
      const p2Lat = -6.8350;
      const p2Lon = 39.2750;

      const deltaKm = calculateHaversineDistance(p1Lat, p1Lon, p2Lat, p2Lon);
      expect(deltaKm).toBeLessThan(150);
      expect(deltaKm).toBeGreaterThan(1);
    });
  });

  describe("Exact Breadcrumb Route Metrics (Distance, Driving, Idling, Stops)", () => {
    it("should compute accurate Haversine distance and separate driving, idling, and stopped durations", () => {
      const base = new Date("2026-12-06T08:00:00Z").getTime();
      const atMin = (m: number) => new Date(base + m * 60000).toISOString();

      const breadcrumbs: RouteBreadcrumb[] = [
        // 08:00 start driving
        { latitude: -6.8235, longitude: 39.2695, speedKmh: 0, heading: 270, ignition: true, recordedAt: atMin(0) },
        // 08:05 moving ~5 km west
        { latitude: -6.8235, longitude: 39.2245, speedKmh: 60, heading: 270, ignition: true, recordedAt: atMin(5) },
        // 08:10 moving ~5 km further west
        { latitude: -6.8235, longitude: 39.1795, speedKmh: 80, heading: 270, ignition: true, recordedAt: atMin(10) },
        // 08:15 idling (ignition ON, speed 0)
        { latitude: -6.8235, longitude: 39.1795, speedKmh: 0, heading: 270, ignition: true, recordedAt: atMin(15) },
        // 08:20 still idling (5 min)
        { latitude: -6.8235, longitude: 39.1795, speedKmh: 1, heading: 270, ignition: true, recordedAt: atMin(20) },
        // 08:30 stopped (ignition OFF, speed 0)
        { latitude: -6.8235, longitude: 39.1795, speedKmh: 0, heading: 270, ignition: false, recordedAt: atMin(30) },
        // 08:35 resumes driving
        { latitude: -6.8235, longitude: 39.1345, speedKmh: 55, heading: 270, ignition: true, recordedAt: atMin(35) },
      ];

      const metrics = computeRouteMetricsFromBreadcrumbs(breadcrumbs);

      // 3 moving segments of ~0.045 deg lon near equator (~5 km each = ~15 km total)
      expect(metrics.totalDistanceKm).toBeGreaterThan(14);
      expect(metrics.totalDistanceKm).toBeLessThan(16);
      expect(metrics.maxSpeedKmh).toBe(80);
      expect(metrics.avgSpeedKmh).toBe(65); // (60+80+55)/3 = 65
      expect(metrics.drivingDurationMinutes).toBe(15); // 5 + 5 + 5
      expect(metrics.idleDurationMinutes).toBe(10); // 5 + 5
      expect(metrics.stopDurationMinutes).toBe(10); // 10
      expect(metrics.stops.length).toBe(1);
      expect(metrics.stops[0].durationMinutes).toBe(20); // 08:15 to 08:35
    });

    it("should discard >150 km GPS multipath teleport jumps from total distance", () => {
      const base = new Date("2026-12-06T09:00:00Z").getTime();
      const atMin = (m: number) => new Date(base + m * 60000).toISOString();

      const breadcrumbs: RouteBreadcrumb[] = [
        { latitude: -6.8235, longitude: 39.2695, speedKmh: 50, heading: 0, ignition: true, recordedAt: atMin(0) },
        // Impossible jump to Nairobi (~670 km in 1 minute)
        { latitude: -1.2921, longitude: 36.8219, speedKmh: 50, heading: 0, ignition: true, recordedAt: atMin(1) },
        // Normal short leg near Nairobi (~1.1 km)
        { latitude: -1.3021, longitude: 36.8219, speedKmh: 60, heading: 180, ignition: true, recordedAt: atMin(2) },
      ];

      const metrics = computeRouteMetricsFromBreadcrumbs(breadcrumbs);
      expect(metrics.totalDistanceKm).toBeGreaterThan(0.5);
      expect(metrics.totalDistanceKm).toBeLessThan(3);
    });

    it("should handle empty or single-point routes cleanly", () => {
      const empty = computeRouteMetricsFromBreadcrumbs([]);
      expect(empty.totalDistanceKm).toBe(0);
      expect(empty.drivingDurationMinutes).toBe(0);
      expect(empty.idleDurationMinutes).toBe(0);
      expect(empty.stopDurationMinutes).toBe(0);
      expect(empty.stops).toEqual([]);
    });
  });

  describe("Offline 2G/4G Black-Box Replay Guard & Multi-Brand SMS Provisioning", () => {
    it("should archive out-of-order buffered points without overwriting live map or firing alerts", () => {
      const nowMs = new Date("2026-12-06T12:00:00Z").getTime();
      const latestLiveAt = "2026-12-06T11:59:30Z";
      const oldBufferedAt = "2026-12-06T09:15:00Z";

      const result = classifyOfflineReplayPacket(oldBufferedAt, latestLiveAt, nowMs);

      expect(result.isOutOfOrder).toBe(true);
      expect(result.isHistoricalReplay).toBe(true);
      expect(result.shouldPersistBreadcrumb).toBe(true);
      expect(result.shouldUpdateLivePosition).toBe(false);
      expect(result.shouldRunMultipathCheckAgainstLatest).toBe(false);
      expect(result.shouldFireRealtimeAlerts).toBe(false);
    });

    it("should suppress real-time alert spam for stale FIFO buffered points (>15 min old)", () => {
      const nowMs = new Date("2026-12-06T12:00:00Z").getTime();
      const prevBufferedAt = "2026-12-06T09:10:00Z";
      const nextBufferedAt = "2026-12-06T09:15:00Z";

      const result = classifyOfflineReplayPacket(nextBufferedAt, prevBufferedAt, nowMs);

      expect(result.isOutOfOrder).toBe(false);
      expect(result.isHistoricalReplay).toBe(true);
      expect(result.shouldPersistBreadcrumb).toBe(true);
      expect(result.shouldUpdateLivePosition).toBe(true);
      expect(result.shouldRunMultipathCheckAgainstLatest).toBe(true);
      expect(result.shouldFireRealtimeAlerts).toBe(false);
    });

    it("should process fresh live packets normally with full live updates and alerts", () => {
      const nowMs = new Date("2026-12-06T12:00:00Z").getTime();
      const prevLiveAt = "2026-12-06T11:59:00Z";
      const freshLiveAt = "2026-12-06T11:59:50Z";

      const result = classifyOfflineReplayPacket(freshLiveAt, prevLiveAt, nowMs);

      expect(result.isOutOfOrder).toBe(false);
      expect(result.isHistoricalReplay).toBe(false);
      expect(result.shouldPersistBreadcrumb).toBe(true);
      expect(result.shouldUpdateLivePosition).toBe(true);
      expect(result.shouldFireRealtimeAlerts).toBe(true);
    });

    it("should generate valid Traccar SMS provisioning commands for all multi-brand hardware profiles", () => {
      expect(GPS_HARDWARE_PROFILES.length).toBeGreaterThanOrEqual(10);

      const teltonika = generateTrackerSmsCommands("teltonika_4g_2g", {
        host: "gps.machinecare.co.tz",
        apn: "iot.1nce.net",
      });
      expect(teltonika[0].command).toContain("setparam 2001:iot.1nce.net;2004:gps.machinecare.co.tz;2005:5027");

      const jimi = generateTrackerSmsCommands("jimi_gt06", {
        host: "gps.machinecare.co.tz",
        apn: "internet",
      });
      expect(jimi.some((s) => s.command.includes("SERVER,1,gps.machinecare.co.tz,5023,0#"))).toBe(true);

      const sinotrack = generateTrackerSmsCommands("sinotrack_h02", {
        host: "gps.machinecare.co.tz",
        apn: "tigoweb",
        smsPassword: "0000",
      });
      expect(sinotrack.some((s) => s.command === "8040000 gps.machinecare.co.tz 5013")).toBe(true);

      const ruptela = generateTrackerSmsCommands("ruptela", {
        host: "gps.machinecare.co.tz",
        apn: "internet",
      });
      expect(ruptela[0].command).toContain("5046");
    });
  });

  describe("Odometer Daily Distance Aggregation & Maintenance Thresholds", () => {
    it("should aggregate daily distance per vehicle while filtering stationary jitter and multipath spikes", () => {
      const refNow = new Date("2026-12-06T18:00:00Z");
      const positions = [
        // Vehicle A yesterday (Dec 05): ~10 km west along equator (~0.09 deg lon)
        { vehicle_id: "veh-a", latitude: -6.8235, longitude: 39.2695, recorded_at: "2026-12-05T08:00:00Z" },
        { vehicle_id: "veh-a", latitude: -6.8235, longitude: 39.1795, recorded_at: "2026-12-05T08:15:00Z" },
        // Vehicle A today (Dec 06): parked GPS jitter (<5m) -> ignored, then ~5 km west
        { vehicle_id: "veh-a", latitude: -6.82351, longitude: 39.17951, recorded_at: "2026-12-06T07:00:00Z" },
        { vehicle_id: "veh-a", latitude: -6.8235, longitude: 39.1345, recorded_at: "2026-12-06T07:10:00Z" },
        // Vehicle A impossible multipath jump to Nairobi (~670 km) -> discarded
        { vehicle_id: "veh-a", latitude: -1.2921, longitude: 36.8219, recorded_at: "2026-12-06T07:11:00Z" },
      ];

      const agg = aggregateDailyDistanceFromPositions(positions, 7, refNow);

      expect(agg.dailyTotals.length).toBe(7);
      // Today leg (~5 km), Yesterday leg (~10 km), Total (~15 km)
      expect(agg.perVehicleTodayKm.get("veh-a")).toBeGreaterThan(4.5);
      expect(agg.perVehicleTodayKm.get("veh-a")).toBeLessThan(5.5);
      expect(agg.perVehiclePeriodKm.get("veh-a")).toBeGreaterThan(14);
      expect(agg.perVehiclePeriodKm.get("veh-a")).toBeLessThan(16);
      expect(agg.totalPeriodKm).toBeCloseTo(agg.perVehiclePeriodKm.get("veh-a") || 0, 1);
    });

    it("should correctly evaluate ok, due_soon, and overdue maintenance status from vehicle odometer", () => {
      const sched = {
        id: "sched-1",
        machine_id: "veh-a",
        name: "Service A: Oil & Filter",
        service_type: "small",
        interval_hours: 4500,
        last_service_hours: 90000,
        next_due_hours: 94500,
      };

      const okStatus = computeOdoPmStatus(sched, 91500);
      expect(okStatus.status).toBe("ok");
      expect(okStatus.remainingKm).toBe(3000);

      const dueSoonStatus = computeOdoPmStatus(sched, 94100);
      expect(dueSoonStatus.status).toBe("due_soon");
      expect(dueSoonStatus.remainingKm).toBe(400);

      const overdueStatus = computeOdoPmStatus(sched, 94850);
      expect(overdueStatus.status).toBe("overdue");
      expect(overdueStatus.remainingKm).toBe(-350);
      expect(overdueStatus.progressPct).toBe(100);
    });
  });

  describe("Real-Hardware Teltonika & Multi-Brand Production Guards", () => {
    it("should map every supported hardware brand to exact Traccar 6.x protocol identifiers", () => {
      expect(resolveTraccarProtocol("Teltonika")).toBe("teltonika");
      expect(resolveTraccarProtocol("Concox")).toBe("gt06");
      expect(resolveTraccarProtocol("Jimi IoT")).toBe("gt06");
      expect(resolveTraccarProtocol("SinoTrack")).toBe("h02");
      expect(resolveTraccarProtocol("Ruptela")).toBe("ruptela");
      expect(resolveTraccarProtocol("Queclink")).toBe("gl200");
      expect(resolveTraccarProtocol("Meitrack")).toBe("meitrack");
      expect(resolveTraccarProtocol("Suntech")).toBe("suntech");
      expect(resolveTraccarProtocol("Coban")).toBe("gps103");
      expect(resolveTraccarProtocol("Wialon IPS")).toBe("wialon");
      expect(resolveTraccarProtocol("Iridium SBD")).toBe("t622iridium");
      expect(resolveTraccarProtocol("OsmAnd")).toBe("osmand");
    });

    it("should advertise corrected Traccar 6.x ports for Teltonika, Coban, Queclink, Wialon, and Iridium", () => {
      const byId = Object.fromEntries(GPS_HARDWARE_PROFILES.map((p) => [p.id, p]));
      expect(byId.teltonika_4g_2g?.port).toBe(5027);
      expect(byId.coban?.port).toBe(5001);
      expect(byId.queclink?.port).toBe(5004);
      expect(byId.wialon_ips?.port).toBe(5039);
      expect(byId.iridium_direct?.port).toBe(6248);
    });

    it("should classify cellular (2h) vs satellite (12h) offline thresholds and 15m stale signals", () => {
      const now = new Date("2026-12-09T12:00:00Z").getTime();
      const fix = { latitude: -6.8235, longitude: 39.2695 };
      // Fresh moving
      const moving = resolveVehicleMotionStatus({
        ...fix,
        speedKmh: 62,
        ignition: true,
        recordedAt: new Date(now - 2 * 60000).toISOString(),
        nowMs: now,
      });
      expect(moving.motionStatus).toBe("moving");
      expect(moving.signalStale).toBe(false);

      // 30 min old cellular -> still parked/stopped (NOT offline yet), but marked stale
      const staleParked = resolveVehicleMotionStatus({
        ...fix,
        speedKmh: 0,
        ignition: false,
        recordedAt: new Date(now - 30 * 60000).toISOString(),
        nowMs: now,
      });
      expect(staleParked.motionStatus).toBe("stopped");
      expect(staleParked.signalStale).toBe(true);

      // 3 hours old cellular -> offline
      const offlineCell = resolveVehicleMotionStatus({
        ...fix,
        speedKmh: 50,
        ignition: true,
        recordedAt: new Date(now - 3 * 3600000).toISOString(),
        connectionMode: "cellular",
        nowMs: now,
      });
      expect(offlineCell.motionStatus).toBe("offline");

      // 5 hours old satellite -> still NOT offline (<12h)
      const activeSat = resolveVehicleMotionStatus({
        ...fix,
        speedKmh: 0,
        ignition: false,
        recordedAt: new Date(now - 5 * 3600000).toISOString(),
        connectionMode: "satellite",
        nowMs: now,
      });
      expect(activeSat.motionStatus).toBe("stopped");

      // 13 hours old satellite -> offline
      const offlineSat = resolveVehicleMotionStatus({
        ...fix,
        speedKmh: 0,
        ignition: false,
        recordedAt: new Date(now - 13 * 3600000).toISOString(),
        connectionMode: "satellite",
        nowMs: now,
      });
      expect(offlineSat.motionStatus).toBe("offline");
    });

    it("should sanitize HTML entities to block XSS in Leaflet map popups and print templates", () => {
      expect(escapeHtml(`<img src=x onerror="alert('xss')">`)).toBe(
        "&lt;img src=x onerror=&quot;alert(&#39;xss&#39;)&quot;&gt;"
      );
      expect(escapeHtml("T 428 DXY & Trailer")).toBe("T 428 DXY &amp; Trailer");
    });

    it("should convert UTC timestamps to East Africa Time (EAT UTC+3) calendar days", () => {
      // 21:30 UTC on Dec 09 is 00:30 EAT on Dec 10!
      expect(toEatDateString("2026-12-09T21:30:00Z")).toBe("2026-12-10");
      // 20:59 UTC on Dec 09 is 23:59 EAT on Dec 09
      expect(toEatDateString("2026-12-09T20:59:00Z")).toBe("2026-12-09");
    });

    it("should evaluate dual-voltage device health cleanly without confusing 24V external and 3.7V internal cells", () => {
      const baseDev = {
        organisation_id: "org-1",
        manufacturer: "Teltonika",
        model: "FMC920 4G",
        protocol: "teltonika",
        created_at: "2026-12-09T00:00:00Z",
      };
      const devices: GpsDevice[] = [
        {
          ...baseDev,
          id: "d1",
          imei: "352093082451982",
          name: "Healthy 24V Truck",
          status: "active",
          last_communication_at: new Date().toISOString(),
          active_assignment: { id: "a1", vehicle_id: "v1", installed_at: "2026-12-09T00:00:00Z" },
          telematics_health: {
            external_power: true,
            external_voltage_v: 24.4,
            internal_battery_v: 4.05,
            internal_battery_pct: 95,
            hours_since_ping: 0.1,
          },
        },
        {
          ...baseDev,
          id: "d2",
          imei: "352093082451990",
          name: "Tampered Low Cell",
          status: "active",
          last_communication_at: new Date().toISOString(),
          active_assignment: { id: "a2", vehicle_id: "v2", installed_at: "2026-12-09T00:00:00Z" },
          telematics_health: {
            external_power: false,
            external_voltage_v: 0.2,
            internal_battery_v: 3.5,
            internal_battery_pct: 12,
            hours_since_ping: 0.2,
          },
        },
      ];

      const summary = computeDeviceHealthSummary(devices);
      expect(summary.total).toBe(2);
      expect(summary.active).toBe(2);
      expect(summary.healthy).toBe(1);
      expect(summary.powerCutTamper).toBe(1);
      expect(summary.lowBackupBattery).toBe(1);
      expect(summary.offlineOver24h).toBe(0);
    });
  });
});
