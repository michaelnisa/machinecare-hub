import { config } from "../config";

export interface TraccarDevice {
  id: number;
  name: string;
  uniqueId: string; // IMEI or Satellite Modem ID
  status: string;
  lastUpdate: string;
  positionId: number;
  attributes: Record<string, any>;
}

export interface TraccarPosition {
  id: number;
  deviceId: number;
  protocol: string;
  deviceTime: string;
  fixTime: string;
  valid: boolean;
  latitude: number;
  longitude: number;
  altitude: number;
  speed: number; // knots in Traccar (1 knot = 1.852 km/h)
  course: number;
  address?: string;
  accuracy: number;
  attributes: {
    ignition?: boolean;
    batteryLevel?: number;
    power?: number;
    battery?: number;
    sat?: number;
    distance?: number;
    totalDistance?: number;
    motion?: boolean;
    alarm?: string;
    fuel?: number;
    temp1?: number;
    driverUniqueId?: string;
    [key: string]: any;
  };
}

export interface TraccarCommandResponse {
  id?: number;
  deviceId: number;
  type: string;
  attributes?: Record<string, any>;
}

export class TraccarClient {
  private authHeader: string;

  constructor() {
    const creds = `${config.traccar.user}:${config.traccar.password}`;
    this.authHeader = `Basic ${Buffer.from(creds).toString("base64")}`;
  }

  private async request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
    const url = `${config.traccar.apiUrl}${endpoint}`;
    const headers = {
      Authorization: this.authHeader,
      Accept: "application/json",
      "Content-Type": "application/json",
      ...(options.headers || {}),
    };

    const res = await fetch(url, { ...options, headers });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`Traccar API Error [${res.status}]: ${body || res.statusText}`);
    }
    const text = await res.text();
    if (!text) return {} as T;
    return JSON.parse(text) as T;
  }

  async checkSession(): Promise<any> {
    return this.request("/session");
  }

  async getDevices(): Promise<TraccarDevice[]> {
    return this.request<TraccarDevice[]>("/devices");
  }

  async ensureDevice(
    imei: string,
    name: string,
    attributes?: Record<string, any>
  ): Promise<TraccarDevice> {
    const cleaned = imei.trim();
    const devices = await this.getDevices();
    const existing = devices.find((d) => String(d.uniqueId || "").trim() === cleaned);
    if (existing) return existing;

    return this.request<TraccarDevice>("/devices", {
      method: "POST",
      body: JSON.stringify({
        name,
        uniqueId: cleaned,
        attributes: attributes || {},
      }),
    });
  }

  /**
   * Transmits a real 2-way hardware command via Traccar (engineStop, engineResume, positionSingle, rebootDevice, custom)
   */
  async sendCommand(
    deviceId: number,
    type: "engineStop" | "engineResume" | "positionSingle" | "rebootDevice" | "custom",
    attributes: Record<string, any> = {}
  ): Promise<TraccarCommandResponse> {
    return this.request<TraccarCommandResponse>("/commands/send", {
      method: "POST",
      body: JSON.stringify({
        deviceId,
        type,
        attributes,
      }),
    });
  }

  async getSupportedCommandTypes(deviceId: number): Promise<{ type: string }[]> {
    return this.request<{ type: string }[]>(`/commands/types?deviceId=${deviceId}`);
  }

  async getPositions(deviceId: number, from: string, to: string): Promise<TraccarPosition[]> {
    const params = new URLSearchParams({ deviceId: String(deviceId), from, to });
    return this.request<TraccarPosition[]>(`/positions?${params.toString()}`);
  }
}
