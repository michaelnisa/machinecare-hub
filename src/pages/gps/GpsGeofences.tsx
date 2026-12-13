import { useEffect, useState, useRef, useCallback } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useAuth } from "@/contexts/AuthContext";
import { PageLoader, EmptyState } from "@/components/PageLoader";
import { GpsNavHeader } from "./GpsNavHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  getGeofences,
  createGeofence,
  updateGeofence,
  deleteGeofence,
  getLiveGpsFleet,
  getGpsGeofenceVisits,
  escapeHtml,
  type Geofence,
  type LiveTrackedVehicle,
  type GpsGeofenceVisit,
} from "@/services/gpsService";
import { formatDate } from "@/lib/format";
import {
  Target,
  Trash2,
  CheckCircle2,
  Layers,
  Pentagon,
  Circle,
  Undo2,
  Power,
  Pencil,
  Truck,
  Clock,
  RefreshCw,
  MapPin,
} from "lucide-react";
import { toast } from "sonner";

const ZONE_CATEGORIES = [
  { value: "general", label: "General Zone" },
  { value: "depot", label: "Depot / Yard" },
  { value: "port", label: "Port / Terminal" },
  { value: "border", label: "Border Checkpoint" },
  { value: "customer", label: "Customer Facility" },
  { value: "fuel_station", label: "Fuel Station" },
  { value: "restricted", label: "Restricted / No-Go" },
] as const;

const CATEGORY_LABEL_MAP: Record<string, string> = Object.fromEntries(
  ZONE_CATEGORIES.map((c) => [c.value, c.label])
);

