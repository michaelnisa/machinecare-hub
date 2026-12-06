import { TraccarPosition } from "../traccar/client";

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
  batteryVoltage?: number;
  externalPower: boolean;
  motionStatus: "moving" | "idling" | "stopped" | "offline";
  satelliteCount: number;
  accuracyM?: number;
  odometerKm?: number;
  fuelLevelLitres?: number;
  temperatureC?: number;
  driverRfid?: string;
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
 * Supports Teltonika, GT06/Concox/Jimi, Queclink, Suntech, Coban, H02/SinoTrack, Meitrack, Ruptela, Wialon IPS.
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
 * Normalizes millivolt readings (e.g. Teltonika raw io66=24850 mV -> 24.85 V) into Volts.
 */
function normalizeVoltage(raw?: number): number | undefined {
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

  // Teltonika FMC650 + TSM232 Iridium sends IO flags or satellite mode flag; Traccar Iridium protocol = 'iridium'
  const isSatellitePacket =
    proto === "iridium" ||
    proto === "spot" ||
    proto === "globalstar" ||
    explicit === "satellite" ||
    attrs?.tsm232 === true ||
    attrs?.satelliteFallback === true ||
    /(iridium|tsm232|orbcomm|isatdata|ogx|globalstar|skylo|ntn|inmarsat)/.test(combined) ||
    deviceDefaultMode === "satellite";

  if (isSatellitePacket) {
    let provider = attrs?.satellite_provider || deviceDefaultProvider || undefined;
    if (!provider) {
      if (combined.includes("tsm232") || proto === "iridium" || combined.includes("iridium")) {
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
  // Multi-brand ignition normalization: Traccar standard `ignition`, Concox/GT06 `acc`, Teltonika `io239`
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

  let odometerKm: number | undefined;
  const rawOdoMeters = pickNumberAttr(attrs, ["totalDistance", "odometer", "io16"]);
  if (rawOdoMeters != null) {
    odometerKm = Math.round((rawOdoMeters / 1000) * 10) / 10;
  }

  const batteryVoltage = normalizeVoltage(
    pickNumberAttr(attrs, ["power", "io66", "battery", "io67", "extBatt"])
  );
  const fuelLevelLitres = pickNumberAttr(attrs, [
    "fuel",
    "fuelLevel",
    "ioFuel",
    "fuel1",
    "lls1",
    "bleFuel1",
    "io270",
    "io273",
    "canFuelLevel",
    "fls1",
  ]);
  const temperatureC = pickNumberAttr(attrs, [
    "temp1",
    "temperature",
    "bleTemp1",
    "io72",
    "io25",
    "temp",
    "tempSensor1",
  ]);
  const driverRfidRaw =
    attrs.driverUniqueId ?? attrs.ibutton ?? attrs.rfid ?? attrs.driverId ?? attrs.io78;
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

  // GPS Multipath Jump Rejection — ONLY compare forward-in-time points!
  // Out-of-order black-box buffered points have older timestamps than `previousPos` and must NOT be rejected.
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

    if (distKm > 20 && impliedSpeed > 220) {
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

  const alarmStr = String(attrs.alarm || "").toLowerCase();
  const externalPower =
    attrs.charge !== false &&
    attrs.extPower !== false &&
    alarmStr !== "powercut" &&
    alarmStr !== "removing" &&
    alarmStr !== "tampering";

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
    externalPower,
    motionStatus,
    satelliteCount: Number(attrs.sat ?? attrs.satellites ?? attrs.io69 ?? 0),
    accuracyM: pos.accuracy != null ? Number(pos.accuracy) : undefined,
    odometerKm,
    fuelLevelLitres: fuelLevelLitres != null && Number.isFinite(fuelLevelLitres) ? fuelLevelLitres : undefined,
    temperatureC: temperatureC != null && Number.isFinite(temperatureC) ? temperatureC : undefined,
    driverRfid,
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
