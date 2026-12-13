import { useEffect, useState, useRef, useCallback } from "react";
import { Link, useSearchParams } from "react-router-dom";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useAuth } from "@/contexts/AuthContext";
import { PageLoader } from "@/components/PageLoader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  getLiveGpsFleet,
  getVehicleRouteHistory,
  toLocalDateTimeInputValue,
  escapeHtml,
  type RouteHistoryReport,
  type LiveTrackedVehicle,
} from "@/services/gpsService";
import { GpsNavHeader } from "./GpsNavHeader";
import {
  History,
  Play,
  Pause,
  RotateCcw,
  Clock,
  Gauge,
  Navigation,
  Truck,
  ArrowLeft,
  Download,
  Printer,
  LocateFixed,
  Route,
  Layers,
} from "lucide-react";
import { toast } from "sonner";

function buildPlaybackIcon(heading: number, speedKmh: number) {
  const color = speedKmh > 80 ? "bg-rose-600" : speedKmh > 3 ? "bg-emerald-600" : "bg-amber-500";
  return L.divIcon({
    html: `
      <div class="relative flex items-center justify-center">
        <span class="absolute h-7 w-7 rounded-full bg-primary/35 animate-ping"></span>
        <div class="relative flex h-7 w-7 items-center justify-center rounded-full ${color} text-white shadow-md border-2 border-white">
          <div style="transform: rotate(${Math.round(heading)}deg);" class="flex items-center justify-center">
            <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
              <path d="M12 2L19 21L12 17L5 21L12 2Z" />
            </svg>
          </div>
        </div>
      </div>
    `,
    className: "custom-playback-marker",
    iconSize: [28, 28],
    iconAnchor: [14, 14],
  });
}