export default function GpsGeofences() {
  const { organisation, profile } = useAuth();
  const orgId = organisation?.id || profile?.organisation_id || "";
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"zones" | "visits">("zones");
  const [geofences, setGeofences] = useState<Geofence[]>([]);
  const [visits, setVisits] = useState<GpsGeofenceVisit[]>([]);
  const [liveVehicles, setLiveVehicles] = useState<LiveTrackedVehicle[]>([]);
  const [showLiveFleet, setShowLiveFleet] = useState(true);
  const [mapStyle, setMapStyle] = useState<"street" | "satellite">("street");
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(null);

  // Create / Edit Modal + Interactive Drawing State
  const [modalOpen, setModalOpen] = useState(false);
  const [editingGeofence, setEditingGeofence] = useState<Geofence | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [zoneCategory, setZoneCategory] = useState<string>("depot");
  const [geofenceType, setGeofenceType] = useState<"circle" | "polygon">("circle");
  const [drawingPolygon, setDrawingPolygon] = useState(false);
  const [polygonPoints, setPolygonPoints] = useState<[number, number][]>([]);
  const [centerLat, setCenterLat] = useState("-6.8211");
  const [centerLng, setCenterLng] = useState("39.2812");
  const [radiusMeters, setRadiusMeters] = useState("1000");
  const [speedLimit, setSpeedLimit] = useState("");
  const [entryAlert, setEntryAlert] = useState(true);
  const [exitAlert, setExitAlert] = useState(true);
  const [color, setColor] = useState("#2563eb");
  const [previewCircleActive, setPreviewCircleActive] = useState(false);

  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const baseTileLayersRef = useRef<L.TileLayer[]>([]);
  const geofenceLayersRef = useRef<Map<string, L.Layer>>(new Map());
  const draftLayersRef = useRef<L.Layer[]>([]);
  const vehicleMarkersRef = useRef<L.Layer[]>([]);
  const drawingPolygonRef = useRef(false);
  const hasFitInitialBoundsRef = useRef(false);

  useEffect(() => {
    drawingPolygonRef.current = drawingPolygon;
  }, [drawingPolygon]);

  const loadData = useCallback(
    async (silent = false) => {
      if (!orgId) return;
      if (!silent) setLoading(true);
      try {
        const [zonesData, visitsData, fleetData] = await Promise.all([
          getGeofences(orgId),
          getGpsGeofenceVisits(orgId, 150),
          getLiveGpsFleet(orgId),
        ]);
        setGeofences(zonesData);
        setVisits(visitsData);
        setLiveVehicles(fleetData);
      } catch {
        toast.error("Failed to load geofences");
      } finally {
        setLoading(false);
      }
    },
    [orgId]
  );

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  // Initialize Map when zones tab is visible
  useEffect(() => {
    if (loading || activeTab !== "zones" || !mapContainerRef.current || mapInstanceRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [-6.369028, 34.888822],
      zoom: 6,
    });

    map.on("click", (e: L.LeafletMouseEvent) => {
      if (drawingPolygonRef.current) {
        setPolygonPoints((prev) => [
          ...prev,
          [Number(e.latlng.lat.toFixed(6)), Number(e.latlng.lng.toFixed(6))],
        ]);
      } else {
        setCenterLat(e.latlng.lat.toFixed(6));
        setCenterLng(e.latlng.lng.toFixed(6));
        setPreviewCircleActive(true);
      }
    });

    mapInstanceRef.current = map;
    setTimeout(() => map.invalidateSize(), 120);
  }, [loading, activeTab]);

  // Clean up map when leaving page or switching away from zones tab
  useEffect(() => {
    if (activeTab !== "zones" && mapInstanceRef.current) {
      mapInstanceRef.current.remove();
      mapInstanceRef.current = null;
      baseTileLayersRef.current = [];
      geofenceLayersRef.current.clear();
      draftLayersRef.current = [];
      vehicleMarkersRef.current = [];
      hasFitInitialBoundsRef.current = false;
    }
  }, [activeTab]);

  useEffect(() => {
    return () => {
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
    };
  }, []);

  // Swap Street vs Satellite Hybrid tile layers
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    baseTileLayersRef.current.forEach((l) => l.remove());
    baseTileLayersRef.current = [];

    if (mapStyle === "satellite") {
      const sat = L.tileLayer(
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
        { attribution: "Tiles &copy; Esri", maxZoom: 19 }
      ).addTo(map);
      const labels = L.tileLayer(
        "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
        { maxZoom: 19, opacity: 0.9 }
      ).addTo(map);
      baseTileLayersRef.current = [sat, labels];
    } else {
      const osm = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        maxZoom: 19,
      }).addTo(map);
      baseTileLayersRef.current = [osm];
    }
  }, [mapStyle, loading, activeTab]);

  // Render live draft polygon OR live draft circle preview
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    draftLayersRef.current.forEach((l) => l.remove());
    draftLayersRef.current = [];

    if (polygonPoints.length > 0) {
      polygonPoints.forEach((pt, idx) => {
        const marker = L.circleMarker(pt, {
          radius: 6,
          fillColor: color || "#10b981",
          color: "#ffffff",
          weight: 2,
          fillOpacity: 1,
        })
          .addTo(map)
          .bindTooltip(`Vertex #${idx + 1}`);
        draftLayersRef.current.push(marker);
      });

      if (polygonPoints.length >= 3) {
        const poly = L.polygon(polygonPoints as L.LatLngExpression[], {
          color: color || "#10b981",
          fillColor: color || "#10b981",
          fillOpacity: 0.25,
          weight: 2.5,
          dashArray: "5 4",
        }).addTo(map);
        draftLayersRef.current.push(poly);
      } else if (polygonPoints.length === 2) {
        const line = L.polyline(polygonPoints as L.LatLngExpression[], {
          color: color || "#10b981",
          weight: 2.5,
          dashArray: "5 4",
        }).addTo(map);
        draftLayersRef.current.push(line);
      }
      return;
    }

    if ((previewCircleActive || (modalOpen && geofenceType === "circle")) && !drawingPolygon) {
      const lat = Number(centerLat);
      const lng = Number(centerLng);
      const rad = Math.max(50, Number(radiusMeters) || 1000);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        const draftCircle = L.circle([lat, lng], {
          radius: rad,
          color: color || "#2563eb",
          fillColor: color || "#2563eb",
          fillOpacity: 0.18,
          weight: 2,
          dashArray: "6 5",
        }).addTo(map);
        const pin = L.circleMarker([lat, lng], {
          radius: 5,
          fillColor: color || "#2563eb",
          color: "#ffffff",
          weight: 2,
          fillOpacity: 1,
        })
          .addTo(map)
          .bindTooltip(`Draft center (${rad >= 1000 ? `${(rad / 1000).toFixed(1)} km` : `${rad} m`})`);
        draftLayersRef.current.push(draftCircle, pin);
      }
    }
  }, [polygonPoints, previewCircleActive, modalOpen, geofenceType, centerLat, centerLng, radiusMeters, color, drawingPolygon]);

  // Render Saved Geofence Shapes (Circles AND Polygons with XSS-safe popups)
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    geofenceLayersRef.current.forEach((layer) => layer.remove());
    geofenceLayersRef.current.clear();

    const bounds = L.latLngBounds([]);
    let count = 0;

    geofences.forEach((g) => {
      const zoneColor = g.active ? g.color || "#2563eb" : "#94a3b8";
      const safeName = escapeHtml(g.name);
      const safeDesc = escapeHtml(g.description || (g.geofence_type === "polygon" ? "Polygon zone" : "Circular zone"));
      const catLabel = escapeHtml(CATEGORY_LABEL_MAP[g.zone_category || "general"] || "General Zone");
      const limitStr = g.speed_limit_kmh ? ` · Max ${Number(g.speed_limit_kmh)} km/h` : "";

      if (g.geofence_type === "polygon" && Array.isArray(g.polygon_coordinates) && g.polygon_coordinates.length >= 3) {
        const poly = L.polygon(g.polygon_coordinates as L.LatLngExpression[], {
          color: zoneColor,
          fillColor: zoneColor,
          fillOpacity: g.active ? 0.25 : 0.08,
          weight: selectedZoneId === g.id ? 3.5 : 2,
        }).addTo(map);
        poly.bindPopup(
          `<div style="min-width:170px">
            <div style="font-weight:700">${safeName} <span style="font-weight:500;color:${g.active ? "#059669" : "#94a3b8"}">(${g.active ? "Active" : "Paused"})</span></div>
            <div style="font-size:11px;color:#64748b">${catLabel} · ${safeDesc}</div>
            <div style="font-size:11px;margin-top:4px">${g.polygon_coordinates.length} vertices${limitStr}</div>
          </div>`
        );
        geofenceLayersRef.current.set(g.id, poly);
        g.polygon_coordinates.forEach((pt) => bounds.extend(pt));
        count++;
      } else if (g.center_latitude != null && g.center_longitude != null) {
        const circle = L.circle([g.center_latitude, g.center_longitude], {
          radius: g.radius_meters || 1000,
          color: zoneColor,
          fillColor: zoneColor,
          fillOpacity: g.active ? 0.25 : 0.08,
          weight: selectedZoneId === g.id ? 3.5 : 2,
        }).addTo(map);
        circle.bindPopup(
          `<div style="min-width:170px">
            <div style="font-weight:700">${safeName} <span style="font-weight:500;color:${g.active ? "#059669" : "#94a3b8"}">(${g.active ? "Active" : "Paused"})</span></div>
            <div style="font-size:11px;color:#64748b">${catLabel} · ${safeDesc}</div>
            <div style="font-size:11px;margin-top:4px">Radius: ${Number(g.radius_meters || 1000)}m${limitStr}</div>
          </div>`
        );
        geofenceLayersRef.current.set(g.id, circle);
        bounds.extend([g.center_latitude, g.center_longitude]);
        count++;
      }
    });

    if (count > 0 && !drawingPolygon && !hasFitInitialBoundsRef.current) {
      map.fitBounds(bounds, { padding: [50, 50], maxZoom: 14 });
      hasFitInitialBoundsRef.current = true;
    }
  }, [geofences, drawingPolygon, selectedZoneId, activeTab]);

  // Render Live Fleet Overlay markers
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    vehicleMarkersRef.current.forEach((m) => m.remove());
    vehicleMarkersRef.current = [];

    if (!showLiveFleet) return;

    liveVehicles.forEach((v) => {
      if (v.latitude == null || v.longitude == null) return;
      const dotColor =
        v.motionStatus === "moving"
          ? "#10b981"
          : v.motionStatus === "idling"
          ? "#f59e0b"
          : v.motionStatus === "stopped"
          ? "#0ea5e9"
          : "#64748b";

      const marker = L.circleMarker([v.latitude, v.longitude], {
        radius: 6,
        fillColor: dotColor,
        color: "#ffffff",
        weight: 2,
        fillOpacity: 0.95,
      }).addTo(map);

      const label = escapeHtml(v.plateNumber || v.name);
      const status = escapeHtml(v.motionStatus.toUpperCase());
      marker.bindTooltip(`${label} · ${Math.round(v.speedKmh)} km/h (${status})`, {
        direction: "top",
        offset: [0, -6],
      });
      vehicleMarkersRef.current.push(marker);
    });
  }, [liveVehicles, showLiveFleet, activeTab]);

  const handleFocusZone = (g: Geofence) => {
    setSelectedZoneId(g.id);
    const map = mapInstanceRef.current;
    const layer = geofenceLayersRef.current.get(g.id);
    if (!map || !layer) return;

    if (g.geofence_type === "polygon" && Array.isArray(g.polygon_coordinates) && g.polygon_coordinates.length >= 3) {
      const b = L.latLngBounds(g.polygon_coordinates as L.LatLngExpression[]);
      map.fitBounds(b, { padding: [60, 60], maxZoom: 15 });
    } else if (g.center_latitude != null && g.center_longitude != null) {
      map.flyTo([g.center_latitude, g.center_longitude], g.radius_meters && g.radius_meters > 2000 ? 12 : 14, {
        duration: 0.6,
      });
    }
    if ("openPopup" in layer && typeof (layer as any).openPopup === "function") {
      (layer as any).openPopup();
    }
  };

  const resetForm = () => {
    setEditingGeofence(null);
    setName("");
    setDescription("");
    setZoneCategory("depot");
    setSpeedLimit("");
    setEntryAlert(true);
    setExitAlert(true);
    setColor("#2563eb");
    setRadiusMeters("1000");
    setPolygonPoints([]);
    setDrawingPolygon(false);
    setPreviewCircleActive(false);
  };

  const handleOpenCreateCircle = () => {
    resetForm();
    setGeofenceType("circle");
    setModalOpen(true);
  };

  const handleOpenEdit = (g: Geofence) => {
    setEditingGeofence(g);
    setName(g.name);
    setDescription(g.description || "");
    setZoneCategory(g.zone_category || "general");
    setGeofenceType(g.geofence_type);
    setCenterLat(g.center_latitude != null ? String(g.center_latitude) : "-6.8211");
    setCenterLng(g.center_longitude != null ? String(g.center_longitude) : "39.2812");
    setRadiusMeters(String(g.radius_meters || 1000));
    setPolygonPoints(Array.isArray(g.polygon_coordinates) ? g.polygon_coordinates : []);
    setSpeedLimit(g.speed_limit_kmh != null ? String(g.speed_limit_kmh) : "");
    setEntryAlert(Boolean(g.entry_alert));
    setExitAlert(Boolean(g.exit_alert));
    setColor(g.color || "#2563eb");
    setDrawingPolygon(false);
    setModalOpen(true);
  };

  const handleToggleActive = async (g: Geofence) => {
    const res = await updateGeofence(g.id, { active: !g.active });
    if (res.success) {
      toast.success(`Geofence '${g.name}' ${!g.active ? "activated" : "paused"}`);
      void loadData(true);
    } else {
      toast.error(res.error || "Failed to update geofence");
    }
  };

  const handleSaveGeofence = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orgId) return;
    if (!name.trim()) {
      toast.error("Please enter a geofence name.");
      return;
    }
    if (geofenceType === "polygon" && polygonPoints.length < 3) {
      toast.error("Please click at least 3 corner points on the map to define a polygon zone.");
      return;
    }

    setSubmitting(true);
    try {
      const centroidLat =
        geofenceType === "polygon"
          ? polygonPoints.reduce((s, p) => s + p[0], 0) / polygonPoints.length
          : Number(centerLat);
      const centroidLng =
        geofenceType === "polygon"
          ? polygonPoints.reduce((s, p) => s + p[1], 0) / polygonPoints.length
          : Number(centerLng);

      if (!Number.isFinite(centroidLat) || !Number.isFinite(centroidLng)) {
        toast.error("Invalid latitude or longitude coordinates.");
        return;
      }

      const payload = {
        name: name.trim(),
        description: description.trim() || null,
        zone_category: zoneCategory,
        geofence_type: geofenceType,
        center_latitude: Number(centroidLat.toFixed(6)),
        center_longitude: Number(centroidLng.toFixed(6)),
        radius_meters: geofenceType === "circle" ? Math.max(50, Number(radiusMeters || 1000)) : null,
        polygon_coordinates: geofenceType === "polygon" ? polygonPoints : null,
        speed_limit_kmh: speedLimit ? Number(speedLimit) : null,
        color,
        entry_alert: entryAlert,
        exit_alert: exitAlert,
      };

      if (editingGeofence) {
        const res = await updateGeofence(editingGeofence.id, payload);
        if (!res.success) throw new Error(res.error || "Failed to update geofence");
        toast.success(`Geofence '${payload.name}' updated!`);
      } else {
        const res = await createGeofence(orgId, {
          ...payload,
          active: true,
        });
        if (!res.success) throw new Error(res.error || "Failed to create geofence");
        toast.success(`${geofenceType === "polygon" ? "Polygon" : "Circular"} geofence perimeter created!`);
      }

      setModalOpen(false);
      resetForm();
      void loadData(true);
    } catch (err: any) {
      toast.error(err.message || "Failed to save geofence");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id: string, zoneName: string) => {
    if (!confirm(`Are you sure you want to remove geofence '${zoneName}'?`)) return;
    try {
      const res = await deleteGeofence(id);
      if (!res.success) throw new Error(res.error || "Failed to delete");
      toast.success("Geofence removed");
      void loadData(true);
    } catch (err: any) {
      toast.error(err.message || "Failed to delete geofence");
    }
  };

  if (loading) return <PageLoader />;

  const activeVisitsCount = visits.filter((v) => !v.exited_at).length;

  return (
    <div className="space-y-4 p-6">
      <GpsNavHeader />

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4">
        <div>
          <div className="flex items-center gap-2">
            <Target className="h-6 w-6 text-primary" />
            <h1 className="text-xl font-bold tracking-tight text-foreground">
              Geofence Perimeters &amp; Dwell-Time Analytics
            </h1>
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">
            Configure depots, ports, border checkpoints, and restricted zones with persistent server-side entry/exit alerts and dwell-time logs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {drawingPolygon ? (
            <>
              <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-1 rounded-md">
                Click map corners ({polygonPoints.length} pts)
              </span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setPolygonPoints((prev) => prev.slice(0, -1))}
                disabled={polygonPoints.length === 0}
                className="gap-1 text-xs"
              >
                <Undo2 className="h-3.5 w-3.5" /> Undo
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setDrawingPolygon(false);
                  setPolygonPoints([]);
                }}
                className="text-xs"
              >
                Cancel
              </Button>
              <Button
                size="sm"
                disabled={polygonPoints.length < 3}
                onClick={() => {
                  setEditingGeofence(null);
                  setGeofenceType("polygon");
                  setModalOpen(true);
                }}
                className="gap-1.5 text-xs bg-emerald-600 hover:bg-emerald-700 text-white"
              >
                <CheckCircle2 className="h-3.5 w-3.5" /> Save Polygon ({polygonPoints.length})
              </Button>
            </>
          ) : (
            <>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void loadData(true)}
                className="gap-1.5 text-xs"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Refresh
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setActiveTab("zones");
                  resetForm();
                  setGeofenceType("polygon");
                  setDrawingPolygon(true);
                  toast.info("Polygon Draw Mode: click 3+ corners on the map, then click 'Save Polygon'.");
                }}
                className="gap-1.5 text-xs"
              >
                <Pentagon className="h-4 w-4 text-emerald-600" />
                Draw Polygon Zone
              </Button>
              <Button size="sm" onClick={handleOpenCreateCircle} className="gap-1.5 text-xs">
                <Circle className="h-4 w-4" />
                Create Circle Zone
              </Button>
            </>
          )}
        </div>
      </div>

      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as "zones" | "visits")} className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList className="bg-muted">
            <TabsTrigger value="zones" className="gap-1.5 text-xs">
              <Target className="h-3.5 w-3.5" />
              Perimeters &amp; Live Map ({geofences.length})
            </TabsTrigger>
            <TabsTrigger value="visits" className="gap-1.5 text-xs">
              <Clock className="h-3.5 w-3.5" />
              Dwell-Time Visits ({visits.length}
              {activeVisitsCount > 0 ? ` · ${activeVisitsCount} inside` : ""})
            </TabsTrigger>
          </TabsList>

          {activeTab === "zones" && (
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant={showLiveFleet ? "default" : "outline"}
                onClick={() => setShowLiveFleet((prev) => !prev)}
                className="h-8 gap-1.5 text-xs"
              >
                <Truck className="h-3.5 w-3.5" />
                Fleet Overlay ({liveVehicles.filter((v) => v.latitude != null).length})
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setMapStyle((s) => (s === "street" ? "satellite" : "street"))}
                className="h-8 gap-1.5 text-xs"
              >
                <Layers className="h-3.5 w-3.5" />
                {mapStyle === "street" ? "Satellite Hybrid" : "Street Map"}
              </Button>
            </div>
          )}
        </div>

        {/* Tab 1: Interactive Map & Geofence List */}
        <TabsContent value="zones">
          <div className="grid gap-4 lg:grid-cols-3">
            {/* Left: Map */}
            <div className="lg:col-span-2 rounded-xl border border-border bg-card overflow-hidden shadow-sm h-[540px] relative">
              <div ref={mapContainerRef} className="h-full w-full" />
              {previewCircleActive && !modalOpen && !drawingPolygon && (
                <div className="absolute bottom-3 left-3 z-[400] flex items-center gap-2 rounded-lg border border-border bg-card/95 backdrop-blur px-3 py-2 shadow-md text-xs">
                  <MapPin className="h-3.5 w-3.5 text-primary" />
                  <span className="font-mono">
                    {centerLat}, {centerLng}
                  </span>
                  <Button
                    size="sm"
                    className="h-6 text-[11px] px-2"
                    onClick={() => {
                      setEditingGeofence(null);
                      setGeofenceType("circle");
                      setModalOpen(true);
                    }}
                  >
                    Create Here
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 text-[11px] px-1.5"
                    onClick={() => setPreviewCircleActive(false)}
                  >
                    Clear
                  </Button>
                </div>
              )}
            </div>

            {/* Right: Geofence List */}
            <div className="rounded-xl border border-border bg-card p-4 shadow-sm flex flex-col h-[540px]">
              <div className="flex items-center justify-between pb-3 border-b border-border mb-3">
                <h3 className="font-semibold text-sm text-foreground">
                  Configured Perimeters ({geofences.length})
                </h3>
                <span className="text-[11px] text-muted-foreground">Click row to focus</span>
              </div>

              <div className="space-y-2 overflow-y-auto flex-1 pr-1">
                {geofences.length === 0 ? (
                  <div className="py-12 text-center text-xs text-muted-foreground italic">
                    No geofence perimeters configured. Click &quot;Create Circle Zone&quot; or &quot;Draw Polygon Zone&quot; to define depots, ports, or restricted zones.
                  </div>
                ) : (
                  geofences.map((g) => (
                    <div
                      key={g.id}
                      onClick={() => handleFocusZone(g)}
                      className={`p-3 rounded-lg border cursor-pointer transition-colors flex items-center justify-between gap-2 ${
                        selectedZoneId === g.id
                          ? "border-primary bg-primary/[0.04]"
                          : "border-border bg-background/80 hover:bg-background"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span
                            className="h-2.5 w-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: g.color || "#2563eb" }}
                          />
                          <span className="font-semibold text-xs text-foreground truncate">{g.name}</span>
                          <span className="px-1.5 py-0.2 rounded bg-muted text-muted-foreground text-[9.5px] font-medium shrink-0">
                            {CATEGORY_LABEL_MAP[g.zone_category || "general"] || "General"}
                          </span>
                        </div>
                        <p className="text-[11px] text-muted-foreground truncate mt-0.5">
                          {g.description || (g.geofence_type === "polygon" ? "Polygon zone" : "Circular zone")}
                        </p>
                        <div className="flex flex-wrap items-center gap-2 mt-1 text-[10px] text-muted-foreground">
                          <span>
                            {g.geofence_type === "polygon"
                              ? `Polygon (${g.polygon_coordinates?.length || 0} pts)`
                              : `Radius: ${g.radius_meters || 1000}m`}
                          </span>
                          {g.speed_limit_kmh && (
                            <span className="font-semibold text-amber-600">
                              Limit: {g.speed_limit_kmh} km/h
                            </span>
                          )}
                          <span>
                            {g.entry_alert ? "Entry" : ""}
                            {g.entry_alert && g.exit_alert ? "/" : ""}
                            {g.exit_alert ? "Exit" : ""}
                          </span>
                          {!g.active && <span className="text-rose-500 font-semibold">Paused</span>}
                        </div>
                      </div>

                      <div
                        className="flex items-center gap-0.5 shrink-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Button
                          size="sm"
                          variant="ghost"
                          title="Edit Geofence"
                          className="h-7 w-7 p-0 text-muted-foreground hover:text-primary"
                          onClick={() => handleOpenEdit(g)}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          title={g.active ? "Pause Geofence" : "Activate Geofence"}
                          className={`h-7 w-7 p-0 ${g.active ? "text-emerald-600" : "text-muted-foreground"}`}
                          onClick={() => void handleToggleActive(g)}
                        >
                          <Power className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          title="Delete Geofence"
                          className="h-7 w-7 p-0 text-muted-foreground hover:text-rose-600"
                          onClick={() => void handleDelete(g.id, g.name)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </TabsContent>

        {/* Tab 2: Dwell-Time Visits */}
        <TabsContent value="visits">
          {visits.length === 0 ? (
            <EmptyState
              icon={<Clock className="h-6 w-6 text-muted-foreground" />}
              title="No geofence visits recorded yet"
              description="Once live trackers enter and exit your configured zones, entry/exit timestamps and depot/border dwell times will appear automatically here."
            />
          ) : (
            <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border bg-muted/40 text-muted-foreground uppercase text-[10.5px]">
                    <tr>
                      <th className="py-3 px-4 font-semibold">Vehicle</th>
                      <th className="py-3 px-4 font-semibold">Geofence Zone</th>
                      <th className="py-3 px-4 font-semibold">Entered At</th>
                      <th className="py-3 px-4 font-semibold">Exited At</th>
                      <th className="py-3 px-4 font-semibold text-right">Dwell Duration</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {visits.map((v) => {
                      const liveMinutes =
                        v.dwell_minutes != null
                          ? Math.round(v.dwell_minutes)
                          : Math.max(1, Math.round((Date.now() - new Date(v.entered_at).getTime()) / 60000));
                      const hrs = Math.floor(liveMinutes / 60);
                      const mins = liveMinutes % 60;
                      const dwellText = hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`;

                      return (
                        <tr key={v.id} className="hover:bg-muted/20">
                          <td className="py-3 px-4 font-mono font-bold text-foreground">
                            {v.vehicle?.plate_number || v.vehicle?.name || "Vehicle"}
                          </td>
                          <td className="py-3 px-4 font-medium text-foreground">{v.geofence_name}</td>
                          <td className="py-3 px-4 font-mono text-[11px] text-muted-foreground">
                            {formatDate(v.entered_at)}{" "}
                            {new Date(v.entered_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                          </td>
                          <td className="py-3 px-4 font-mono text-[11px]">
                            {v.exited_at ? (
                              <span className="text-muted-foreground">
                                {formatDate(v.exited_at)}{" "}
                                {new Date(v.exited_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 border border-emerald-500/20 text-[10px] font-semibold">
                                CURRENTLY INSIDE
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-mono font-semibold text-foreground">
                            {dwellText}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* Create / Edit Modal */}
      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Target className="h-5 w-5 text-primary" />
              {editingGeofence ? `Edit Geofence — ${editingGeofence.name}` : "Define New Geofence Perimeter"}
            </DialogTitle>
            <DialogDescription>
              Configure automated server-side entry/exit alerts, dwell-time tracking, and optional inside-zone speed limits.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSaveGeofence} className="space-y-3 py-2 text-xs">
            <div className="grid grid-cols-3 gap-2">
              <div className="col-span-2">
                <Label className="text-xs">Geofence Name *</Label>
                <Input
                  required
                  placeholder="e.g. Dar Port Gate 5, Dodoma Depot"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="mt-1"
                />
              </div>
              <div>
                <Label className="text-xs">Category</Label>
                <Select value={zoneCategory} onValueChange={setZoneCategory}>
                  <SelectTrigger className="mt-1 h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ZONE_CATEGORIES.map((c) => (
                      <SelectItem key={c.value} value={c.value}>
                        {c.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div>
              <Label className="text-xs">Description</Label>
              <Input
                placeholder="Optional notes or facility address"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="mt-1"
              />
            </div>

            {geofenceType === "polygon" ? (
              <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3 space-y-1">
                <div className="font-semibold text-emerald-700 dark:text-emerald-400">
                  Polygon Shape Ready ({polygonPoints.length} vertices mapped)
                </div>
                <div className="text-[11px] text-muted-foreground">
                  Set an optional inside-zone speed limit, color, and entry/exit alerts below.
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label className="text-xs">Center Latitude *</Label>
                  <Input
                    required
                    value={centerLat}
                    onChange={(e) => setCenterLat(e.target.value)}
                    className="mt-1 font-mono text-xs"
                  />
                </div>
                <div>
                  <Label className="text-xs">Center Longitude *</Label>
                  <Input
                    required
                    value={centerLng}
                    onChange={(e) => setCenterLng(e.target.value)}
                    className="mt-1 font-mono text-xs"
                  />
                </div>
              </div>
            )}

            <div className="grid grid-cols-3 gap-2">
              {geofenceType === "circle" && (
                <div>
                  <Label className="text-xs">Radius (m) *</Label>
                  <Input
                    type="number"
                    min={50}
                    required
                    value={radiusMeters}
                    onChange={(e) => setRadiusMeters(e.target.value)}
                    className="mt-1 text-xs font-mono"
                  />
                  <div className="flex gap-1 mt-1">
                    {["250", "500", "1000", "2000"].map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => setRadiusMeters(r)}
                        className="px-1 py-0.5 rounded bg-muted text-[9.5px] hover:bg-muted/80 text-muted-foreground"
                      >
                        {Number(r) >= 1000 ? `${Number(r) / 1000}k` : r}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className={geofenceType === "polygon" ? "col-span-2" : ""}>
                <Label className="text-xs">Speed Limit (km/h)</Label>
                <Input
                  type="number"
                  placeholder="e.g. 25"
                  value={speedLimit}
                  onChange={(e) => setSpeedLimit(e.target.value)}
                  className="mt-1 text-xs font-mono"
                />
              </div>

              <div>
                <Label className="text-xs">Zone Color</Label>
                <Input
                  type="color"
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                  className="mt-1 h-9 p-1 cursor-pointer"
                />
              </div>
            </div>

            <div className="flex items-center gap-4 pt-2">
              <label className="flex items-center gap-2 cursor-pointer">
                <Checkbox checked={entryAlert} onCheckedChange={(c) => setEntryAlert(Boolean(c))} />
                <span>Alert on Entry</span>
              </label>

              <label className="flex items-center gap-2 cursor-pointer">
                <Checkbox checked={exitAlert} onCheckedChange={(c) => setExitAlert(Boolean(c))} />
                <span>Alert on Exit</span>
              </label>
            </div>

            <DialogFooter className="pt-3">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setModalOpen(false);
                  if (editingGeofence) resetForm();
                }}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting ? "Saving..." : editingGeofence ? "Update Geofence" : "Save Geofence"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
