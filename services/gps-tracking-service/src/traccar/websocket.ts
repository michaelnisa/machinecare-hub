import WebSocket from "ws";
import { config } from "../config";
import { TraccarClient, TraccarPosition, TraccarDevice } from "./client";

export type PositionCallback = (position: TraccarPosition) => void;
export type PositionBatchCallback = (positions: TraccarPosition[]) => void;
export type DeviceCallback = (device: TraccarDevice) => void;
export type EventCallback = (event: any) => void;

export class TraccarWebSocketListener {
  private ws: WebSocket | null = null;
  private traccarClient: TraccarClient;
  private isRunning: boolean = false;
  private connected: boolean = false;
  private isAlive: boolean = false;
  private lastError: string | null = null;
  private onPositionListeners: PositionCallback[] = [];
  private onPositionBatchListeners: PositionBatchCallback[] = [];
  private onDeviceListeners: DeviceCallback[] = [];
  private onEventListeners: EventCallback[] = [];
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private reconnectAttempts: number = 0;
  private readonly baseDelayMs: number = 1500;
  private readonly maxDelayMs: number = 60000;

  constructor(traccarClient: TraccarClient) {
    this.traccarClient = traccarClient;
  }

  public isConnected(): boolean {
    return this.connected && this.ws?.readyState === WebSocket.OPEN;
  }

  public getLastError(): string | null {
    return this.lastError;
  }

  public onPosition(callback: PositionCallback) {
    this.onPositionListeners.push(callback);
  }

  public onPositionBatch(callback: PositionBatchCallback) {
    this.onPositionBatchListeners.push(callback);
  }

  public onDevice(callback: DeviceCallback) {
    this.onDeviceListeners.push(callback);
  }

  public onEvent(callback: EventCallback) {
    this.onEventListeners.push(callback);
  }

  public start() {
    this.isRunning = true;
    this.reconnectAttempts = 0;
    void this.connect();
  }

  public stop() {
    this.isRunning = false;
    this.connected = false;
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.terminate();
      this.ws = null;
    }
  }

  private scheduleReconnect(reason?: string) {
    if (!this.isRunning) return;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);

    const jitter = Math.floor(Math.random() * 500);
    const delay = Math.min(
      Math.floor(this.baseDelayMs * Math.pow(1.8, this.reconnectAttempts)) + jitter,
      this.maxDelayMs
    );
    this.reconnectAttempts++;

    console.warn(
      `[TraccarWS] Reconnecting in ${delay}ms (attempt #${this.reconnectAttempts})${reason ? ` — ${reason}` : ""}...`
    );
    this.reconnectTimer = setTimeout(() => void this.connect(), delay);
  }

  private async connect() {
    if (!this.isRunning) return;

    try {
      // Traccar 6.x rejects Basic Auth on /api/socket; must authenticate via JSESSIONID cookie!
      const forceRefresh = this.reconnectAttempts > 0;
      const sessionCookie = await this.traccarClient.getSessionCookie(forceRefresh);

      console.log(
        `[TraccarWS] Connecting to ${config.traccar.wsUrl} using JSESSIONID cookie (attempt #${this.reconnectAttempts + 1})...`
      );

      this.ws = new WebSocket(config.traccar.wsUrl, {
        headers: {
          Cookie: sessionCookie,
        },
        handshakeTimeout: 15000,
      });

      this.ws.on("open", () => {
        console.log("[TraccarWS] Connection established successfully.");
        this.connected = true;
        this.isAlive = true;
        this.lastError = null;
        this.reconnectAttempts = 0;
        this.setupHeartbeat();
      });

      this.ws.on("pong", () => {
        this.isAlive = true;
      });

      this.ws.on("message", (data: WebSocket.RawData) => {
        this.isAlive = true;
        try {
          const payload = JSON.parse(data.toString());
          this.handleMessage(payload);
        } catch (err) {
          console.error("[TraccarWS] Error parsing incoming message:", err);
        }
      });

      this.ws.on("error", (err) => {
        this.lastError = err.message;
        console.error("[TraccarWS] Socket error:", err.message);
      });

      this.ws.on("close", (code, reason) => {
        this.connected = false;
        if (this.heartbeatTimer) {
          clearInterval(this.heartbeatTimer);
          this.heartbeatTimer = null;
        }
        const reasonStr = reason?.toString() || `code ${code}`;
        this.lastError = `Closed (${reasonStr})`;
        this.scheduleReconnect(reasonStr);
      });
    } catch (err: any) {
      this.connected = false;
      this.lastError = err?.message || "Session authentication failed";
      console.error("[TraccarWS] Session authentication failed:", this.lastError);
      this.scheduleReconnect(this.lastError || undefined);
    }
  }

  private setupHeartbeat() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = setInterval(() => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;

      // Zombie half-open TCP watchdog: if no pong or message since last tick, terminate!
      if (!this.isAlive) {
        console.warn("[TraccarWS] Pong timeout detected — terminating zombie socket to trigger reconnect.");
        this.connected = false;
        this.lastError = "WebSocket pong timeout";
        this.ws.terminate();
        return;
      }

      this.isAlive = false;
      this.ws.ping();
    }, config.traccar.heartbeatIntervalMs);
  }

  private handleMessage(payload: any) {
    if (payload.positions && Array.isArray(payload.positions) && payload.positions.length > 0) {
      this.onPositionBatchListeners.forEach((cb) => cb(payload.positions));
      for (const pos of payload.positions) {
        this.onPositionListeners.forEach((cb) => cb(pos));
      }
    }

    if (payload.devices && Array.isArray(payload.devices)) {
      for (const dev of payload.devices) {
        this.onDeviceListeners.forEach((cb) => cb(dev));
      }
    }

    if (payload.events && Array.isArray(payload.events)) {
      for (const ev of payload.events) {
        this.onEventListeners.forEach((cb) => cb(ev));
      }
    }
  }
}
