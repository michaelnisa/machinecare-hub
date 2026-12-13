/**
 * MachineCare Teltonika FMC/FMB Realistic Telemetry Simulator
 * Smoothly interpolates realistic 65–80 km/h movement (no teleport jumps)
 * along Tanzanian transit corridors with genuine Teltonika Codec 8 I/O fields.
 */

import { GpsSyncEngine } from "../ingestion/syncEngine";
import { TraccarPosition } from "../traccar/client";
import { calculateDistanceKm } from "../ingestion/normalizer";

interface SimulatedTruck {
  imei: string;
  name: string;
  route: [number, number][];
  segmentIndex: number;
  segmentProgress: number; // 0..1 interpolation between route[i] and route[i+1]
  speed: number;
  odometer: number;
  ignition: boolean;
  fuelLitres: number;
}

const DAR_TO_MOROGORO: [number, number][] = [
  [-6.8162, 39.2783],
  [-6.7924, 39.1982],
  [-6.7582, 38.9811],
  [-6.7021, 38.6412],
  [-6.7612, 38.1251],
  [-6.8211, 37.6621],
];

const MOROGORO_TO_DODOMA: [number, number][] = [
  [-6.8211, 37.6621],
  [-6.4521, 36.9812],
  [-6.2811, 36.5212],
  [-6.1821, 35.7482],
];

const MBEYA_TO_TUNDUMA: [number, number][] = [
  [-8.9094, 33.4608],
  [-9.1212, 33.1512],
  [-9.3012, 32.7681],
];

const DAR_TO_ARUSHA: [number, number][] = [
  [-6.7021, 38.6412],
  [-5.4121, 38.0121],
  [-4.7512, 37.8212],
  [-3.3869, 36.683],
];

const DAR_PORT_IDLE: [number, number][] = [
  [-6.8312, 39.2912],
  [-6.8313, 39.2914],
];

export const PILOT_TRUCKS: SimulatedTruck[] = [
  {
    imei: "352093081234562",
    name: "Heavy Hauler 01 (T 101 ABC)",
    route: DAR_TO_MOROGORO,
    segmentIndex: 0,
    segmentProgress: 0,
    speed: 72,
    odometer: 148200,
    ignition: true,
    fuelLitres: 380,
  },
  {
    imei: "352093081234570",
    name: "Trans-Africa Tanker 02 (T 202 DEF)",
    route: MOROGORO_TO_DODOMA,
    segmentIndex: 0,
    segmentProgress: 0.2,
    speed: 68,
    odometer: 285400,
    ignition: true,
    fuelLitres: 520,
  },
  {
    imei: "352093081234588",
    name: "Corridor Freight 03 (T 303 GHI)",
    route: MBEYA_TO_TUNDUMA,
    segmentIndex: 0,
    segmentProgress: 0.1,
    speed: 55,
    odometer: 412900,
    ignition: true,
    fuelLitres: 295,
  },
  {
    imei: "352093081234596",
    name: "Northern Express 04 (T 404 JKL)",
    route: DAR_TO_ARUSHA,
    segmentIndex: 1,
    segmentProgress: 0.3,
    speed: 76,
    odometer: 94100,
    ignition: true,
    fuelLitres: 410,
  },
  {
    imei: "352093081234604",
    name: "Port Shuttle 05 (T 505 MNO)",
    route: DAR_PORT_IDLE,
    segmentIndex: 0,
    segmentProgress: 0,
    speed: 0,
    odometer: 52300,
    ignition: true,
    fuelLitres: 185,
  },
];

function computeBearing(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const y = Math.sin(((lon2 - lon1) * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180);
  const x =
    Math.cos((lat1 * Math.PI) / 180) * Math.sin((lat2 * Math.PI) / 180) -
    Math.sin((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.cos(((lon2 - lon1) * Math.PI) / 180);
  return (Math.round((Math.atan2(y, x) * 180) / Math.PI) + 360) % 360;
}

export function startPilotSimulation(engine: GpsSyncEngine, intervalMs: number = 5000) {
  console.log(`[Simulator] Starting 5-vehicle realistic Teltonika simulation (Interval: ${intervalMs}ms)...`);

  setInterval(async () => {
    for (const truck of PILOT_TRUCKS) {
      const fromPt = truck.route[truck.segmentIndex];
      const nextIdx = (truck.segmentIndex + 1) % truck.route.length;
      const toPt = truck.route[nextIdx];

      // Move smoothly at actual truck.speed over intervalMs (never triggers 220 km/h jump filter!)
      const stepKm = (truck.speed * (intervalMs / 1000)) / 3600;
      const segKm = Math.max(0.05, calculateDistanceKm(fromPt[0], fromPt[1], toPt[0], toPt[1]));
      if (truck.speed > 0) {
        truck.segmentProgress += stepKm / segKm;
        truck.odometer += stepKm;
        truck.fuelLitres = Math.max(20, truck.fuelLitres - stepKm * 0.35);
        if (truck.segmentProgress >= 1) {
          truck.segmentProgress = 0;
          truck.segmentIndex = nextIdx;
        }
      }

      const curFrom = truck.route[truck.segmentIndex];
      const curTo = truck.route[(truck.segmentIndex + 1) % truck.route.length];
      const lat = curFrom[0] + (curTo[0] - curFrom[0]) * truck.segmentProgress;
      const lng = curFrom[1] + (curTo[1] - curFrom[1]) * truck.segmentProgress;
      const heading = truck.speed > 0 ? computeBearing(curFrom[0], curFrom[1], curTo[0], curTo[1]) : 0;

      const mockTraccarPos: TraccarPosition = {
        id: Math.floor(Math.random() * 1000000),
        deviceId: 1,
        protocol: "teltonika",
        deviceTime: new Date().toISOString(),
        fixTime: new Date().toISOString(),
        valid: true,
        latitude: Number(lat.toFixed(6)),
        longitude: Number(lng.toFixed(6)),
        altitude: 450,
        speed: truck.speed / 1.852,
        course: heading,
        accuracy: 3.8,
        attributes: {
          ignition: truck.ignition,
          io239: truck.ignition ? 1 : 0,
          io240: truck.speed > 0 ? 1 : 0,
          power: 24.45,
          io66: 24450,
          battery: 4.08,
          io67: 4080,
          batteryLevel: 94,
          sat: 14,
          io21: 4,
          io182: 9,
          io16: Math.round(truck.odometer * 1000),
          totalDistance: Math.round(truck.odometer * 1000),
          fuel: Math.round(truck.fuelLitres * 10) / 10,
          motion: truck.speed > 0,
          simulation: true,
        },
      };

      await engine.processPosition(mockTraccarPos, truck.imei);
    }
  }, intervalMs);
}

// Allow running directly via `npm run simulate`
if (require.main === module) {
  const engine = new GpsSyncEngine();
  engine
    .initialize()
    .then(() => startPilotSimulation(engine, 5000))
    .catch((err) => {
      console.error("[Simulator] Fatal error:", err);
      process.exit(1);
    });
}
