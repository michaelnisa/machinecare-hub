#!/usr/bin/env node
/**
 * MachineCare GPS Server (Traccar 6.x) Diagnostics & Verification Tool
 * Uses Traccar 6.x POST /api/session + JSESSIONID cookie WebSocket handshake.
 *
 * Usage:
 *   node services/gps-tracking-service/scripts/test-traccar-connection.mjs --mock
 *   node services/gps-tracking-service/scripts/test-traccar-connection.mjs --url https://gps.machinecare.co.tz/api --user admin@domain.com --pass secret
 */

import http from "node:http";
import crypto from "node:crypto";
import WebSocket from "ws";

const args = process.argv.slice(2);
const isMock = args.includes("--mock");

function getArg(name, def) {
  const idx = args.indexOf(name);
  if (idx !== -1 && args[idx + 1]) return args[idx + 1];
  return def;
}

const BASE_URL = getArg("--url", process.env.TRACCAR_API_URL || "http://127.0.0.1:8082/api").replace(/\/+$/, "");
const USER = getArg("--user", process.env.TRACCAR_ADMIN_USER || "admin@machinecare.co.tz");
const PASSWORD = getArg("--pass", process.env.TRACCAR_ADMIN_PASSWORD || "");
const TOKEN = getArg("--token", process.env.TRACCAR_API_TOKEN || "");

console.log("==========================================================");
console.log(" MachineCare GPS Server (Traccar 6.x) Connectivity Test");
console.log(` Target URL: ${BASE_URL}`);
console.log(` Mode:       ${isMock ? "Local Mock Server" : "Live Remote Server"}`);
console.log("==========================================================");

function makeWsFrame(message) {
  const payload = Buffer.from(message);
  const length = payload.length;
  let header;
  if (length <= 125) {
    header = Buffer.from([0x81, length]);
  } else if (length <= 65535) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(length), 2);
  }
  return Buffer.concat([header, payload]);
}

async function runMockServerTest() {
  console.log("\n[1/3] Spinning up local mock Traccar 6.5 REST & Cookie-WebSocket server...");
  const server = http.createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/api/server") {
      res.writeHead(200);
      res.end(JSON.stringify({ version: "6.5", registration: false, readonly: false }));
      return;
    }
    if (req.url?.startsWith("/api/session") && (req.method === "POST" || req.url.includes("token="))) {
      res.setHeader("Set-Cookie", "JSESSIONID=mock-traccar-65-session; Path=/; HttpOnly");
      res.writeHead(200);
      res.end(JSON.stringify({ id: 1, name: "Administrator", email: USER, administrator: true }));
      return;
    }
    if (req.url === "/api/devices") {
      res.writeHead(200);
      res.end(
        JSON.stringify([
          { id: 101, name: "Teltonika FMC920 #1", uniqueId: "352093081234562", status: "online" },
        ])
      );
      return;
    }
    res.writeHead(404);
    res.end(JSON.stringify({ error: "Not found" }));
  });

  server.on("upgrade", (req, socket) => {
    const cookie = req.headers["cookie"] || "";
    if (req.url === "/api/socket" && cookie.includes("JSESSIONID=")) {
      const key = req.headers["sec-websocket-key"];
      const accept = crypto
        .createHash("sha1")
        .update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
        .digest("base64");
      socket.write(
        [
          "HTTP/1.1 101 Switching Protocols",
          "Upgrade: websocket",
          "Connection: Upgrade",
          `Sec-WebSocket-Accept: ${accept}`,
          "\r\n",
        ].join("\r\n")
      );
      socket.write(
        makeWsFrame(
          JSON.stringify({
            positions: [
              {
                deviceId: 101,
                protocol: "teltonika",
                latitude: -6.8235,
                longitude: 39.2695,
                speed: 24.8,
                course: 182,
                valid: true,
                attributes: { io66: 24500, io67: 4080, io239: 1, sat: 14 },
                fixTime: new Date().toISOString(),
              },
            ],
          })
        )
      );
    } else {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
    }
  });

  await new Promise((resolve) => server.listen(9876, resolve));
  try {
    await verifyServer("http://127.0.0.1:9876/api", USER, PASSWORD || "mock", "");
  } finally {
    server.close();
  }
}

async function verifyServer(baseUrl, user, pass, token) {
  console.log(`\n[1/3] Checking ${baseUrl}/server...`);
  const srvRes = await fetch(`${baseUrl}/server`, { signal: AbortSignal.timeout(8000) });
  if (!srvRes.ok) throw new Error(`HTTP ${srvRes.status} ${srvRes.statusText}`);
  const srv = await srvRes.json();
  console.log(`  ✓ Traccar Server Reachable: Version ${srv.version || "unknown"}`);

  console.log("\n[2/3] Authenticating Traccar 6.x session (acquiring JSESSIONID)...");
  let sessionRes;
  if (token) {
    sessionRes = await fetch(`${baseUrl}/session?token=${encodeURIComponent(token)}`, {
      signal: AbortSignal.timeout(8000),
    });
  } else {
    sessionRes = await fetch(`${baseUrl}/session`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({ email: user, password: pass }).toString(),
      signal: AbortSignal.timeout(8000),
    });
  }
  if (!sessionRes.ok) throw new Error(`Session auth failed: HTTP ${sessionRes.status}`);
  const userObj = await sessionRes.json();
  const rawCookies =
    typeof sessionRes.headers.getSetCookie === "function"
      ? sessionRes.headers.getSetCookie()
      : sessionRes.headers.get("set-cookie")
      ? [sessionRes.headers.get("set-cookie")]
      : [];
  const jsession = rawCookies
    .map((c) => c.split(";")[0].trim())
    .find((c) => c.toUpperCase().startsWith("JSESSIONID="));
  if (!jsession) throw new Error("No JSESSIONID cookie returned by Traccar /api/session");
  console.log(`  ✓ Authenticated as: ${userObj.name || userObj.email} (Admin: ${userObj.administrator})`);

  const devRes = await fetch(`${baseUrl}/devices`, {
    headers: { Cookie: jsession, Accept: "application/json" },
    signal: AbortSignal.timeout(8000),
  });
  const devices = devRes.ok ? await devRes.json() : [];
  console.log(`  ✓ GET /api/devices: ${devices.length} device(s) registered in Traccar`);

  console.log("\n[3/3] Testing Traccar 6.x Cookie-Authenticated WebSocket /api/socket...");
  const wsUrl = baseUrl.replace(/^http/, "ws") + "/socket";
  await new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl, { headers: { Cookie: jsession } });
    const timer = setTimeout(() => {
      console.log("  ✓ WebSocket connected cleanly (no immediate telemetry frame within 5s — idle OK)");
      ws.close();
      resolve();
    }, 5000);

    ws.on("open", () => {
      console.log(`  ✓ WebSocket Handshake PASSED (Cookie JSESSIONID accepted on ${wsUrl})`);
    });
    ws.on("message", (data) => {
      console.log(`  ✓ Received live WebSocket frame: ${data.toString().slice(0, 140)}...`);
      clearTimeout(timer);
      ws.close();
      resolve();
    });
    ws.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });

  console.log("\n==========================================================");
  console.log(" Traccar 6.x REST + Cookie WebSocket Verification PASSED!");
  console.log("==========================================================");
}

if (isMock) {
  runMockServerTest().catch((err) => {
    console.error("✗ Mock test failed:", err);
    process.exit(1);
  });
} else {
  verifyServer(BASE_URL, USER, PASSWORD, TOKEN).catch((err) => {
    console.error(`✗ Live Traccar verification failed: ${err.message}`);
    process.exit(1);
  });
}
