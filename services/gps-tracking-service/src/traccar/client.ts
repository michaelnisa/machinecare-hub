import { config } from "../config";

export interface TraccarDevice {
  id: number;
  name: string;
  uniqueId: string; // IMEI or Satellite Modem ID
  status: string;
  disabled?: boolean;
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
    rssi?: number;
    hdop?: number;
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

export interface TraccarCommandResult {
  data: {
    id?: number;
    deviceId: number;
    type: string;
    attributes?: Record<string, any>;
  };
  httpStatus: number;
  queuedOffline: boolean;
}

export class TraccarClient {
  private authHeader: string;
  private sessionCookie: string | null = null;
  private sessionEstablishedAt = 0;
  private readonly sessionTtlMs = 20 * 60 * 1000; // Refresh cookie every 20m

  constructor() {
    const creds = `${config.traccar.user}:${config.traccar.password}`;
    this.authHeader = `Basic ${Buffer.from(creds).toString("base64")}`;
  }

  /**
   * Acquires a Traccar 6.x JSESSIONID cookie via POST /api/session (or GET /api/session?token=).
   * Required for Traccar 6.x WebSocket `/api/socket` upgrades (Basic Auth is rejected on WS).
   */
  public async getSessionCookie(forceRefresh = false): Promise<string> {
    if (
      !forceRefresh &&
      this.sessionCookie &&
      Date.now() - this.sessionEstablishedAt < this.sessionTtlMs
    ) {
      return this.sessionCookie;
    }

    let res: Response;
    if (config.traccar.apiToken) {
      const url = `${config.traccar.apiUrl}/session?token=${encodeURIComponent(config.traccar.apiToken)}`;
      res = await fetch(url, { method: "GET", headers: { Accept: "application/json" } });
    } else {
      const body = new URLSearchParams({
        email: config.traccar.user,
        password: config.traccar.password,
      });
      res = await fetch(`${config.traccar.apiUrl}/session`, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: body.toString(),
      });
    }

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`Traccar session login failed [${res.status}]: ${text || res.statusText}`);
    }

    // Node 20 fetch exposes getSetCookie() or combined set-cookie header
    const rawCookies: string[] =
      typeof (res.headers as any).getSetCookie === "function"
        ? (res.headers as any).getSetCookie()
        : res.headers.get("set-cookie")
        ? [res.headers.get("set-cookie") as string]
        : [];

    const jsession = rawCookies
      .map((c) => c.split(";")[0].trim())
      .find((c) => c.toUpperCase().startsWith("JSESSIONID="));

    if (!jsession) {
      throw new Error("Traccar session succeeded but did not return a JSESSIONID cookie.");
    }

    this.sessionCookie = jsession;
    this.sessionEstablishedAt = Date.now();
    return jsession;
  }

  private async requestWithMeta<T>(
    endpoint: string,
    options: RequestInit = {}
  ): Promise<{ data: T; status: number }> {
    const url = `${config.traccar.apiUrl}${endpoint}`;
    const headers: Record<string, string> = {
      Accept: "application/json",
      "Content-Type": "application/json",
      ...(options.headers as Record<string, string> | undefined),
    };

    if (config.traccar.apiToken) {
      headers.Authorization = `Bearer ${config.traccar.apiToken}`;
    } else {
      headers.Authorization = this.authHeader;
    }

    const res = await fetch(url, { ...options, headers });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`Traccar API Error [${res.status}]: ${body || res.statusText}`);
    }
    const text = await res.text();
    const data = text ? (JSON.parse(text) as T) : ({} as T);
    return { data, status: res.status };
  }

  private async request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
    const { data } = await this.requestWithMeta<T>(endpoint, options);
    return data;
  }

  async getServerInfo(): Promise<any> {
    const res = await fetch(`${config.traccar.apiUrl}/server`, {
      headers: { Accept: "application/json" },
    });
    if (!res.ok) throw new Error(`Traccar /server failed [${res.status}]`);
    return res.json();
  }

  /**
   * Traccar 6.x compliant session verification (uses POST /api/session or ?token=).
   */
  async checkSession(): Promise<any> {
    if (config.traccar.apiToken) {
      const res = await fetch(
        `${config.traccar.apiUrl}/session?token=${encodeURIComponent(config.traccar.apiToken)}`,
        { headers: { Accept: "application/json" } }
      );
      if (!res.ok) throw new Error(`Traccar token session check failed [${res.status}]`);
      return res.json();
    }

    const body = new URLSearchParams({
      email: config.traccar.user,
      password: config.traccar.password,
    });
    const res = await fetch(`${config.traccar.apiUrl}/session`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: body.toString(),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`Traccar session auth failed [${res.status}]: ${text || res.statusText}`);
    }
    const rawCookies: string[] =
      typeof (res.headers as any).getSetCookie === "function"
        ? (res.headers as any).getSetCookie()
        : res.headers.get("set-cookie")
        ? [res.headers.get("set-cookie") as string]
        : [];
    const jsession = rawCookies
      .map((c) => c.split(";")[0].trim())
      .find((c) => c.toUpperCase().startsWith("JSESSIONID="));
    if (jsession) {
      this.sessionCookie = jsession;
      this.sessionEstablishedAt = Date.now();
    }
    return res.json();
  }

  async getDevices(): Promise<TraccarDevice[]> {
    return this.request<TraccarDevice[]>("/devices");
  }

  async ensureDevice(
    imei: string,
    name: string,
    attributes?: Record<string, any>,
    prefetchedByImei?: Map<string, TraccarDevice>
  ): Promise<TraccarDevice> {
    const cleaned = imei.trim();
    if (prefetchedByImei) {
      const hit = prefetchedByImei.get(cleaned);
      if (hit) return hit;
    } else {
      const devices = await this.getDevices();
      const existing = devices.find((d) => String(d.uniqueId || "").trim() === cleaned);
      if (existing) return existing;
    }

    const created = await this.request<TraccarDevice>("/devices", {
      method: "POST",
      body: JSON.stringify({
        name,
        uniqueId: cleaned,
        attributes: attributes || {},
      }),
    });
    if (prefetchedByImei) prefetchedByImei.set(cleaned, created);
    return created;
  }

  async setDeviceDisabled(deviceId: number, disabled: boolean): Promise<TraccarDevice> {
    const devices = await this.getDevices();
    const existing = devices.find((d) => d.id === deviceId);
    if (!existing) {
      throw new Error(`Traccar device #${deviceId} not found`);
    }
    return this.request<TraccarDevice>(`/devices/${deviceId}`, {
      method: "PUT",
      body: JSON.stringify({
        ...existing,
        disabled,
      }),
    });
  }

  /**
   * Transmits a real 2-way hardware command via Traccar.
   * Properly distinguishes HTTP 200 (transmitted immediately to live socket)
   * from HTTP 202 (tracker offline — queued in Traccar RAM until reconnect).
   */
  async sendCommand(
    deviceId: number,
    type: "engineStop" | "engineResume" | "positionSingle" | "rebootDevice" | "custom",
    attributes: Record<string, any> = {},
    protocol?: string
  ): Promise<TraccarCommandResult> {
    let resolvedType: string = type;
    let resolvedAttrs: Record<string, any> = { ...attributes };

    // Teltonika Codec 12 GPRS command optimization:
    // Traccar supports native engineStop/engineResume on Teltonika (`setdigout 1` / `setdigout 0`),
    // while rebootDevice maps cleanly to `cpureset` custom GPRS command on Teltonika FMB/FMC units.
    const isTeltonika = String(protocol || "").toLowerCase().includes("teltonika");
    if (isTeltonika && type === "rebootDevice") {
      resolvedType = "custom";
      resolvedAttrs = { data: "cpureset" };
    } else if (isTeltonika && type === "positionSingle" && !resolvedAttrs.data) {
      resolvedType = "custom";
      resolvedAttrs = { data: "getgps" };
    }

    const { data, status } = await this.requestWithMeta<any>("/commands/send", {
      method: "POST",
      body: JSON.stringify({
        deviceId,
        type: resolvedType,
        attributes: resolvedAttrs,
      }),
    });

    return {
      data,
      httpStatus: status,
      queuedOffline: status === 202,
    };
  }

  async getSupportedCommandTypes(deviceId: number): Promise<{ type: string }[]> {
    return this.request<{ type: string }[]>(`/commands/types?deviceId=${deviceId}`);
  }

  async getPositions(deviceId: number, from: string, to: string): Promise<TraccarPosition[]> {
    const params = new URLSearchParams({ deviceId: String(deviceId), from, to });
    return this.request<TraccarPosition[]>(`/positions?${params.toString()}`);
  }
}
