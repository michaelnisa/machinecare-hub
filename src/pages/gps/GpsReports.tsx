import { useEffect, useState, useCallback } from "react";
import { useAuth } from "@/contexts/AuthContext";
import {
  getGpsTelematicsKpis,
  getGpsTrips,
  getGpsAlerts,
  getGpsGeofenceVisits,
  getLiveGpsFleet,
  type TelematicsKpisReport,
  type GpsTripRecord,
  type GpsAlert,
  type GpsGeofenceVisit,
  type LiveTrackedVehicle,
} from "@/services/gpsService";
import { GpsNavHeader } from "./GpsNavHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  FileBarChart,
  Download,
  Printer,
  RefreshCw,
  Route,
  ShieldAlert,
  MapPin,
  Gauge,
} from "lucide-react";

function escapeCsvCell(val: unknown): string {
  const s = String(val ?? "");
  if (s.includes(",") || s.includes('"') || s.includes("\n")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function downloadCsv(filename: string, headers: string[], rows: unknown[][]) {
  const csv = [headers.map(escapeCsvCell).join(","), ...rows.map((r) => r.map(escapeCsvCell).join(","))].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function GpsReports() {
  const { organisation } = useAuth();
  const [days, setDays] = useState(30);
  const [vehicleId, setVehicleId] = useState("all");
  const [loading, setLoading] = useState(true);

  const [vehicles, setVehicles] = useState<LiveTrackedVehicle[]>([]);
  const [kpis, setKpis] = useState<TelematicsKpisReport | null>(null);
  const [trips, setTrips] = useState<GpsTripRecord[]>([]);
  const [alerts, setAlerts] = useState<GpsAlert[]>([]);
  const [visits, setVisits] = useState<GpsGeofenceVisit[]>([]);

  const loadAll = useCallback(async () => {
    if (!organisation?.id) return;
    setLoading(true);
    try {
      const startIso = new Date(Date.now() - days * 86400000).toISOString();
      const [vList, kpiRes, tripRes, alertRes, visitRes] = await Promise.all([
        getLiveGpsFleet(organisation.id),
        getGpsTelematicsKpis(organisation.id, days),
        getGpsTrips(organisation.id, { vehicleId, startIso, limit: 300 }),
        getGpsAlerts(organisation.id, 300, false, { vehicleId, startIso }),
        getGpsGeofenceVisits(organisation.id, 200),
      ]);
      setVehicles(vList);
      setKpis(kpiRes);
      setTrips(tripRes);
      setAlerts(alertRes);
      setVisits(vehicleId === "all" ? visitRes : visitRes.filter((v) => v.vehicle_id === vehicleId));
    } finally {
      setLoading(false);
    }
  }, [organisation?.id, days, vehicleId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const vehicleNameMap = new Map(vehicles.map((v) => [v.vehicleId, v.plateNumber || v.name]));
  const overspeedAlerts = alerts.filter((a) => a.alert_type === "overspeed" || a.alert_type === "geofence_overspeed");

  const exportMileageCsv = () => {
    if (!kpis) return;
    downloadCsv(
      `machinecare_gps_mileage_${days}d.csv`,
      ["Plate / Vehicle", "Status", "Odometer (km)", `Period Distance (${days}d km)`, "Avg Speed (km/h)", "Max Speed (km/h)", "Idling (hrs)", "Safety Score (/100)"],
      kpis.vehicleLeaderboard.map((r) => [
        r.plate, r.motionStatus, r.currentOdo, r.periodKm, r.avgSpeed, r.maxSpeed, r.idlingHours, r.safetyScore,
      ])
    );
  };

  const exportTripsCsv = () => {
    downloadCsv(
      `machinecare_gps_trips_${days}d.csv`,
      ["Vehicle", "Start Time", "End Time", "Distance (km)", "Driving (min)", "Idling (min)", "Max Speed (km/h)", "Avg Speed (km/h)", "Fuel Consumed (L)", "Status"],
      trips.map((t) => [
        vehicleNameMap.get(t.vehicle_id) || t.vehicle_id,
        t.start_time,
        t.end_time || "In Progress",
        t.distance_km,
        Math.round(t.driving_seconds / 60),
        Math.round(t.idle_seconds / 60),
        t.max_speed_kmh,
        t.avg_speed_kmh,
        t.fuel_consumed_litres ?? "",
        t.status,
      ])
    );
  };

  const exportOverspeedCsv = () => {
    downloadCsv(
      `machinecare_latra_overspeed_${days}d.csv`,
      ["Timestamp", "Vehicle", "Severity", "Title", "Details", "Coordinates", "Acknowledged"],
      overspeedAlerts.map((a) => [
        a.event_time,
        a.vehicle?.plate_number || a.vehicle?.name || a.vehicle_id,
        a.severity,
        a.title,
        a.message,
        a.latitude && a.longitude ? `${a.latitude},${a.longitude}` : "",
        a.is_acknowledged ? "Yes" : "No",
      ])
    );
  };

  const exportDwellCsv = () => {
    downloadCsv(
      `machinecare_geofence_dwell_${days}d.csv`,
      ["Zone Name", "Vehicle", "Entered At", "Exited At", "Dwell Time (min)"],
      visits.map((v) => [
        v.geofence_name,
        v.vehicle?.plate_number || v.vehicle?.name || v.vehicle_id,
        v.entered_at,
        v.exited_at || "Still Inside",
        v.dwell_minutes ?? "",
      ])
    );
  };

  return (
    <div className="space-y-4">
      <div className="print:hidden">
        <GpsNavHeader />
      </div>

      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold flex items-center gap-2">
            <FileBarChart className="h-5 w-5 text-primary" />
            GPS Telematics Reports Center
          </h1>
          <p className="text-xs text-muted-foreground">
            Commercial fleet audit reports: Mileage &amp; Idling, Ignition Trips, LATRA Overspeed Compliance, and Port/Border Dwell Time.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <Select value={String(days)} onValueChange={(v) => setDays(Number(v))}>
            <SelectTrigger className="w-32 h-9 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="7">Last 7 Days</SelectItem>
              <SelectItem value="14">Last 14 Days</SelectItem>
              <SelectItem value="30">Last 30 Days</SelectItem>
              <SelectItem value="90">Last 90 Days</SelectItem>
            </SelectContent>
          </Select>

          <Select value={vehicleId} onValueChange={setVehicleId}>
            <SelectTrigger className="w-48 h-9 text-xs">
              <SelectValue placeholder="All Vehicles" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Vehicles</SelectItem>
              {vehicles.map((v) => (
                <SelectItem key={v.vehicleId} value={v.vehicleId}>
                  {v.plateNumber || v.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Button variant="outline" size="sm" onClick={loadAll} disabled={loading}>
            <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          <Button variant="outline" size="sm" onClick={() => window.print()}>
            <Printer className="h-3.5 w-3.5 mr-1.5" />
            Print / PDF
          </Button>
        </div>
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-muted-foreground">Total Distance ({days}d)</div>
            <div className="text-2xl font-bold mt-1">{(kpis?.totalDistanceKm || 0).toLocaleString()} km</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-muted-foreground">Completed / Active Trips</div>
            <div className="text-2xl font-bold mt-1">{trips.length}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-muted-foreground">LATRA Overspeed Breaches</div>
            <div className="text-2xl font-bold mt-1 text-rose-600">{overspeedAlerts.length}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-muted-foreground">Geofence Visits Logged</div>
            <div className="text-2xl font-bold mt-1 text-sky-600">{visits.length}</div>
          </CardContent>
        </Card>
      </div>

      <Tabs defaultValue="mileage">
        <TabsList className="print:hidden">
          <TabsTrigger value="mileage" className="text-xs gap-1.5"><Gauge className="h-3.5 w-3.5" /> Mileage &amp; Idling</TabsTrigger>
          <TabsTrigger value="trips" className="text-xs gap-1.5"><Route className="h-3.5 w-3.5" /> Trip Summary ({trips.length})</TabsTrigger>
          <TabsTrigger value="overspeed" className="text-xs gap-1.5"><ShieldAlert className="h-3.5 w-3.5" /> LATRA Overspeed ({overspeedAlerts.length})</TabsTrigger>
          <TabsTrigger value="dwell" className="text-xs gap-1.5"><MapPin className="h-3.5 w-3.5" /> Port / Border Dwell ({visits.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="mileage" className="mt-3">
          <Card>
            <CardHeader className="py-3 flex flex-row items-center justify-between">
              <CardTitle className="text-sm">Fleet Mileage, Idling &amp; Safety Audit ({days} Days)</CardTitle>
              <Button size="sm" variant="outline" onClick={exportMileageCsv} className="h-7 text-xs print:hidden">
                <Download className="h-3.5 w-3.5 mr-1" /> Export CSV
              </Button>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-muted/50 border-y">
                  <tr>
                    <th className="text-left px-4 py-2">Vehicle</th>
                    <th className="text-right px-3 py-2">Odometer</th>
                    <th className="text-right px-3 py-2">Distance ({days}d)</th>
                    <th className="text-right px-3 py-2">Avg / Max km/h</th>
                    <th className="text-right px-3 py-2">Idling Hrs</th>
                    <th className="text-right px-4 py-2">Safety Score</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {(kpis?.vehicleLeaderboard || []).map((r) => (
                    <tr key={r.vehicleId}>
                      <td className="px-4 py-2.5 font-semibold">{r.plate}</td>
                      <td className="px-3 py-2.5 text-right font-mono">{r.currentOdo.toLocaleString()} km</td>
                      <td className="px-3 py-2.5 text-right font-mono font-semibold text-primary">{r.periodKm.toLocaleString()} km</td>
                      <td className="px-3 py-2.5 text-right font-mono">{r.avgSpeed} / {r.maxSpeed}</td>
                      <td className="px-3 py-2.5 text-right font-mono">{r.idlingHours} h</td>
                      <td className="px-4 py-2.5 text-right font-bold">{r.safetyScore}/100</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="trips" className="mt-3">
          <Card>
            <CardHeader className="py-3 flex flex-row items-center justify-between">
              <CardTitle className="text-sm">Ignition ON→OFF Trip Log</CardTitle>
              <Button size="sm" variant="outline" onClick={exportTripsCsv} className="h-7 text-xs print:hidden">
                <Download className="h-3.5 w-3.5 mr-1" /> Export CSV
              </Button>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-muted/50 border-y">
                  <tr>
                    <th className="text-left px-4 py-2">Vehicle</th>
                    <th className="text-left px-3 py-2">Start → End</th>
                    <th className="text-right px-3 py-2">Distance</th>
                    <th className="text-right px-3 py-2">Driving / Idle</th>
                    <th className="text-right px-3 py-2">Max Speed</th>
                    <th className="text-right px-4 py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {trips.length === 0 ? (
                    <tr><td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">No server-segmented trips recorded in this period yet. Trips are created automatically as Teltonika ignition ON→OFF telemetry arrives.</td></tr>
                  ) : trips.map((t) => (
                    <tr key={t.id}>
                      <td className="px-4 py-2.5 font-semibold">{vehicleNameMap.get(t.vehicle_id) || t.vehicle_id}</td>
                      <td className="px-3 py-2.5 text-[11px]">
                        {new Date(t.start_time).toLocaleString()} → {t.end_time ? new Date(t.end_time).toLocaleTimeString() : "Active"}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono font-semibold">{Number(t.distance_km).toFixed(1)} km</td>
                      <td className="px-3 py-2.5 text-right font-mono">{Math.round(t.driving_seconds / 60)}m / {Math.round(t.idle_seconds / 60)}m</td>
                      <td className="px-3 py-2.5 text-right font-mono">{Math.round(t.max_speed_kmh)} km/h</td>
                      <td className="px-4 py-2.5 text-right">
                        <Badge variant={t.status === "active" ? "default" : "outline"}>{t.status}</Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="overspeed" className="mt-3">
          <Card>
            <CardHeader className="py-3 flex flex-row items-center justify-between">
              <CardTitle className="text-sm">LATRA Overspeed Compliance Audit</CardTitle>
              <Button size="sm" variant="outline" onClick={exportOverspeedCsv} className="h-7 text-xs print:hidden">
                <Download className="h-3.5 w-3.5 mr-1" /> Export CSV
              </Button>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-muted/50 border-y">
                  <tr>
                    <th className="text-left px-4 py-2">Time</th>
                    <th className="text-left px-3 py-2">Vehicle</th>
                    <th className="text-left px-3 py-2">Violation</th>
                    <th className="text-left px-3 py-2">Severity</th>
                    <th className="text-right px-4 py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {overspeedAlerts.length === 0 ? (
                    <tr><td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">Zero overspeed violations recorded in this window.</td></tr>
                  ) : overspeedAlerts.map((a) => (
                    <tr key={a.id}>
                      <td className="px-4 py-2.5 text-[11px]">{new Date(a.event_time).toLocaleString()}</td>
                      <td className="px-3 py-2.5 font-semibold">{a.vehicle?.plate_number || a.vehicle?.name || a.vehicle_id}</td>
                      <td className="px-3 py-2.5">{a.title} — <span className="text-muted-foreground">{a.message}</span></td>
                      <td className="px-3 py-2.5"><Badge variant={a.severity === "critical" ? "destructive" : "outline"}>{a.severity}</Badge></td>
                      <td className="px-4 py-2.5 text-right">{a.is_acknowledged ? "Reviewed" : "Open"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="dwell" className="mt-3">
          <Card>
            <CardHeader className="py-3 flex flex-row items-center justify-between">
              <CardTitle className="text-sm">Port, Border &amp; Depot Dwell-Time Report</CardTitle>
              <Button size="sm" variant="outline" onClick={exportDwellCsv} className="h-7 text-xs print:hidden">
                <Download className="h-3.5 w-3.5 mr-1" /> Export CSV
              </Button>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-muted/50 border-y">
                  <tr>
                    <th className="text-left px-4 py-2">Geofence Zone</th>
                    <th className="text-left px-3 py-2">Vehicle</th>
                    <th className="text-left px-3 py-2">Entered</th>
                    <th className="text-left px-3 py-2">Exited</th>
                    <th className="text-right px-4 py-2">Dwell Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {visits.length === 0 ? (
                    <tr><td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">No geofence dwell visits logged yet. Create Depot/Port/Border zones in Geofences to begin automatic dwell tracking.</td></tr>
                  ) : visits.map((v) => (
                    <tr key={v.id}>
                      <td className="px-4 py-2.5 font-semibold">{v.geofence_name}</td>
                      <td className="px-3 py-2.5">{v.vehicle?.plate_number || v.vehicle?.name || v.vehicle_id}</td>
                      <td className="px-3 py-2.5 text-[11px]">{new Date(v.entered_at).toLocaleString()}</td>
                      <td className="px-3 py-2.5 text-[11px]">{v.exited_at ? new Date(v.exited_at).toLocaleString() : <Badge>Inside Now</Badge>}</td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold">
                        {v.dwell_minutes != null ? `${Math.round(v.dwell_minutes)} min` : "Active"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
