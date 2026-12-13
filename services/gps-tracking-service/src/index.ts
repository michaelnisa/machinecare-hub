/**
 * MachineCare GPS & Satellite Telematics Integration Daemon
 * Bridges Self-Hosted Traccar 6.x (Teltonika Codec 8/8E + Multi-Brand Cellular & Satellite)
 * with Supabase PostgreSQL + Realtime.
 */

import { config } from "./config";
import { TraccarClient } from "./traccar/client";
import { TraccarWebSocketListener } from "./traccar/websocket";
import { GpsSyncEngine } from "./ingestion/syncEngine";
import { startPilotSimulation } from "./simulator/deviceSimulator";

async function main() {
  console.log("=========================================================");
  console.log(" MACHINECARE TRACKING — TRACCAR 6.x & TELTONIKA BRIDGE");
  console.log("=========================================================");
  console.log(`Service ID:      ${config.serviceId}`);
  console.log(`Environment:     Node.js ${process.version}`);
  console.log(`Traccar API URL: ${config.traccar.apiUrl}`);
  console.log(`Traccar WS URL:  ${config.traccar.wsUrl}`);
  console.log(`Supabase URL:    ${config.supabase.url ? config.supabase.url.slice(0, 32) + "..." : "NOT SET"}`);
  console.log(`Simulation Mode: ${config.telematics.simulationMode}`);
  console.log("=========================================================");

  const traccarClient = config.telematics.simulationMode ? undefined : new TraccarClient();
  const syncEngine = new GpsSyncEngine(traccarClient);
  await syncEngine.initialize();

  if (config.telematics.simulationMode) {
    console.log("[Main] Running in realistic Teltonika simulation mode for pilot validation.");
    startPilotSimulation(syncEngine, 5000);
    return;
  }

  try {
    console.log("[Main] Verifying Traccar 6.x session via POST /api/session...");
    const session = await traccarClient!.checkSession();
    console.log(`[Main] Authenticated as Traccar user: ${session.name || session.email}`);
  } catch (err: any) {
    console.warn(`[Main] Traccar REST API check warning: ${err.message}. Proceeding to socket listener...`);
  }

  const wsListener = new TraccarWebSocketListener(traccarClient!);
  syncEngine.setWsStatusProvider(() => ({
    connected: wsListener.isConnected(),
    lastError: wsListener.getLastError(),
  }));

  wsListener.onPositionBatch((positions) => {
    void syncEngine.processPositionsBatch(positions);
  });

  wsListener.onEvent((ev) => {
    console.log(`[Main] Traccar device event received: ${ev.type} on device #${ev.deviceId}`);
    void syncEngine.handleTraccarEvent(ev);
  });

  wsListener.start();

  // Refresh device-to-vehicle mappings & auto-provision any new Supabase trackers every 2 minutes
  const refreshTimer = setInterval(() => {
    void syncEngine.refreshDeviceMappings();
  }, 2 * 60 * 1000);

  const shutdown = async (signal: string) => {
    console.log(`[Main] Received ${signal}. Flushing telemetry and shutting down cleanly...`);
    clearInterval(refreshTimer);
    wsListener.stop();
    await syncEngine.stop();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err) => {
  console.error("[Main] Fatal service error:", err);
  process.exit(1);
});