export default function GpsTripHistory() {
  const { organisation } = useAuth();
  const [searchParams] = useSearchParams();

  const [loading, setLoading] = useState(true);
  const [fetchingRoute, setFetchingRoute] = useState(false);
  const [vehicles, setVehicles] = useState<LiveTrackedVehicle[]>([]);
  const [selectedVehicleId, setSelectedVehicleId] = useState<string>("");

  // FIXED: Local EAT (UTC+3) datetime-local values (no more 3-hour cutoff!)
  const nowLocal = new Date();
  const startOfTodayLocal = new Date(nowLocal.getFullYear(), nowLocal.getMonth(), nowLocal.getDate(), 0, 0, 0);
  const [startDate, setStartDate] = useState(() => toLocalDateTimeInputValue(startOfTodayLocal));
  const [endDate, setEndDate] = useState(() => toLocalDateTimeInputValue(nowLocal));

  const [report, setReport] = useState<RouteHistoryReport | null>(null);

  // Playback State
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackIndex, setPlaybackIndex] = useState(0);
  const [playbackSpeed, setPlaybackSpeed] = useState<1 | 2 | 5 | 10 | 20>(2);
  const [followCamera, setFollowCamera] = useState(true);
  const [mapLayer, setMapLayer] = useState<"streets" | "satellite">("streets");

  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const labelOverlayRef = useRef<L.TileLayer | null>(null);
  const routeLayersRef = useRef<L.Layer[]>([]);
  const playbackMarkerRef = useRef<L.Marker | null>(null);
  const animationTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const autoLoadedQueryRef = useRef(false);

  const clearRouteLayers = () => {
    routeLayersRef.current.forEach((l) => l.remove());
    routeLayersRef.current = [];
    if (playbackMarkerRef.current) {
      playbackMarkerRef.current.remove();
      playbackMarkerRef.current = null;
    }
  };

  const renderRouteOnMap = useCallback((data: RouteHistoryReport) => {
    const map = mapInstanceRef.current;
    if (!map) return;

    clearRouteLayers();
    if (data.breadcrumbs.length === 0) return;

    const bounds = L.latLngBounds([]);

    // Speed-colored polyline segments (Blue <= 65, Amber 65–80, Red > 80 LATRA overspeed)
    for (let i = 1; i < data.breadcrumbs.length; i++) {
      const a = data.breadcrumbs[i - 1];
      const b = data.breadcrumbs[i];
      const spd = Math.max(a.speedKmh, b.speedKmh);
      const color = spd > 80 ? "#dc2626" : spd > 65 ? "#f59e0b" : "#2563eb";
      const seg = L.polyline(
        [
          [a.latitude, a.longitude],
          [b.latitude, b.longitude],
        ],
        { color, weight: 5, opacity: 0.9, lineJoin: "round" }
      ).addTo(map);
      routeLayersRef.current.push(seg);
      bounds.extend([a.latitude, a.longitude]);
      bounds.extend([b.latitude, b.longitude]);
    }

    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [40, 40] });
    }

    // Origin & End Markers — tracked in routeLayersRef so they NEVER leak across reloads!
    const first = data.breadcrumbs[0];
    const startPin = L.circleMarker([first.latitude, first.longitude], {
      radius: 8,
      fillColor: "#10b981",
      color: "#ffffff",
      weight: 2,
      fillOpacity: 1,
    })
      .addTo(map)
      .bindPopup(`<strong>Origin:</strong> ${escapeHtml(new Date(first.recordedAt).toLocaleString())}`);
    routeLayersRef.current.push(startPin);

    const last = data.breadcrumbs[data.breadcrumbs.length - 1];
    const endPin = L.circleMarker([last.latitude, last.longitude], {
      radius: 8,
      fillColor: "#0284c7",
      color: "#ffffff",
      weight: 2,
      fillOpacity: 1,
    })
      .addTo(map)
      .bindPopup(`<strong>End / Latest:</strong> ${escapeHtml(new Date(last.recordedAt).toLocaleString())}`);
    routeLayersRef.current.push(endPin);

    // Stop Pins
    data.stops.forEach((s, idx) => {
      const stopMarker = L.circleMarker([s.latitude, s.longitude], {
        radius: 6,
        fillColor: "#f59e0b",
        color: "#ffffff",
        weight: 1.5,
        fillOpacity: 0.9,
      })
        .addTo(map)
        .bindPopup(
          `<div><strong>Stop #${idx + 1}</strong> (${s.durationMinutes} min)</div>
           <div class="text-xs text-gray-500">${escapeHtml(new Date(s.startAt).toLocaleString())} – ${escapeHtml(new Date(s.endAt).toLocaleTimeString())}</div>`
        );
      routeLayersRef.current.push(stopMarker);
    });

    const playbackMarker = L.marker([first.latitude, first.longitude], {
      icon: buildPlaybackIcon(first.heading, first.speedKmh),
    }).addTo(map);
    playbackMarkerRef.current = playbackMarker;
  }, []);

  const loadRouteForVehicle = useCallback(
    async (vid: string, fromLocal: string, toLocal: string) => {
      if (!vid) {
        toast.error("Please select a vehicle to view history.");
        return;
      }
      setFetchingRoute(true);
      setIsPlaying(false);
      setPlaybackIndex(0);

      try {
        const data = await getVehicleRouteHistory(
          vid,
          new Date(fromLocal).toISOString(),
          new Date(toLocal).toISOString()
        );
        setReport(data);

        if (!data || data.breadcrumbs.length === 0) {
          toast.info("No GPS telemetry breadcrumbs found for this time window.");
          clearRouteLayers();
        } else {
          toast.success(
            `Loaded ${data.totalPoints || data.breadcrumbs.length} points (${data.totalDistanceKm} km)${
              data.downsampled ? ` — optimized to ${data.breadcrumbs.length} keyframes` : ""
            }`
          );
          renderRouteOnMap(data);
        }
      } catch (err: any) {
        toast.error(err.message || "Failed to load route history");
      } finally {
        setFetchingRoute(false);
      }
    },
    [renderRouteOnMap]
  );

  // 1. Load Vehicles
  useEffect(() => {
    if (!organisation?.id) return;
    getLiveGpsFleet(organisation.id).then((list) => {
      setVehicles(list);
      setLoading(false);
      const queryVehicle = searchParams.get("vehicleId");
      if (queryVehicle && list.some((v) => v.vehicleId === queryVehicle)) {
        setSelectedVehicleId(queryVehicle);
      } else if (list.length > 0) {
        setSelectedVehicleId(list[0].vehicleId);
      }
    });
  }, [organisation?.id, searchParams]);

  // 2. Initialize Leaflet Map once container mounts
  useEffect(() => {
    if (loading || !mapContainerRef.current || mapInstanceRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [-6.369028, 34.888822],
      zoom: 6,
    });

    tileLayerRef.current = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      maxZoom: 19,
    }).addTo(map);

    mapInstanceRef.current = map;
    setTimeout(() => map.invalidateSize(), 120);
  }, [loading]);

  // Auto-load route immediately when arriving via `?vehicleId=...`
  useEffect(() => {
    const qv = searchParams.get("vehicleId");
    if (!loading && qv && selectedVehicleId === qv && mapInstanceRef.current && !autoLoadedQueryRef.current) {
      autoLoadedQueryRef.current = true;
      void loadRouteForVehicle(qv, startDate, endDate);
    }
  }, [loading, selectedVehicleId, searchParams, loadRouteForVehicle, startDate, endDate]);

  useEffect(() => {
    return () => {
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
    };
  }, []);

  const toggleMapLayer = () => {
    const next = mapLayer === "streets" ? "satellite" : "streets";
    setMapLayer(next);
    const map = mapInstanceRef.current;
    if (!map) return;
    if (tileLayerRef.current) map.removeLayer(tileLayerRef.current);
    if (labelOverlayRef.current) {
      map.removeLayer(labelOverlayRef.current);
      labelOverlayRef.current = null;
    }
    if (next === "satellite") {
      tileLayerRef.current = L.tileLayer(
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
        { maxZoom: 19 }
      ).addTo(map);
      labelOverlayRef.current = L.tileLayer(
        "https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
        { maxZoom: 19, opacity: 0.9 }
      ).addTo(map);
    } else {
      tileLayerRef.current = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19 }).addTo(map);
    }
  };

  // Playback marker sync helper (rotates arrow with heading + optional camera follow)
  const syncMarkerToIndex = useCallback(
    (idx: number) => {
      if (!report || !report.breadcrumbs[idx] || !playbackMarkerRef.current) return;
      const pt = report.breadcrumbs[idx];
      playbackMarkerRef.current.setLatLng([pt.latitude, pt.longitude]);
      playbackMarkerRef.current.setIcon(buildPlaybackIcon(pt.heading, pt.speedKmh));
      if (followCamera && mapInstanceRef.current) {
        mapInstanceRef.current.panTo([pt.latitude, pt.longitude], { animate: false });
      }
    },
    [report, followCamera]
  );

  // Playback loop
  useEffect(() => {
    if (!isPlaying || !report || report.breadcrumbs.length === 0) {
      if (animationTimerRef.current) clearInterval(animationTimerRef.current);
      return;
    }
    const interval = Math.max(Math.round(320 / playbackSpeed), 30);
    animationTimerRef.current = setInterval(() => {
      setPlaybackIndex((prev) => {
        if (prev >= report.breadcrumbs.length - 1) {
          setIsPlaying(false);
          return prev;
        }
        const next = prev + 1;
        syncMarkerToIndex(next);
        return next;
      });
    }, interval);

    return () => {
      if (animationTimerRef.current) clearInterval(animationTimerRef.current);
    };
  }, [isPlaying, playbackSpeed, report, syncMarkerToIndex]);

  // Keyboard shortcuts (Space: play/pause, Left/Right: step)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!report || report.breadcrumbs.length === 0) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.code === "Space") {
        e.preventDefault();
        setIsPlaying((p) => !p);
      } else if (e.code === "ArrowRight") {
        setPlaybackIndex((prev) => {
          const next = Math.min(report.breadcrumbs.length - 1, prev + 1);
          syncMarkerToIndex(next);
          return next;
        });
      } else if (e.code === "ArrowLeft") {
        setPlaybackIndex((prev) => {
          const next = Math.max(0, prev - 1);
          syncMarkerToIndex(next);
          return next;
        });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [report, syncMarkerToIndex]);

  const handleScrubberChange = (idx: number) => {
    setPlaybackIndex(idx);
    syncMarkerToIndex(idx);
  };

  // Export GPX / CSV
  const exportGpx = () => {
    if (!report || report.breadcrumbs.length === 0) return;
    const pts = report.breadcrumbs
      .map(
        (b) =>
          `      <trkpt lat="${b.latitude}" lon="${b.longitude}"><ele>${b.altitude || 0}</ele><time>${b.recordedAt}</time></trkpt>`
      )
      .join("\n");
    const gpx = `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="MachineCare Tracking">\n  <trk>\n    <name>${report.plateNumber || report.vehicleName}</name>\n    <trkseg>\n${pts}\n    </trkseg>\n  </trk>\n</gpx>`;
    const blob = new Blob([gpx], { type: "application/gpx+xml" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `route_${(report.plateNumber || report.vehicleName).replace(/\s+/g, "_")}.gpx`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const exportCsv = () => {
    if (!report || report.breadcrumbs.length === 0) return;
    const header = "Timestamp,Latitude,Longitude,Speed (km/h),Heading,Ignition,Voltage (V),Fuel (L),Temp (C)";
    const rows = report.breadcrumbs.map((b) =>
      [
        b.recordedAt,
        b.latitude,
        b.longitude,
        b.speedKmh,
        b.heading,
        b.ignition ? "ON" : "OFF",
        b.externalVoltageV ?? b.batteryVoltage ?? "",
        b.fuelLevelLitres ?? "",
        b.temperatureC ?? "",
      ].join(",")
    );
    const blob = new Blob([[header, ...rows].join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `route_${(report.plateNumber || report.vehicleName).replace(/\s+/g, "_")}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const setPresetRange = (preset: "today" | "yesterday" | "7d") => {
    const now = new Date();
    if (preset === "today") {
      const s = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
      setStartDate(toLocalDateTimeInputValue(s));
      setEndDate(toLocalDateTimeInputValue(now));
    } else if (preset === "yesterday") {
      const y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 0, 0, 0);
      const yEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 23, 59, 0);
      setStartDate(toLocalDateTimeInputValue(y));
      setEndDate(toLocalDateTimeInputValue(yEnd));
    } else {
      const p7 = new Date(now.getTime() - 7 * 86400000);
      setStartDate(toLocalDateTimeInputValue(p7));
      setEndDate(toLocalDateTimeInputValue(now));
    }
  };

  const currentPoint = report?.breadcrumbs[playbackIndex];

  // Build SVG speed profile polyline points
  const speedChartPoints = (() => {
    if (!report || report.breadcrumbs.length < 2) return "";
    const pts = report.breadcrumbs;
    const maxS = Math.max(100, report.maxSpeedKmh);
    return pts
      .map((p, i) => {
        const x = (i / (pts.length - 1)) * 1000;
        const y = 90 - Math.min(85, (p.speedKmh / maxS) * 85);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");
  })();

  if (loading) return <PageLoader />;

  return (
    <div className="space-y-4 p-4 sm:p-6">
      <div className="print:hidden">
        <GpsNavHeader />
      </div>

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-3">
        <div>
          <div className="flex items-center gap-2">
            <Link to="/gps/live-map" className="p-1 rounded-md text-muted-foreground hover:bg-muted transition-colors print:hidden">
              <ArrowLeft className="h-5 w-5" />
            </Link>
            <History className="h-6 w-6 text-primary" />
            <h1 className="text-xl font-bold tracking-tight text-foreground">
              Route History &amp; Telematics Replay
            </h1>
          </div>
          <p className="text-xs text-muted-foreground mt-0.5 ml-7">
            Full-precision route playback (EAT local time), LATRA speed-colored track, Ignition ON→OFF trips, and GPX/CSV export.
          </p>
        </div>

        {/* Quick Local-Time Presets & Exports */}
        <div className="flex flex-wrap items-center gap-1.5 print:hidden">
          <Button size="sm" variant="outline" className="text-xs h-8" onClick={() => setPresetRange("today")}>
            Today
          </Button>
          <Button size="sm" variant="outline" className="text-xs h-8" onClick={() => setPresetRange("yesterday")}>
            Yesterday
          </Button>
          <Button size="sm" variant="outline" className="text-xs h-8" onClick={() => setPresetRange("7d")}>
            Past 7 Days
          </Button>
          {report && report.breadcrumbs.length > 0 && (
            <>
              <Button size="sm" variant="outline" className="text-xs h-8 gap-1" onClick={exportGpx}>
                <Download className="h-3.5 w-3.5" /> GPX
              </Button>
              <Button size="sm" variant="outline" className="text-xs h-8 gap-1" onClick={exportCsv}>
                <Download className="h-3.5 w-3.5" /> CSV
              </Button>
              <Button size="sm" variant="outline" className="text-xs h-8 gap-1" onClick={() => window.print()}>
                <Printer className="h-3.5 w-3.5" /> PDF
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Control Bar */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 rounded-xl border border-border bg-card p-4 shadow-sm print:hidden">
        <div>
          <Label className="text-xs font-medium">Select Vehicle</Label>
          <Select value={selectedVehicleId} onValueChange={setSelectedVehicleId}>
            <SelectTrigger className="mt-1">
              <Truck className="h-4 w-4 mr-2 text-muted-foreground" />
              <SelectValue placeholder="Choose vehicle..." />
            </SelectTrigger>
            <SelectContent>
              {vehicles.map((v) => (
                <SelectItem key={v.vehicleId} value={v.vehicleId}>
                  {v.plateNumber || v.name} ({v.name})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div>
          <Label className="text-xs font-medium">From Date &amp; Time (Local)</Label>
          <Input type="datetime-local" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="mt-1 text-xs" />
        </div>

        <div>
          <Label className="text-xs font-medium">To Date &amp; Time (Local)</Label>
          <Input type="datetime-local" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="mt-1 text-xs" />
        </div>

        <div className="flex items-end">
          <Button
            onClick={() => void loadRouteForVehicle(selectedVehicleId, startDate, endDate)}
            disabled={fetchingRoute || !selectedVehicleId}
            className="w-full gap-2"
          >
            <Navigation className="h-4 w-4" />
            {fetchingRoute ? "Querying Telemetry..." : "Load Route"}
          </Button>
        </div>
      </div>

      {/* Metrics Strip */}
      {report && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="rounded-xl border border-border bg-card p-3 shadow-sm">
            <span className="text-xs font-medium text-muted-foreground uppercase">Exact GPS Distance</span>
            <div className="text-xl font-bold tracking-tight text-foreground mt-1">{report.totalDistanceKm} km</div>
            <span className="text-[11px] text-muted-foreground">Drift-filtered trajectory</span>
          </div>
          <div className="rounded-xl border border-border bg-card p-3 shadow-sm">
            <span className="text-xs font-medium text-muted-foreground uppercase">Driving Time</span>
            <div className="text-xl font-bold tracking-tight text-emerald-600 mt-1">
              {Math.floor(report.drivingDurationMinutes / 60)}h {report.drivingDurationMinutes % 60}m
            </div>
            <span className="text-[11px] text-muted-foreground">In active motion</span>
          </div>
          <div className="rounded-xl border border-border bg-card p-3 shadow-sm">
            <span className="text-xs font-medium text-muted-foreground uppercase">Stops &amp; Idling</span>
            <div className="text-xl font-bold tracking-tight text-amber-600 mt-1">
              {report.stops.length} Stops ({Math.floor(report.stopDurationMinutes / 60)}h {report.stopDurationMinutes % 60}m)
            </div>
            <span className="text-[11px] text-muted-foreground">
              Engine Idle: {Math.floor(report.idleDurationMinutes / 60)}h {report.idleDurationMinutes % 60}m
            </span>
          </div>
          <div className="rounded-xl border border-border bg-card p-3 shadow-sm">
            <span className="text-xs font-medium text-muted-foreground uppercase">Max / Avg Speed</span>
            <div className={`text-xl font-bold tracking-tight mt-1 ${report.maxSpeedKmh > 80 ? "text-rose-600" : "text-foreground"}`}>
              {report.maxSpeedKmh} km/h
            </div>
            <span className="text-[11px] text-muted-foreground">Avg moving: {report.avgSpeedKmh} km/h</span>
          </div>
          <div className="rounded-xl border border-border bg-card p-3 shadow-sm">
            <span className="text-xs font-medium text-muted-foreground uppercase">Telemetry Points</span>
            <div className="text-xl font-bold tracking-tight text-primary mt-1">
              {(report.totalPoints || report.breadcrumbs.length).toLocaleString()}
            </div>
            <span className="text-[11px] text-muted-foreground">
              {report.downsampled ? `${report.breadcrumbs.length} keyframes shown` : "Full resolution"}
            </span>
          </div>
        </div>
      )}

      {/* Map & Timeline Replay */}
      <div className="rounded-xl border border-border bg-card overflow-hidden shadow-sm flex flex-col relative">
        <div className="relative">
          <div ref={mapContainerRef} className="h-[460px] w-full" />
          <div className="absolute top-3 right-3 z-[500] flex items-center gap-1.5 print:hidden">
            <Button size="sm" variant="secondary" onClick={toggleMapLayer} className="h-8 text-xs shadow">
              <Layers className="h-3.5 w-3.5 mr-1" />
              {mapLayer === "streets" ? "Satellite" : "Street"}
            </Button>
          </div>
          <div className="absolute bottom-3 left-3 z-[500] bg-card/90 backdrop-blur border border-border px-2.5 py-1.5 rounded-lg text-[10px] flex items-center gap-3 shadow">
            <span className="flex items-center gap-1"><span className="h-2 w-4 rounded bg-blue-600 inline-block" /> ≤65 km/h</span>
            <span className="flex items-center gap-1"><span className="h-2 w-4 rounded bg-amber-500 inline-block" /> 65–80 km/h</span>
            <span className="flex items-center gap-1"><span className="h-2 w-4 rounded bg-rose-600 inline-block" /> &gt;80 km/h (LATRA)</span>
          </div>
        </div>

        {/* Playback Controls + Speed Profile Chart */}
        {report && report.breadcrumbs.length > 0 && (
          <div className="p-4 border-t border-border bg-muted/20 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="default" onClick={() => setIsPlaying(!isPlaying)} className="h-8 gap-1.5 font-medium">
                  {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                  {isPlaying ? "Pause" : "Play"}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setIsPlaying(false);
                    handleScrubberChange(0);
                  }}
                  className="h-8 w-8 p-0"
                  title="Reset to Start"
                >
                  <RotateCcw className="h-4 w-4" />
                </Button>
                <Button
                  size="sm"
                  variant={followCamera ? "secondary" : "outline"}
                  onClick={() => setFollowCamera((f) => !f)}
                  className="h-8 text-xs gap-1"
                >
                  <LocateFixed className="h-3.5 w-3.5" /> {followCamera ? "Follow ON" : "Follow OFF"}
                </Button>
                <div className="flex items-center gap-1 border-l border-border pl-2">
                  {([1, 2, 5, 10, 20] as const).map((spd) => (
                    <Button
                      key={spd}
                      size="sm"
                      variant={playbackSpeed === spd ? "default" : "outline"}
                      onClick={() => setPlaybackSpeed(spd)}
                      className="h-7 text-xs px-2"
                    >
                      {spd}x
                    </Button>
                  ))}
                </div>
              </div>

              {currentPoint && (
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <span className="flex items-center gap-1 text-muted-foreground">
                    <Clock className="h-3.5 w-3.5" />
                    {new Date(currentPoint.recordedAt).toLocaleString()}
                  </span>
                  <span className={`flex items-center gap-1 font-bold font-mono ${currentPoint.speedKmh > 80 ? "text-rose-600" : "text-foreground"}`}>
                    <Gauge className="h-3.5 w-3.5 text-primary" />
                    {Math.round(currentPoint.speedKmh)} km/h ({Math.round(currentPoint.heading)}°)
                  </span>
                  <span className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold ${currentPoint.ignition ? "bg-emerald-500/10 text-emerald-600" : "bg-muted text-muted-foreground"}`}>
                    {currentPoint.ignition ? "IGN ON" : "IGN OFF"}
                  </span>
                  {(currentPoint.externalVoltageV ?? currentPoint.batteryVoltage) != null && (
                    <span className="text-muted-foreground font-mono">
                      {(currentPoint.externalVoltageV ?? currentPoint.batteryVoltage)?.toFixed(1)}V
                    </span>
                  )}
                  {currentPoint.fuelLevelLitres != null && (
                    <span className="text-amber-600 font-mono font-semibold">{currentPoint.fuelLevelLitres} L</span>
                  )}
                </div>
              )}
            </div>

            {/* Interactive SVG Speed Profile */}
            {speedChartPoints && (
              <div className="w-full h-24 bg-card rounded-lg border border-border p-1.5 relative">
                <svg viewBox="0 0 1000 95" preserveAspectRatio="none" className="w-full h-full">
                  <line x1="0" y1="22" x2="1000" y2="22" stroke="#ef4444" strokeDasharray="4 4" strokeOpacity="0.45" />
                  <polyline fill="none" stroke="#2563eb" strokeWidth="2.5" points={speedChartPoints} />
                  {report.breadcrumbs.length > 1 && (
                    <line
                      x1={(playbackIndex / (report.breadcrumbs.length - 1)) * 1000}
                      y1="0"
                      x2={(playbackIndex / (report.breadcrumbs.length - 1)) * 1000}
                      y2="95"
                      stroke="#10b981"
                      strokeWidth="3"
                    />
                  )}
                </svg>
                <span className="absolute top-1 right-2 text-[9px] text-rose-500 font-mono">LATRA 80 km/h line</span>
              </div>
            )}

            {/* Scrubber */}
            <div className="space-y-1">
              <input
                type="range"
                min={0}
                max={report.breadcrumbs.length - 1}
                value={playbackIndex}
                onChange={(e) => handleScrubberChange(Number(e.target.value))}
                className="w-full accent-primary h-2 cursor-pointer bg-muted rounded-lg"
              />
              <div className="flex justify-between text-[10px] text-muted-foreground font-mono">
                <span>Start: {new Date(report.breadcrumbs[0].recordedAt).toLocaleString()}</span>
                <span>
                  Point {playbackIndex + 1} / {report.breadcrumbs.length} (Space: Play · ←/→: Step)
                </span>
                <span>End: {new Date(report.breadcrumbs[report.breadcrumbs.length - 1].recordedAt).toLocaleString()}</span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Materialized Ignition ON -> OFF Trips */}
      {report?.trips && report.trips.length > 0 && (
        <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="flex items-center gap-2 mb-3">
            <Route className="h-4 w-4 text-primary" />
            <h3 className="font-semibold text-sm">Segmented Trips (Ignition ON → OFF)</h3>
            <span className="text-xs text-muted-foreground">({report.trips.length} trips)</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-muted/30 text-muted-foreground uppercase">
                <tr>
                  <th className="py-2 px-3">Trip #</th>
                  <th className="py-2 px-3">Start → End</th>
                  <th className="py-2 px-3">Distance</th>
                  <th className="py-2 px-3">Driving / Idle</th>
                  <th className="py-2 px-3">Max / Avg Speed</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {report.trips.map((t, idx) => (
                  <tr key={t.id} className="hover:bg-muted/20">
                    <td className="py-2 px-3 font-bold">Trip {idx + 1}</td>
                    <td className="py-2 px-3 text-muted-foreground">
                      {new Date(t.start_time).toLocaleString()} → {t.end_time ? new Date(t.end_time).toLocaleTimeString() : "Active"}
                    </td>
                    <td className="py-2 px-3 font-mono font-semibold text-primary">{Number(t.distance_km).toFixed(1)} km</td>
                    <td className="py-2 px-3 font-mono">{Math.round(t.driving_seconds / 60)}m / {Math.round(t.idle_seconds / 60)}m</td>
                    <td className="py-2 px-3 font-mono">{Math.round(t.max_speed_kmh)} / {Math.round(t.avg_speed_kmh)} km/h</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Stop Points Table (click row to zoom map to stop!) */}
      {report && report.stops.length > 0 && (
        <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="flex items-center gap-2 mb-3">
            <Clock className="h-4 w-4 text-amber-500" />
            <h3 className="font-semibold text-sm">Detected Stops &amp; Station Idling</h3>
            <span className="text-xs text-muted-foreground">({report.stops.length} stops exceeding 3 min — click any row to zoom)</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-muted/30 text-muted-foreground uppercase">
                <tr>
                  <th className="py-2 px-3 font-semibold">Stop #</th>
                  <th className="py-2 px-3 font-semibold">Arrival</th>
                  <th className="py-2 px-3 font-semibold">Departure</th>
                  <th className="py-2 px-3 font-semibold">Duration</th>
                  <th className="py-2 px-3 font-semibold">Coordinates</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {report.stops.map((s, idx) => (
                  <tr
                    key={idx}
                    onClick={() => mapInstanceRef.current?.flyTo([s.latitude, s.longitude], 16, { duration: 0.9 })}
                    className="hover:bg-muted/30 cursor-pointer"
                  >
                    <td className="py-2.5 px-3 font-bold text-foreground">Stop {idx + 1}</td>
                    <td className="py-2.5 px-3 text-muted-foreground">{new Date(s.startAt).toLocaleString()}</td>
                    <td className="py-2.5 px-3 text-muted-foreground">{new Date(s.endAt).toLocaleString()}</td>
                    <td className="py-2.5 px-3 font-semibold text-amber-600">{s.durationMinutes} min</td>
                    <td className="py-2.5 px-3 font-mono text-muted-foreground">
                      {s.latitude.toFixed(5)}, {s.longitude.toFixed(5)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
