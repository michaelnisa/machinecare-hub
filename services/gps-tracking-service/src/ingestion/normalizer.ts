import { TraccarPosition } from "../traccar/client";
import { config } from "../config";

export interface NormalizedPosition {
  deviceId: string; // Supabase gps_devices.id
  vehicleId: string; // Supabase machines.id
  organisationId: string;
  latitude: number;
  longitude: number;
  speedKmh: number;
  heading: number;
  altitude: number;
  ignition: boolean;
  /** Backwards-compatible primary voltage (external if present, else internal) */
  batteryVoltage?: number;
  /** Main 12V / 24V vehicle supply (power / io66 / extBatt) */
  externalVoltageV?: number;
  /** Tracker internal 3.7V–4.2V Li-ion backup cell (battery / io67) */
  internalBatteryV?: number;
  /** Tracker internal backup battery percentage (0–100) */
  internalBatteryPct?: number;
  externalPower: boolean;
  motionStatus: "moving" | "idling" | "stopped" | "offline";
  satelliteCount: number;
  gsmSignal?: number;
  hdop?: number;
  accuracyM?: number;
  odometerKm?: number;
  fuelLevelLitres?: number;
  temperatureC?: number;
  driverRfid?: string;
  /** Hardware DOUT1 / relay feedback when reported by tracker (e.g. Teltonika io179 / out1) */
  hwRelayState?: "cut" | "normal";
  /** Synthesized or native hardware alarm list (lowercase normalized) */
  alarms: string[];
  connectionMode: "cellular" | "satellite" | "dual";
  satelliteProvider?: string;
  address?: string;
  recordedAt: string;
  receivedAt: string;
  isHistoricalReplay: boolean;
  isOutOfOrder: boolean;
  rawAttributes: Record<string, any>;
}

/** Threshold beyond which a buffered black-box packet is treated as historical (suppresses live SMS spam) */
export const HISTORICAL_REPLAY_THRESHOLD_MS = 15 * 60 * 1000;

/**
 * Multi-brand attribute helper: extracts first finite numeric value from candidate attribute keys.
 * Supports Teltonika Codec 8/8E, GT06/Concox/Jimi, Queclink (gl200), Suntech, Coban (gps103/tk103),
 * H02/SinoTrack, Meitrack, Ruptela, Wialon IPS.
 */
function pickNumberAttr(attrs: Record<string, any>, keys: string[]): number | undefined {
  for (const key of keys) {
    const val = attrs?.[key];
    if (val != null && val !== "" && Number.isFinite(Number(val))) {
      return Number(val);
    }
  }
  return undefined;
}

/**
 * Normalizes millivolt readings (e.g. Teltonika raw io66=24850 mV -> 24.85 V, io67=4050 mV -> 4.05 V) into Volts.
 */
export function normalizeVoltage(raw?: number): number | undefined {
  if (raw == null || !Number.isFinite(raw) || raw < 0) return undefined;
  const volts = raw > 100 ? raw / 1000 : raw;
  return Math.round(volts * 100) / 100;
}

/**
 * Calculates great-circle distance between two points in kilometers (Haversine Formula)
 */
export function calculateDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export function isValidCoordinate(lat: number, lon: number): boolean {
  if (lat == null || lon == null) return false;
  if (isNaN(lat) || isNaN(lon)) return false;
  if (lat === 0 && lon === 0) return false;
  if (lat < -90 || lat > 90) return false;
  if (lon < -180 || lon > 180) return false;
  return true;
}

