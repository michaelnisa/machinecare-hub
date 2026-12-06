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
  rawAttributes: Record<string, any>;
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
  const ignition = Boolean(attrs.ignition ?? speedKmh > 3);

  let motionStatus: "moving" | "idling" | "stopped" = "stopped";
  if (speedKmh > 3) {
    motionStatus = "moving";
  } else if (ignition) {
    motionStatus = "idling";
  }

  let odometerKm: number | undefined;
  if (attrs.totalDistance != null) {
    odometerKm = Math.round((Number(attrs.totalDistance) / 1000) * 10) / 10;
  } else if (attrs.odometer != null) {
    odometerKm = Math.round((Number(attrs.odometer) / 1000) * 10) / 10;
  }

  const batteryVoltage = attrs.power ?? attrs.battery;
  const fuelLevelLitres =
    attrs.fuel != null
      ? Number(attrs.fuel)
      : attrs.ioFuel != null
      ? Number(attrs.ioFuel)
      : attrs.fuelLevel != null
      ? Number(attrs.fuelLevel)
      : undefined;
  const temperatureC =
    attrs.temp1 != null
      ? Number(attrs.temp1)
      : attrs.temperature != null
      ? Number(attrs.temperature)
      : undefined;
  const driverRfid = attrs.driverUniqueId ? String(attrs.driverUniqueId) : undefined;

  // GPS Multipath Jump Rejection
  if (previousPos) {
    const timeDeltaSeconds = Math.max(
      (new Date(pos.deviceTime || pos.fixTime).getTime() - new Date(previousPos.recordedAt).getTime()) / 1000,
      1
    );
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
    batteryVoltage: batteryVoltage != null ? Number(batteryVoltage) : undefined,
    externalPower: attrs.charge !== false && attrs.alarm !== "powerCut",
    motionStatus,
    satelliteCount: Number(attrs.sat || 0),
    accuracyM: pos.accuracy != null ? Number(pos.accuracy) : undefined,
    odometerKm,
    fuelLevelLitres: fuelLevelLitres != null && Number.isFinite(fuelLevelLitres) ? fuelLevelLitres : undefined,
    temperatureC: temperatureC != null && Number.isFinite(temperatureC) ? temperatureC : undefined,
    driverRfid,
    connectionMode,
    satelliteProvider,
    address: pos.address,
    recordedAt: pos.deviceTime || pos.fixTime || new Date().toISOString(),
    receivedAt: new Date().toISOString(),
    rawAttributes: attrs,
  };
}
