/**
 * MachineCare GPS & Satellite Telematics Integration Daemon
 * Bridges Self-Hosted Traccar (Cellular + Satellite Protocols) with Supabase.
 * Supports:
 * - Real-time WebSocket ingestion + automatic Traccar device ID provisioning
 * - 2-way Hardware Command Dispatch (engineStop with speed guard, engineResume, positionSingle)
 * - Geofence enter/exit + per-zone speed limits + fuel theft drop + satellite failover
 */

import { config } from "./config";
import { TraccarClient } from "./traccar/client";
import { TraccarWebSocketListener } from "./traccar/websocket";
import { GpsSyncEngine } from "./ingestion/syncEngine";
import { startPilotSimulation } from "./simulator/deviceSimulator";

async function main() {
  console.log("=========================================================");
  console.log(" MACHINECARE TRACKING — TRACCAR & SATELLITE BRIDGE");
  console.log("=========================================================");
  console.log(`Environment: Node.js ${process.version}`);
  console.log(`Traccar API URL: ${config.traccar.apiUrl}`);
  console.log(`Traccar WS URL:  ${config.traccar.wsUrl}`);
  console.log(`Supabase URL:    ${config.supabase.url ? config.supabase.url.slice(0, 28) + "..." : "NOT SET"}`);
  console.log(`Simulation Mode: ${config.telematics.simulationMode}`);
  console.log("=========================================================");

  const traccarClient = config.telematics.simulationMode ? undefined : new TraccarClient();
  const syncEngine = new GpsSyncEngine(traccarClient);
  await syncEngine.initialize();

  if (config.telematics.simulationMode) {
    console.log("[Main] Running in hardware simulation mode for pilot validation.");
    startPilotSimulation(syncEngine, 5000);
  } else {
    try {
      console.log("[Main] Verifying Traccar REST API session...");
      const session = await traccarClient!.checkSession();
      console.log(`[Main] Authenticated as Traccar user: ${session.name || session.email}`);
    } catch (err: any) {
      console.warn(`[Main] Traccar REST API check warning: ${err.message}. Proceeding to socket listener...`);
    }

    const wsListener = new TraccarWebSocketListener();

    wsListener.onPositionBatch((positions) => {
      void syncEngine.processPositionsBatch(positions);
    });

    wsListener.onEvent((ev) => {
      console.log(`[Main] Traccar device event received: ${ev.type} on device #${ev.deviceId}`);
    });

    wsListener.start();

    // Refresh device-to-vehicle mappings & auto-provision any new Supabase trackers every 2 minutes
    setInterval(() => {
      void syncEngine.refreshDeviceMappings();
    }, 2 * 60 * 1000);

    process.on("SIGINT", () => {
      console.log("[Main] Received SIGINT. Shutting down cleanly...");
      wsListener.stop();
      syncEngine.stop();
      process.exit(0);
    });

    process.on("SIGTERM", () => {
      console.log("[Main] Received SIGTERM. Shutting down cleanly...");
      wsListener.stop();
      syncEngine.stop();
      process.exit(0);
    });
  }
}

main().catch((err) => {
  console.error("[Main] Fatal service error:", err);
  process.exit(1);
});