function detectTraccarLinkMode(
  protocol: string | undefined,
  attrs: Record<string, any>,
  deviceDefaultMode?: "cellular" | "satellite" | "dual",
  deviceDefaultProvider?: string | null
): { connectionMode: "cellular" | "satellite" | "dual"; satelliteProvider?: string } {
  const proto = String(protocol || "").toLowerCase();
  const explicit = String(attrs?.connection_mode || attrs?.link_mode || "").toLowerCase();
  const combined = `${proto} ${attrs?.network || ""} ${attrs?.satellite_provider || ""} ${attrs?.modem || ""}`.toLowerCase();

  const isSatellitePacket =
    proto === "iridium" ||
    proto === "t622iridium" ||
    proto === "spot" ||
    proto === "orbcomm" ||
    proto === "globalstar" ||
    explicit === "satellite" ||
    attrs?.tsm232 === true ||
    attrs?.satelliteFallback === true ||
    /(iridium|tsm232|orbcomm|isatdata|ogx|globalstar|skylo|ntn|inmarsat)/.test(combined) ||
    deviceDefaultMode === "satellite";

  if (isSatellitePacket) {
    let provider = attrs?.satellite_provider || deviceDefaultProvider || undefined;
    if (!provider) {
      if (combined.includes("tsm232") || proto.includes("iridium") || combined.includes("iridium")) {
        provider = "Iridium SBD (Traccar/TSM232)";
      } else if (combined.includes("orbcomm") || combined.includes("ogx") || combined.includes("isatdata")) {
        provider = "ORBCOMM OGx";
      } else if (combined.includes("globalstar") || proto === "spot") {
        provider = "Globalstar IoT";
      } else if (combined.includes("skylo") || combined.includes("ntn")) {
        provider = "Skylo 3GPP NTN";
      } else {
        provider = "Satellite Link";
      }
    }
    return { connectionMode: "satellite", satelliteProvider: provider };
  }

  return {
    connectionMode: deviceDefaultMode === "dual" ? "dual" : "cellular",
    satelliteProvider: deviceDefaultProvider || undefined,
  };
}

/**
 * Extracts normalized hardware alarms from both Traccar standard `alarm` attribute
 * AND native Teltonika Codec 8/8E I/O elements (io1 SOS, io246 tow, io247 crash,
 * io249 jamming, io252 unplug/powerCut, io253 green driving).
 */
export function extractHardwareAlarms(attrs: Record<string, any>): string[] {
  const alarms = new Set<string>();

  if (attrs?.alarm) {
    for (const part of String(attrs.alarm).split(",")) {
      const clean = part.trim().toLowerCase();
      if (clean) alarms.add(clean);
    }
  }

  // Teltonika Codec 8 / 8E native I/O alarm elements
  if (Number(attrs?.io1) === 1 && attrs?.sos !== false && attrs?.alarm === undefined) {
    // Only synthesize SOS if DIN1 is wired as panic (or explicit sos flag)
    if (attrs?.din1IsSos === true) alarms.add("sos");
  }
  if (Number(attrs?.io246) === 1) alarms.add("tow");
  if (Number(attrs?.io247) >= 1) alarms.add("accident");
  if (Number(attrs?.io249) === 1) alarms.add("jamming");
  if (Number(attrs?.io252) === 1) alarms.add("powercut");
  if (Number(attrs?.io253) === 1) alarms.add("hardacceleration");
  if (Number(attrs?.io253) === 2) alarms.add("hardbraking");
  if (Number(attrs?.io253) === 3) alarms.add("hardcornering");

  return Array.from(alarms);
}

/**
 * Extracts explicit hardware relay output state (DOUT1) when reported by the tracker.
 * Teltonika FMB/FMC reports DOUT1 as `io179` or `out1` (1 = immobilized/cut, 0 = normal).
 */
export function extractHardwareRelayState(attrs: Record<string, any>): "cut" | "normal" | undefined {
  if (attrs?.blocked === true || attrs?.out1 === true || Number(attrs?.io179) === 1 || Number(attrs?.dout1) === 1) {
    return "cut";
  }
  if (attrs?.blocked === false || attrs?.out1 === false || Number(attrs?.io179) === 0 || Number(attrs?.dout1) === 0) {
    return "normal";
  }
  return undefined;
}

