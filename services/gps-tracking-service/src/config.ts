import dotenv from "dotenv";
dotenv.config();

export const config = {
  serviceId: process.env.BRIDGE_SERVICE_ID || "machinecare-vps-bridge-01",
  traccar: {
    apiUrl: (process.env.TRACCAR_API_URL || "https://gps.machinecare.co.tz/api").replace(/\/+$/, ""),
    wsUrl: process.env.TRACCAR_WS_URL || "wss://gps.machinecare.co.tz/api/socket",
    user: process.env.TRACCAR_ADMIN_USER || "admin",
    password: process.env.TRACCAR_ADMIN_PASSWORD || "",
    apiToken: process.env.TRACCAR_API_TOKEN || "",
    reconnectIntervalMs: 5000,
    heartbeatIntervalMs: 25000,
  },
  supabase: {
    url: (process.env.SUPABASE_URL || "").replace(/\/+$/, ""),
    serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY || "",
    ingestSecret: process.env.TELEMETRY_INGEST_SECRET || "",
  },
  telematics: {
    overspeedThresholdKmh: Number(process.env.OVERSPEED_THRESHOLD_KMH || 80), // Tanzania LATRA heavy truck default
    lowBatteryThresholdVolts: Number(process.env.LOW_BATTERY_VOLTS || 11.5),
    batchFlushIntervalMs: Number(process.env.BATCH_FLUSH_INTERVAL_MS || 3000),
    maxBatchSize: Number(process.env.MAX_BATCH_SIZE || 100),
    gpsJumpThresholdKm: Number(process.env.GPS_JUMP_THRESHOLD_KM || 150),
    simulationMode: process.env.SIMULATION_MODE === "true",
  },
};