export function normalizeTraccarPosition(
  pos: TraccarPosition,
  vehicleId: string,
  deviceId: string,
  organisationId: string,
  previousPos?: { latitude: number; longitude: number; recordedAt: string },
  deviceMeta?: { connectivityMode?: "cellular" | "satellite" | "dual"; satelliteProvider?: string | null }
): NormalizedPosition | null {
  if (!isValidCoordinate(pos.latitude, pos.longitude)) {
    return null;
  }

  const attrs = pos.attributes || {};

  // Speed in Traccar is reported in knots (1 knot = 1.852 km/h)
  const speedKmh = Math.round(Number(pos.speed || 0) * 1.852 * 10) / 10;

  // Multi-brand ignition normalization: Traccar `ignition`, Concox `acc`, Teltonika `io239`
  const rawIgnition =
    attrs.ignition != null
      ? attrs.ignition
      : attrs.acc != null
      ? attrs.acc
      : attrs.io239 != null
      ? Number(attrs.io239) > 0
      : speedKmh > 3;
  const ignition = Boolean(rawIgnition);

  let motionStatus: "moving" | "idling" | "stopped" = "stopped";
  if (speedKmh > 3) {
    motionStatus = "moving";
  } else if (ignition) {
    motionStatus = "idling";
  }

  // Odometer: Traccar `totalDistance` & Teltonika `io16` are in meters -> convert to km
  let odometerKm: number | undefined;
  const rawOdoMeters = pickNumberAttr(attrs, ["totalDistance", "io16", "odometer"]);
  if (rawOdoMeters != null && rawOdoMeters >= 0) {
    // Most Traccar decoders emit meters; guard against tiny non-zero values
    odometerKm = Math.round((rawOdoMeters / 1000) * 10) / 10;
  }

  // CRITICAL FIX: Strictly separate External 12V/24V Vehicle Supply from Internal 3.7V Backup Cell!
  const externalVoltageV = normalizeVoltage(pickNumberAttr(attrs, ["power", "io66", "extBatt", "adc1"]));
  const internalBatteryV = normalizeVoltage(pickNumberAttr(attrs, ["battery", "io67", "intBatt"]));
  const rawBatteryPct = pickNumberAttr(attrs, ["batteryLevel", "io113"]);
  const internalBatteryPct =
    rawBatteryPct != null && rawBatteryPct >= 0 && rawBatteryPct <= 100
      ? Math.round(rawBatteryPct)
      : internalBatteryV != null && internalBatteryV > 0 && internalBatteryV <= 5
      ? Math.max(0, Math.min(100, Math.round(((internalBatteryV - 3.3) / (4.2 - 3.3)) * 100)))
      : undefined;

  // Backwards-compatible primary voltage: prefer external > 0, else internal backup
  const batteryVoltage =
    externalVoltageV != null && externalVoltageV > 0 ? externalVoltageV : internalBatteryV ?? externalVoltageV;

  // GSM signal (Teltonika io21 is 0..5, Traccar `rssi` is 0..5 or 0..31) & HDOP (Teltonika io182 is scaled x10)
  const gsmSignalRaw = pickNumberAttr(attrs, ["rssi", "io21", "gsmSignal"]);
  const gsmSignal = gsmSignalRaw != null ? Math.round(gsmSignalRaw) : undefined;
  const rawHdop = pickNumberAttr(attrs, ["hdop", "io182"]);
  const hdop =
    rawHdop != null
      ? Math.round((rawHdop > 20 ? rawHdop / 10 : rawHdop) * 100) / 100
      : undefined;

  // Fuel sensor (Teltonika LLS io201/io203, CAN io89, BLE io270/io273, generic fuel)
  const fuelLevelLitres = pickNumberAttr(attrs, [
    "fuel",
    "fuelLevel",
    "ioFuel",
    "fuel1",
    "lls1",
    "io201",
    "io203",
    "bleFuel1",
    "io270",
    "io273",
    "canFuelLevel",
    "fls1",
  ]);

  // Temperature sensor (Teltonika Dallas 1-Wire io72/io73/io74, BLE io25, generic temp1)
  const rawTemp = pickNumberAttr(attrs, [
    "temp1",
    "temperature",
    "bleTemp1",
    "io72",
    "io73",
    "io74",
    "io25",
    "temp",
    "tempSensor1",
  ]);
  // Teltonika raw io72 is sometimes reported in 0.1 C (e.g. 245 -> 24.5 C) when > 150
  const temperatureC =
    rawTemp != null
      ? Math.round((Math.abs(rawTemp) > 150 ? rawTemp / 10 : rawTemp) * 10) / 10
      : undefined;

  // Driver RFID / iButton (Teltonika io78 iButton, io207 RFID, Traccar driverUniqueId)
  const driverRfidRaw =
    attrs.driverUniqueId ?? attrs.ibutton ?? attrs.rfid ?? attrs.driverId ?? attrs.io78 ?? attrs.io207;
  const driverRfid = driverRfidRaw ? String(driverRfidRaw).trim() : undefined;

  const recordedAt = pos.deviceTime || pos.fixTime || new Date().toISOString();
  const recordedMs = new Date(recordedAt).getTime();
  const nowMs = Date.now();
  const prevRecordedMs = previousPos?.recordedAt ? new Date(previousPos.recordedAt).getTime() : null;

  // Offline black-box replay detection (2G/4G dead-zone store-and-forward)
  const isOutOfOrder = Boolean(
    prevRecordedMs != null && Number.isFinite(recordedMs) && recordedMs < prevRecordedMs
  );
  const isHistoricalReplay =
    isOutOfOrder || (Number.isFinite(recordedMs) && nowMs - recordedMs > HISTORICAL_REPLAY_THRESHOLD_MS);

  // GPS Multipath Jump Rejection — uses configured threshold & ONLY compares forward-in-time points!
  if (previousPos && !isOutOfOrder && prevRecordedMs != null && Number.isFinite(recordedMs)) {
    const rawDeltaSeconds = (recordedMs - prevRecordedMs) / 1000;
    const timeDeltaSeconds = Math.max(rawDeltaSeconds, 1);
    const distKm = calculateDistanceKm(
      previousPos.latitude,
      previousPos.longitude,
      pos.latitude,
      pos.longitude
    );
    const impliedSpeed = (distKm / timeDeltaSeconds) * 3600;
    const jumpCapKm = Math.max(20, config.telematics.gpsJumpThresholdKm || 150);

    if ((distKm > 20 && impliedSpeed > 220) || distKm > jumpCapKm) {
      console.warn(
        `[Normalizer] Rejected GPS multipath jump: ${distKm.toFixed(1)}km in ${timeDeltaSeconds}s (${impliedSpeed.toFixed(0)} km/h)`
      );
      return null;
    }
  }

  const { connectionMode, satelliteProvider } = detectTraccarLinkMode(
    pos.protocol,
    attrs,
    deviceMeta?.connectivityMode,
    deviceMeta?.satelliteProvider
  );

  const alarms = extractHardwareAlarms(attrs);
  const hwRelayState = extractHardwareRelayState(attrs);

  const externalPower =
    attrs.charge !== false &&
    attrs.extPower !== false &&
    !(externalVoltageV != null && externalVoltageV < 5) &&
    !alarms.includes("powercut") &&
    !alarms.includes("removing") &&
    !alarms.includes("tampering") &&
    !alarms.includes("tamper");

  return {
    deviceId,
    vehicleId,
    organisationId,
    latitude: pos.latitude,
    longitude: pos.longitude,
    speedKmh,
    heading: Number(pos.course || 0),
    altitude: Number(pos.altitude || 0),
    ignition,
    batteryVoltage,
    externalVoltageV,
    internalBatteryV,
    internalBatteryPct,
    externalPower,
    motionStatus,
    satelliteCount: Number(attrs.sat ?? attrs.satellites ?? 0),
    gsmSignal,
    hdop,
    accuracyM: pos.accuracy != null ? Number(pos.accuracy) : undefined,
    odometerKm,
    fuelLevelLitres: fuelLevelLitres != null && Number.isFinite(fuelLevelLitres) ? fuelLevelLitres : undefined,
    temperatureC: temperatureC != null && Number.isFinite(temperatureC) ? temperatureC : undefined,
    driverRfid,
    hwRelayState,
    alarms,
    connectionMode,
    satelliteProvider,
    address: pos.address,
    recordedAt,
    receivedAt: new Date().toISOString(),
    isHistoricalReplay,
    isOutOfOrder,
    rawAttributes: isHistoricalReplay ? { ...attrs, _blackbox_replay: true } : attrs,
  };
}
