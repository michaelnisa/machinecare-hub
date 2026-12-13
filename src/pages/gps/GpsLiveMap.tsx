import { useEffect, useRef, useState, useMemo } from "react";
import { Link, useSearchParams } from "react-router-dom";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  getLiveGpsFleet,
  getRecentVehicleTrail,
  getGeofences,
  dispatchVehicleCommand,
  toggleVehicleEngineImmobilizer,
  getVehicleCommands,
  cancelGpsCommand,
  createGpsShareLink,
  listGpsShareLinks,
  revokeGpsShareLink,
  reverseGeocodeCoords,
  getTraccarBridgeHealth,
  escapeHtml,
  type LiveTrackedVehicle,
  type Geofence,
  type GpsCommandRecord,
  type GpsShareLink,
  type GpsBridgeHealth,
} from "@/services/gpsService";
import { GpsNavHeader } from "./GpsNavHeader";
import { formatNumber } from "@/lib/format";
import { toast } from "sonner";
import {
  Truck,
  Search,
  RefreshCw,
  Navigation,
  History,
  BatteryCharging,
  AlertTriangle,
  Radio,
  ExternalLink,
  Zap,
  ZapOff,
  Power,
  PowerOff,
  X,
  Gauge,
  Layers,
  LocateFixed,
  Share2,
  Copy,
  Check,
  MessageSquare,
  MapPin,
  Target,
  Satellite,
  Fuel,
  Thermometer,
  Clock,
  Trash2,
  Send,
} from "lucide-react";

export type GpsMarkerStatus = "moving" | "idling" | "stopped" | "offline";

function createGpsVehicleIcon(
  status: GpsMarkerStatus,
  heading: number = 0,
  speed: number = 0,
  plate: string = "",
  isFollowed: boolean = false
) {
  const bgColors: Record<GpsMarkerStatus, string> = {
    moving: "bg-emerald-600 border-white",
    idling: "bg-amber-500 border-white",
    stopped: "bg-sky-600 border-white",
    offline: "bg-slate-500 border-slate-300",
  };

  const isMoving = status === "moving";

  const html = `
    <div class="relative flex flex-col items-center group cursor-pointer" style="transform: translate(-50%, -50%);">
      <!-- Follow Glow Effect -->
      ${
        isFollowed
          ? `<span class="absolute -inset-2.5 rounded-full bg-emerald-400 animate-ping opacity-60"></span>
             <span class="absolute -inset-3.5 rounded-full border-2 border-emerald-400 animate-pulse"></span>`
          : ""
      }
      
      <!-- Directional Marker Circle with Heading Arrow -->
      <div class="relative flex h-8 w-8 items-center justify-center rounded-full ${bgColors[status]} text-white shadow-xl border-2 transition-transform duration-300">
        ${
          isMoving
            ? `
          <!-- Rotating Heading Arrow -->
          <div style="transform: rotate(${heading || 0}deg);" class="flex items-center justify-center transition-transform duration-300">
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
              <path d="M12 2L19 21L12 17L5 21L12 2Z" />
            </svg>
          </div>
        `
            : `
          <!-- Vehicle Icon -->
          <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/>
            <path d="M15 18H9"/>
            <path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14"/>
            <circle cx="17" cy="18" r="2"/>
            <circle cx="7" cy="18" r="2"/>
          </svg>
        `
        }
      </div>

      <!-- Attached High-Contrast Vehicle Label & Speed Pill -->
      <div class="mt-1 flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-slate-950/95 text-white text-[10px] font-mono font-bold shadow-xl border border-white/20 whitespace-nowrap pointer-events-none">
        <span>${escapeHtml(plate)}</span>
        ${isMoving ? `<span class="text-emerald-400 font-extrabold">• ${Math.round(speed)}km/h</span>` : ""}
      </div>
    </div>
  `;

  return L.divIcon({
    html,
    className: "custom-leaflet-gps-marker",
    iconSize: [80, 50],
    iconAnchor: [40, 20],
    popupAnchor: [0, -22],
  });
}

export default function GpsLiveMap() {
  const { organisation, profile, role, isPlatformAdmin } = useAuth();
  const [searchParams] = useSearchParams();
  const orgId = organisation?.id || profile?.organisation_id || "";
  const canControlRelay = isPlatformAdmin || ["owner", "admin", "manager"].includes(String(role || "").toLowerCase());
  const [vehicles, setVehicles] = useState<LiveTrackedVehicle[]>([]);
  const [geofences, setGeofences] = useState<Geofence[]>([]);
  const [showGeofences, setShowGeofences] = useState(true);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | GpsMarkerStatus>("all");
  const [selectedVehicle, setSelectedVehicle] = useState<LiveTrackedVehicle | null>(null);
  const [selectedAddress, setSelectedAddress] = useState<string | null>(null);
  const [selectedCommands, setSelectedCommands] = useState<GpsCommandRecord[]>([]);
  const [followingVehicleId, setFollowingVehicleId] = useState<string | null>(null);
  const [mapLayer, setMapLayer] = useState<"streets" | "satellite">("streets");
  const [realtimeConnected, setRealtimeConnected] = useState(false);
  const [bridgeHealth, setBridgeHealth] = useState<GpsBridgeHealth | null>(null);

  // Secure Expiring Share Link Dialog State
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [shareVehicle, setShareVehicle] = useState<LiveTrackedVehicle | null>(null);
  const [shareExpiryHours, setShareExpiryHours] = useState<number>(24);
  const [shareLabel, setShareLabel] = useState("");
  const [shareRecipient, setShareRecipient] = useState("");
  const [shareLinks, setShareLinks] = useState<GpsShareLink[]>([]);
  const [activeShareToken, setActiveShareToken] = useState<string | null>(null);
  const [creatingShare, setCreatingShare] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const markersRef = useRef<Map<string, L.Marker>>(new Map());
  const geofenceLayersRef = useRef<L.Layer[]>([]);
  const trailPolylineRef = useRef<L.Polyline | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const labelOverlayRef = useRef<L.TileLayer | null>(null);
  const followingVehicleIdRef = useRef<string | null>(null);
  const selectedVehicleRef = useRef<LiveTrackedVehicle | null>(null);
  const initialFitDoneRef = useRef(false);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastQuerySelectedRef = useRef<string | null>(null);

  useEffect(() => {
    followingVehicleIdRef.current = followingVehicleId;
  }, [followingVehicleId]);

  useEffect(() => {
    selectedVehicleRef.current = selectedVehicle;
  }, [selectedVehicle]);

  const loadLiveFleet = async () => {
    if (!orgId) return;
    try {
      const [data, zones] = await Promise.all([
        getLiveGpsFleet(orgId),
        getGeofences(orgId),
      ]);
      setVehicles(data);
      setGeofences(zones.filter((z) => z.active));

      const querySelected = searchParams.get("selected");
      if (querySelected && lastQuerySelectedRef.current !== querySelected) {
        const match = data.find((v) => v.vehicleId === querySelected);
        if (match) {
          lastQuerySelectedRef.current = querySelected;
          setSelectedVehicle(match);
          void loadAndDrawTrail(match.vehicleId);
          if (match.latitude != null && match.longitude != null && mapInstanceRef.current) {
            mapInstanceRef.current.flyTo([Number(match.latitude), Number(match.longitude)], 15, { duration: 1.0 });
          }
          return;
        }
      }

      const activeFollowId = followingVehicleIdRef.current;
      const activeSelected = selectedVehicleRef.current;
      if (activeFollowId) {
        const updated = data.find((v) => v.vehicleId === activeFollowId);
        if (updated) setSelectedVehicle(updated);
      } else if (activeSelected) {
        const updated = data.find((v) => v.vehicleId === activeSelected.vehicleId);
        if (updated) setSelectedVehicle(updated);
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to load live GPS fleet");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    if (!orgId) return;
    void loadLiveFleet();
    void getTraccarBridgeHealth().then(setBridgeHealth);
    const interval = setInterval(() => void loadLiveFleet(), 15000);
    const healthInterval = setInterval(() => void getTraccarBridgeHealth().then(setBridgeHealth), 60000);

    const scheduleRefresh = () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = setTimeout(() => void loadLiveFleet(), 600);
    };

    const channel = supabase
      .channel(`gps-live-map-${orgId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "latest_vehicle_positions", filter: `organisation_id=eq.${orgId}` },
        () => scheduleRefresh()
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "gps_commands", filter: `organisation_id=eq.${orgId}` },
        () => {
          const currentSelected = selectedVehicleRef.current;
          if (currentSelected) {
            void getVehicleCommands(orgId, currentSelected.vehicleId, 5).then(setSelectedCommands);
          }
        }
      )
      .subscribe((status) => {
        setRealtimeConnected(status === "SUBSCRIBED");
      });

    return () => {
      clearInterval(interval);
      clearInterval(healthInterval);
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      supabase.removeChannel(channel);
    };
  }, [orgId]);

  // React to `?selected=` URL parameter changes even when already mounted
  useEffect(() => {
    const querySelected = searchParams.get("selected");
    if (!querySelected || vehicles.length === 0 || lastQuerySelectedRef.current === querySelected) return;
    const match = vehicles.find((v) => v.vehicleId === querySelected);
    if (match) {
      lastQuerySelectedRef.current = querySelected;
      focusVehicle(match, true);
    }
  }, [searchParams, vehicles]);

  // Reverse-geocode selected vehicle + load recent 2-way Traccar commands
  useEffect(() => {
    if (!selectedVehicle) {
      setSelectedAddress(null);
      setSelectedCommands([]);
      return;
    }
    if (orgId) {
      void getVehicleCommands(orgId, selectedVehicle.vehicleId, 5).then(setSelectedCommands);
    }
    if (selectedVehicle.address) {
      setSelectedAddress(selectedVehicle.address);
    } else if (selectedVehicle.latitude != null && selectedVehicle.longitude != null) {
      void reverseGeocodeCoords(selectedVehicle.latitude, selectedVehicle.longitude).then((addr) => {
        if (addr) setSelectedAddress(addr);
      });
    } else {
      setSelectedAddress(null);
    }
  }, [selectedVehicle?.vehicleId, selectedVehicle?.latitude, selectedVehicle?.longitude, orgId]);

  // Render Active Geofence Overlays (Circles + Polygons) on Live Map
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    geofenceLayersRef.current.forEach((l) => l.remove());
    geofenceLayersRef.current = [];

    if (!showGeofences) return;

    geofences.forEach((g) => {
      const color = g.color || "#2563eb";
      if (g.geofence_type === "polygon" && Array.isArray(g.polygon_coordinates) && g.polygon_coordinates.length >= 3) {
        const poly = L.polygon(g.polygon_coordinates as L.LatLngExpression[], {
          color,
          fillColor: color,
          fillOpacity: 0.14,
          weight: 2,
          dashArray: "6 4",
        })
          .addTo(map)
          .bindTooltip(`${g.name}${g.speed_limit_kmh ? ` (Max ${g.speed_limit_kmh} km/h)` : ""}`);
        geofenceLayersRef.current.push(poly);
      } else if (g.center_latitude != null && g.center_longitude != null) {
        const circle = L.circle([Number(g.center_latitude), Number(g.center_longitude)], {
          radius: Number(g.radius_meters || 500),
          color,
          fillColor: color,
          fillOpacity: 0.14,
          weight: 2,
          dashArray: "6 4",
        })
          .addTo(map)
          .bindTooltip(`${g.name}${g.speed_limit_kmh ? ` (Max ${g.speed_limit_kmh} km/h)` : ""}`);
        geofenceLayersRef.current.push(circle);
      }
    });
  }, [geofences, showGeofences]);

  // Initialize Map
  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [-6.369028, 34.888822],
      zoom: 6,
      zoomControl: false,
    });

    L.control.zoom({ position: "topright" }).addTo(map);

    tileLayerRef.current = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      maxZoom: 19,
    }).addTo(map);

    mapInstanceRef.current = map;

    return () => {
      map.remove();
      mapInstanceRef.current = null;
    };
  }, []);

  // Map Layer Switcher (with Hybrid Road & Place Labels on Satellite!)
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
        {
          attribution: "Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics",
          maxZoom: 19,
        }
      ).addTo(map);
      labelOverlayRef.current = L.tileLayer(
        "https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
        { maxZoom: 19, opacity: 0.9 }
      ).addTo(map);
    } else {
      tileLayerRef.current = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "&copy; OpenStreetMap contributors",
        maxZoom: 19,
      }).addTo(map);
    }
  };

  const fitEntireFleet = () => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const bounds = L.latLngBounds([]);
    let count = 0;
    vehicles.forEach((v) => {
      if (v.latitude != null && v.longitude != null && !(v.latitude === 0 && v.longitude === 0)) {
        bounds.extend([Number(v.latitude), Number(v.longitude)]);
        count++;
      }
    });
    if (count > 0 && bounds.isValid()) {
      setFollowingVehicleId(null);
      map.fitBounds(bounds, { padding: [50, 50], maxZoom: 14 });
    }
  };

  // Draw Vehicle Recent Trail
  const loadAndDrawTrail = async (vehicleId: string) => {
    const map = mapInstanceRef.current;
    if (!map) return;

    if (trailPolylineRef.current) {
      map.removeLayer(trailPolylineRef.current);
      trailPolylineRef.current = null;
    }

    const coords = await getRecentVehicleTrail(vehicleId, 60);
    if (coords.length > 1 && mapInstanceRef.current) {
      trailPolylineRef.current = L.polyline(coords, {
        color: "#059669",
        weight: 4,
        opacity: 0.85,
        lineJoin: "round",
      }).addTo(mapInstanceRef.current);
    }
  };

  // Update Markers IN-PLACE (zero destroy/recreate flicker & preserves open popups!)
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    const bounds = L.latLngBounds([]);
    let validGpsCount = 0;
    const activeIds = new Set<string>();

    vehicles.forEach((v) => {
      if (v.latitude == null || v.longitude == null) return;
      const lat = Number(v.latitude);
      const lng = Number(v.longitude);
      if (isNaN(lat) || isNaN(lng) || (lat === 0 && lng === 0)) return;

      activeIds.add(v.vehicleId);
      validGpsCount++;
      bounds.extend([lat, lng]);

      const isFollowed = followingVehicleId === v.vehicleId;
      const icon = createGpsVehicleIcon(
        v.motionStatus,
        v.heading,
        v.speedKmh,
        v.plateNumber || v.name,
        isFollowed
      );

      const safePlate = escapeHtml(v.plateNumber || v.name);
      const lastSeen = v.recordedAt
        ? new Date(v.recordedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })
        : "Recently";

      const popupHtml = `
        <div style="font-family: inherit; min-width: 220px; padding: 2px;">
          <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #e5e7eb; padding-bottom: 6px; margin-bottom: 6px;">
            <strong style="font-size: 14px; color: #111827; letter-spacing: 0.5px;">${safePlate}</strong>
            <span style="font-size: 10px; font-weight: 700; text-transform: uppercase; padding: 2px 6px; border-radius: 9999px; background: ${
              v.motionStatus === "moving"
                ? "#d1fae5; color: #065f46"
                : v.motionStatus === "idling"
                ? "#fef3c7; color: #92400e"
                : v.motionStatus === "offline"
                ? "#fee2e2; color: #991b1b"
                : "#e0f2fe; color: #075985"
            };">
              ${escapeHtml(v.motionStatus)}
            </span>
          </div>
          <div style="font-size: 11px; color: #4b5563; line-height: 1.5; margin-bottom: 8px;">
            <div><strong>Speed:</strong> ${Math.round(v.speedKmh)} km/h · <strong>Heading:</strong> ${Math.round(v.heading)}°</div>
            <div><strong>Ignition:</strong> ${v.ignition ? "ON" : "OFF"} · <strong>Sats:</strong> ${v.satelliteCount || 0}</div>
            <div><strong>Odometer:</strong> ${v.currentOdometerKm != null ? formatNumber(v.currentOdometerKm) + " km" : "—"}</div>
            ${v.externalVoltageV != null ? `<div><strong>Vehicle Power:</strong> ${v.externalVoltageV.toFixed(1)}V${v.internalBatteryV != null ? ` · <strong>Backup:</strong> ${v.internalBatteryV.toFixed(2)}V` : ""}</div>` : v.batteryVoltage ? `<div><strong>Power:</strong> ${v.batteryVoltage}V</div>` : ""}
            ${v.deviceImei ? `<div style="font-family:monospace;font-size:10px;"><strong>IMEI:</strong> ${escapeHtml(v.deviceImei)}</div>` : ""}
            <div style="color: #9ca3af; font-size: 10px; margin-top: 4px;">Last fix: ${escapeHtml(lastSeen)}</div>
          </div>
          <div style="display: flex; align-items: center; justify-content: space-between; gap: 6px; border-top: 1px solid #f3f4f6; padding-top: 6px;">
            <a href="/gps/replay?vehicleId=${encodeURIComponent(v.vehicleId)}" style="font-size: 11px; color: #16a34a; text-decoration: none; font-weight: 600;">Replay Route ↺</a>
            <span style="color: #d1d5db;">•</span>
            <a href="https://maps.google.com/?q=${lat},${lng}" target="_blank" rel="noreferrer" style="font-size: 11px; color: #4b5563; text-decoration: none;">Maps ↗</a>
          </div>
        </div>
      `;

      const existing = markersRef.current.get(v.vehicleId);
      if (existing) {
        existing.setLatLng([lat, lng]);
        existing.setIcon(icon);
        existing.setPopupContent(popupHtml);
      } else {
        const marker = L.marker([lat, lng], { icon }).addTo(map);
        marker.bindPopup(popupHtml);
        marker.on("click", () => {
          setSelectedVehicle(v);
          void loadAndDrawTrail(v.vehicleId);
        });
        markersRef.current.set(v.vehicleId, marker);
      }
    });

    // Remove markers for vehicles no longer present
    for (const [vid, marker] of markersRef.current.entries()) {
      if (!activeIds.has(vid)) {
        marker.remove();
        markersRef.current.delete(vid);
      }
    }

    // Handle Follow / Chase Mode auto-glide + live trail append
    if (followingVehicleId) {
      const followed = vehicles.find((v) => v.vehicleId === followingVehicleId);
      if (followed?.latitude != null && followed?.longitude != null) {
        const pt: [number, number] = [Number(followed.latitude), Number(followed.longitude)];
        map.panTo(pt, { animate: true, duration: 0.9 });
        if (trailPolylineRef.current) {
          const pts = trailPolylineRef.current.getLatLngs() as L.LatLng[];
          const last = pts[pts.length - 1];
          if (!last || Math.abs(last.lat - pt[0]) > 0.00005 || Math.abs(last.lng - pt[1]) > 0.00005) {
            trailPolylineRef.current.addLatLng(pt);
          }
        }
      }
    } else if (!initialFitDoneRef.current && validGpsCount > 0 && bounds.isValid() && !selectedVehicle) {
      initialFitDoneRef.current = true;
      map.fitBounds(bounds, { padding: [50, 50], maxZoom: 14 });
    }
  }, [vehicles, followingVehicleId]);

  const filteredVehicles = useMemo(() => {
    return vehicles.filter((v) => {
      const plate = (v.plateNumber || v.name || "").toLowerCase();
      const matchesSearch = plate.includes(search.toLowerCase());
      if (!matchesSearch) return false;
      if (statusFilter === "all") return true;
      return v.motionStatus === statusFilter;
    });
  }, [vehicles, search, statusFilter]);

  const stats = useMemo(() => {
    let moving = 0;
    let idling = 0;
    let stopped = 0;
    let offline = 0;

    vehicles.forEach((v) => {
      if (v.motionStatus === "moving") moving++;
      else if (v.motionStatus === "idling") idling++;
      else if (v.motionStatus === "stopped") stopped++;
      else offline++;
    });

    return { total: vehicles.length, moving, idling, stopped, offline };
  }, [vehicles]);

  const [immobilizing, setImmobilizing] = useState(false);

  const handleToggleImmobilizer = async (v: LiveTrackedVehicle) => {
    const isCut = Boolean(v.engineImmobilized);
    const action = isCut ? "restore engine ignition" : "remotely cut the engine";
    const speedWarn =
      !isCut && v.speedKmh > 10
        ? `\n\nSAFETY GUARD: Vehicle is moving at ${v.speedKmh} km/h (>10 km/h). The command will be safely queued and executed automatically once speed drops below 10 km/h.`
        : "";
    if (!window.confirm(`Are you sure you want to ${action} for vehicle ${v.plateNumber || v.name}?${speedWarn}`)) {
      return;
    }
    setImmobilizing(true);
    try {
      const res = await toggleVehicleEngineImmobilizer(v.vehicleId, !isCut);
      if (res.success) {
        if (res.deferred) {
          toast.warning(res.message || "Engine cut deferred by highway speed safety guard (>10 km/h).");
        } else {
          toast.success(
            res.message ||
              (isCut
                ? "Engine restore command dispatched to Traccar."
                : "Engine cut command dispatched to Traccar.")
          );
        }
        await loadLiveFleet();
        if (orgId) {
          const cmds = await getVehicleCommands(orgId, v.vehicleId, 5);
          setSelectedCommands(cmds);
        }
      } else {
        toast.error(res.error || "Failed to execute immobilizer command");
      }
    } catch {
      toast.error("Execution failed");
    } finally {
      setImmobilizing(false);
    }
  };

  const handlePingNow = async (v: LiveTrackedVehicle) => {
    setImmobilizing(true);
    try {
      const res = await dispatchVehicleCommand(v.vehicleId, "positionSingle");
      if (res.success) {
        toast.success(res.message || "Live position poll sent to tracker via Traccar.");
        if (orgId) {
          const cmds = await getVehicleCommands(orgId, v.vehicleId, 5);
          setSelectedCommands(cmds);
        }
      } else {
        toast.error(res.error || "Failed to send ping command");
      }
    } finally {
      setImmobilizing(false);
    }
  };

  const handleCancelCmd = async (cmdId: string) => {
    const res = await cancelGpsCommand(cmdId);
    if (res.success && orgId && selectedVehicle) {
      toast.info("Pending hardware command cancelled.");
      const cmds = await getVehicleCommands(orgId, selectedVehicle.vehicleId, 5);
      setSelectedCommands(cmds);
    } else if (res.error) {
      toast.error(res.error);
    }
  };

  const focusVehicle = (v: LiveTrackedVehicle, zoomIn = false) => {
    setSelectedVehicle(v);
    loadAndDrawTrail(v.vehicleId);
    if (!v.latitude || !v.longitude || !mapInstanceRef.current) return;
    mapInstanceRef.current.flyTo([Number(v.latitude), Number(v.longitude)], zoomIn ? 16 : 15, { duration: 1.2 });
    const marker = markersRef.current.get(v.vehicleId);
    if (marker) marker.openPopup();
  };

  const toggleFollow = (v: LiveTrackedVehicle) => {
    if (followingVehicleId === v.vehicleId) {
      setFollowingVehicleId(null);
      toast.info("Auto-follow released (Free camera roam)");
    } else {
      setFollowingVehicleId(v.vehicleId);
      setSelectedVehicle(v);
      focusVehicle(v, true);
      toast.success(`Chase Mode: Following ${v.plateNumber || v.name} live!`);
    }
  };

  const handleOpenShare = async (v: LiveTrackedVehicle) => {
    setShareVehicle(v);
    setCopiedLink(false);
    setShareLabel("");
    setShareRecipient("");
    setShareExpiryHours(24);
    setActiveShareToken(null);
    setShareModalOpen(true);
    if (orgId) {
      const existing = await listGpsShareLinks(orgId, v.vehicleId);
      setShareLinks(existing);
      const firstActive = existing.find(
        (l) => !l.revoked_at && new Date(l.expires_at).getTime() > Date.now()
      );
      if (firstActive) setActiveShareToken(firstActive.token);
    }
  };

  const handleCreateSecureShareLink = async () => {
    if (!orgId || !shareVehicle) return;
    setCreatingShare(true);
    try {
      const res = await createGpsShareLink(orgId, shareVehicle.vehicleId, {
        expiresInHours: shareExpiryHours,
        label: shareLabel || `${shareVehicle.plateNumber || shareVehicle.name} Live Tracking`,
        recipientName: shareRecipient,
        createdByName: profile?.full_name || "Fleet Controller",
      });
      if (!res.success || !res.link) {
        toast.error(res.error || "Failed to create secure tracking link");
        return;
      }
      setActiveShareToken(res.link.token);
      setShareLinks((prev) => [res.link!, ...prev]);
      toast.success("Secure expiring customer tracking link created!");
    } finally {
      setCreatingShare(false);
    }
  };

  const handleRevokeShare = async (linkId: string) => {
    const res = await revokeGpsShareLink(linkId);
    if (res.success && orgId && shareVehicle) {
      toast.info("Tracking link revoked.");
      const updated = await listGpsShareLinks(orgId, shareVehicle.vehicleId);
      setShareLinks(updated);
      const stillActive = updated.find(
        (l) => !l.revoked_at && new Date(l.expires_at).getTime() > Date.now()
      );
      setActiveShareToken(stillActive?.token || null);
    }
  };

  const shareUrl = activeShareToken
    ? `${window.location.origin}/track/${activeShareToken}`
    : "";

  const handleCopyShareLink = () => {
    if (!shareUrl) return;
    navigator.clipboard.writeText(shareUrl);
    setCopiedLink(true);
    toast.success("Secure live tracking link copied!");
    setTimeout(() => setCopiedLink(false), 3000);
  };

  const followedVehicle = useMemo(() => {
    return vehicles.find((v) => v.vehicleId === followingVehicleId) || null;
  }, [vehicles, followingVehicleId]);

  return (
    <div className="space-y-3 animate-fade-in flex flex-col h-[calc(100vh-5rem)] p-4">
      {/* Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div>
          <div className="flex items-center gap-2">
            <Radio className="h-6 w-6 text-primary" />
            <h1 className="text-2xl font-bold tracking-tight">MachineCare GPS Tracking</h1>
            <span
              className={`flex items-center gap-1 text-xs px-2.5 py-0.5 rounded-full font-semibold border ${
                bridgeHealth?.traccar_reachable || bridgeHealth?.bridge_ws_connected
                  ? "bg-emerald-500/10 text-emerald-600 border-emerald-500/20"
                  : realtimeConnected
                  ? "bg-amber-500/10 text-amber-600 border-amber-500/20"
                  : "bg-rose-500/10 text-rose-600 border-rose-500/20"
              }`}
              title={bridgeHealth?.traccar_error || "Live Traccar & Supabase Realtime telemetry status"}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  bridgeHealth?.traccar_reachable || bridgeHealth?.bridge_ws_connected
                    ? "bg-emerald-500 animate-pulse"
                    : realtimeConnected
                    ? "bg-amber-500"
                    : "bg-rose-500"
                }`}
              />
              {bridgeHealth?.bridge_ws_connected
                ? `Traccar Live (${bridgeHealth.traccar_version || "6.x"})`
                : bridgeHealth?.traccar_reachable
                ? `Traccar Connected`
                : realtimeConnected
                ? "Realtime Ready · Awaiting Traccar"
                : "Reconnecting..."}
            </span>
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">
            Independent GPS telematics, live vehicle chase mode, and customer tracking for {organisation?.name || "Organization"}.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="hidden md:flex items-center gap-1.5 text-xs bg-muted/60 p-1 rounded-lg border border-border">
            <span className="px-2 py-0.5 rounded font-medium text-foreground">
              Total: <strong>{stats.total}</strong>
            </span>
            <span className="px-2 py-0.5 rounded font-medium text-emerald-600 bg-emerald-500/10">
              Moving: <strong>{stats.moving}</strong>
            </span>
            <span className="px-2 py-0.5 rounded font-medium text-amber-600 bg-amber-500/10">
              Idle: <strong>{stats.idling}</strong>
            </span>
            <span className="px-2 py-0.5 rounded font-medium text-sky-600 bg-sky-500/10">
              Stopped: <strong>{stats.stopped}</strong>
            </span>
            <span className="px-2 py-0.5 rounded font-medium text-slate-600 bg-slate-500/10 dark:text-slate-300">
              Offline: <strong>{stats.offline}</strong>
            </span>
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setRefreshing(true);
              loadLiveFleet();
            }}
            disabled={refreshing}
            className="gap-1.5 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            {refreshing ? "Updating..." : "Refresh"}
          </Button>
        </div>
      </div>

      {/* Navigation Header */}
      <GpsNavHeader />

      {/* Map + Sidebar */}
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-3 flex-1 min-h-0 rounded-2xl border border-border overflow-hidden bg-card shadow-sm">
        {/* Sidebar */}
        <div className="lg:col-span-1 flex flex-col border-b lg:border-b-0 lg:border-r border-border bg-card/60">
          <div className="p-3 border-b border-border space-y-2">
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                placeholder="Search plate or vehicle name..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-8 h-8 text-xs"
              />
            </div>

            <Tabs
              value={statusFilter}
              onValueChange={(val) => setStatusFilter(val as any)}
              className="w-full"
            >
              <TabsList className="grid grid-cols-5 h-7 text-[10px] w-full bg-muted/80">
                <TabsTrigger value="all">All</TabsTrigger>
                <TabsTrigger value="moving" className="text-emerald-600">
                  Moving
                </TabsTrigger>
                <TabsTrigger value="idling" className="text-amber-600">
                  Idle
                </TabsTrigger>
                <TabsTrigger value="stopped" className="text-sky-600">
                  Parked
                </TabsTrigger>
                <TabsTrigger value="offline" className="text-rose-500">
                  Offline
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </div>

          {/* Vehicle List */}
          <div className="flex-1 overflow-y-auto divide-y divide-border">
            {filteredVehicles.map((v) => {
              const isSelected = selectedVehicle?.vehicleId === v.vehicleId;
              const isFollowed = followingVehicleId === v.vehicleId;
              const hasGps = v.latitude != null && v.longitude != null;

              return (
                <div
                  key={v.vehicleId}
                  onClick={() => focusVehicle(v)}
                  className={`p-3 cursor-pointer transition-colors hover:bg-muted/50 ${
                    isSelected ? "bg-muted border-l-4 border-l-primary" : ""
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Truck className={`h-4 w-4 ${isFollowed ? "text-emerald-500 animate-pulse" : "text-primary"}`} />
                      <span className="font-mono font-bold text-xs text-foreground">
                        {v.plateNumber || v.name}
                      </span>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase ${
                        v.motionStatus === "moving"
                          ? "bg-emerald-500/10 text-emerald-600"
                          : v.motionStatus === "idling"
                          ? "bg-amber-500/10 text-amber-600"
                          : v.motionStatus === "offline"
                          ? "bg-slate-500/10 text-slate-500"
                          : "bg-sky-500/10 text-sky-600"
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          v.motionStatus === "moving"
                            ? "bg-emerald-500 animate-pulse"
                            : v.motionStatus === "idling"
                            ? "bg-amber-500"
                            : v.motionStatus === "offline"
                            ? "bg-slate-400"
                            : "bg-sky-500"
                        }`}
                      />
                      {v.motionStatus === "moving" ? `${v.speedKmh} km/h` : v.motionStatus}
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-muted-foreground mt-1.5">
                    <span>
                      {v.currentOdometerKm != null ? `${formatNumber(v.currentOdometerKm)} km` : "No odo"}
                    </span>
                    <div className="flex items-center gap-2">
                      {v.batteryVoltage != null && (
                        <span className="flex items-center gap-0.5">
                          <BatteryCharging className="h-3 w-3" /> {v.batteryVoltage}V
                        </span>
                      )}
                      <button
                        title="Share live tracking link"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleOpenShare(v);
                        }}
                        className="hover:text-primary transition-colors p-0.5"
                      >
                        <Share2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>

                  {!hasGps && (
                    <div className="text-[10px] text-amber-600 mt-1 flex items-center gap-1">
                      <AlertTriangle className="h-2.5 w-2.5" /> Awaiting GPS fix
                    </div>
                  )}
                </div>
              );
            })}

            {filteredVehicles.length === 0 && (
              <div className="p-8 text-center text-xs text-muted-foreground">
                No vehicles matching this filter.
              </div>
            )}
          </div>
        </div>

        {/* Map Canvas */}
        <div className="lg:col-span-3 relative h-full min-h-[400px]">
          <div ref={mapContainerRef} className="absolute inset-0 z-0" />

          {/* Top Center: Active Follow / Chase Mode Pill */}
          {followedVehicle && (
            <div className="absolute top-3 left-1/2 -translate-x-1/2 z-[1000] bg-emerald-600/95 text-white px-4 py-2 rounded-full shadow-2xl backdrop-blur-md flex items-center gap-3 border border-emerald-400 text-xs font-bold pointer-events-auto animate-pulse">
              <LocateFixed className="h-4 w-4 animate-spin text-white" />
              <span>
                CHASE MODE ACTIVE: Following {followedVehicle.plateNumber || followedVehicle.name} ({followedVehicle.speedKmh} km/h)
              </span>
              <button
                onClick={() => setFollowingVehicleId(null)}
                className="bg-black/30 hover:bg-black/50 text-white text-[11px] px-2.5 py-0.5 rounded-full font-medium transition-colors"
              >
                Release Camera
              </button>
            </div>
          )}

          {/* Top Right Controls: Map Layer Switcher & Geofence Toggle */}
          <div className="absolute top-3 right-3 z-[1000] flex flex-col gap-2 pointer-events-auto">
            <Button
              size="sm"
              variant="secondary"
              onClick={fitEntireFleet}
              className="h-8 px-2.5 bg-card/90 backdrop-blur border border-border shadow-md text-xs font-medium"
              title="Re-fit map camera to all active vehicles"
            >
              <LocateFixed className="h-3.5 w-3.5 mr-1.5 text-emerald-500" />
              Fit Fleet
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={toggleMapLayer}
              className="h-8 px-2.5 bg-card/90 backdrop-blur border border-border shadow-md text-xs font-medium"
            >
              <Layers className="h-3.5 w-3.5 mr-1.5 text-primary" />
              {mapLayer === "streets" ? "Satellite" : "Street"}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setShowGeofences((prev) => !prev)}
              className={`h-8 px-2.5 backdrop-blur border shadow-md text-xs font-medium ${
                showGeofences
                  ? "bg-primary/15 border-primary/40 text-primary"
                  : "bg-card/90 border-border text-muted-foreground"
              }`}
            >
              <Target className="h-3.5 w-3.5 mr-1.5" />
              Zones ({geofences.length})
            </Button>
          </div>

          {/* Bottom Right Map Legend */}
          <div className="absolute bottom-3 right-3 z-[1000] bg-card/90 backdrop-blur border border-border p-2.5 rounded-xl shadow-lg text-[11px] space-y-1.5 pointer-events-auto hidden sm:block">
            <div className="font-semibold text-foreground text-xs pb-1 border-b border-border">
              Status Legend
            </div>
            <div className="flex items-center gap-2 text-muted-foreground">
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
              <span>Moving (&gt; 0 km/h)</span>
            </div>
            <div className="flex items-center gap-2 text-muted-foreground">
              <span className="h-2.5 w-2.5 rounded-full bg-amber-500" />
              <span>Idling (Ignition ON, 0 km/h)</span>
            </div>
            <div className="flex items-center gap-2 text-muted-foreground">
              <span className="h-2.5 w-2.5 rounded-full bg-sky-500" />
              <span>Stopped (Ignition OFF)</span>
            </div>
            <div className="flex items-center gap-2 text-muted-foreground">
              <span className="h-2.5 w-2.5 rounded-full bg-slate-400" />
              <span>Offline / No GPS Fix</span>
            </div>
          </div>

          {/* Floating Selected Vehicle Control Card & Telemetry HUD */}
          {selectedVehicle && (
            <div className="absolute bottom-4 left-4 z-[1000] max-w-sm w-full bg-card/95 backdrop-blur-md border border-border rounded-2xl p-4 shadow-2xl pointer-events-auto animate-fade-in">
              <div className="flex items-center justify-between pb-2 border-b border-border">
                <div className="flex items-center gap-2">
                  <Truck className="h-4 w-4 text-primary" />
                  <span className="font-mono font-bold text-sm text-foreground">
                    {selectedVehicle.plateNumber || selectedVehicle.name}
                  </span>
                </div>
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-6 w-6 text-muted-foreground hover:text-foreground"
                  onClick={() => {
                    setSelectedVehicle(null);
                    setFollowingVehicleId(null);
                    if (trailPolylineRef.current && mapInstanceRef.current) {
                      mapInstanceRef.current.removeLayer(trailPolylineRef.current);
                      trailPolylineRef.current = null;
                    }
                  }}
                >
                  <X className="h-3.5 w-3.5" />
                </Button>
              </div>

              <div className="mt-2 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span className="truncate">
                  {selectedVehicle.make || selectedVehicle.model
                    ? `${selectedVehicle.make || ""} ${selectedVehicle.model || ""}`
                    : selectedVehicle.name}
                </span>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold shrink-0 border ${
                    selectedVehicle.connectionMode === "satellite"
                      ? "bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 border-indigo-500/30"
                      : selectedVehicle.connectionMode === "dual"
                      ? "bg-sky-500/15 text-sky-600 dark:text-sky-300 border-sky-500/30"
                      : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30"
                  }`}
                >
                  {selectedVehicle.connectionMode === "satellite" ? (
                    <Satellite className="h-2.5 w-2.5" />
                  ) : (
                    <Radio className="h-2.5 w-2.5" />
                  )}
                  {selectedVehicle.connectionMode === "satellite"
                    ? selectedVehicle.satelliteProvider || "Satellite Link"
                    : selectedVehicle.connectionMode === "dual"
                    ? "Dual GSM + Sat"
                    : "4G Cellular"}
                </span>
              </div>

              {selectedAddress && (
                <div className="mt-1.5 text-[11px] text-muted-foreground flex items-start gap-1">
                  <MapPin className="h-3 w-3 text-primary shrink-0 mt-0.5" />
                  <span className="line-clamp-2">{selectedAddress}</span>
                </div>
              )}

              <div className="mt-2.5 grid grid-cols-2 gap-2 text-[11px] bg-muted/40 p-2.5 rounded-xl border border-border/50">
                <div>
                  <span className="text-muted-foreground block text-[10px] uppercase">Speed</span>
                  <span className="font-semibold text-emerald-600 font-mono">
                    {selectedVehicle.speedKmh > 0 ? `${selectedVehicle.speedKmh} km/h` : "0 km/h (Stopped)"}
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground block text-[10px] uppercase">Ignition</span>
                  <span className={selectedVehicle.ignition ? "text-emerald-600 font-semibold" : "text-muted-foreground"}>
                    {selectedVehicle.ignition ? "Engine ON" : "Engine OFF"}
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground block text-[10px] uppercase">Odometer</span>
                  <span className="font-mono text-foreground">
                    {selectedVehicle.currentOdometerKm != null ? `${formatNumber(selectedVehicle.currentOdometerKm)} km` : "—"}
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground block text-[10px] uppercase">Vehicle Power / Backup</span>
                  <span className="font-mono text-foreground">
                    {selectedVehicle.externalVoltageV != null
                      ? `${selectedVehicle.externalVoltageV.toFixed(1)}V`
                      : selectedVehicle.batteryVoltage
                      ? `${selectedVehicle.batteryVoltage}V`
                      : "—"}
                    {selectedVehicle.internalBatteryV != null ? ` / ${selectedVehicle.internalBatteryV.toFixed(2)}V` : ""}
                    {` · ${selectedVehicle.satelliteCount || 0} Sats`}
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground block text-[10px] uppercase">Last Fix / Coords</span>
                  <span className="font-mono text-foreground text-[10px]">
                    {selectedVehicle.recordedAt
                      ? new Date(selectedVehicle.recordedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })
                      : "No fix"}
                    {selectedVehicle.latitude != null && selectedVehicle.longitude != null
                      ? ` · ${selectedVehicle.latitude.toFixed(4)}, ${selectedVehicle.longitude.toFixed(4)}`
                      : ""}
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground block text-[10px] uppercase">IMEI / GSM / Heading</span>
                  <span className="font-mono text-foreground text-[10px]">
                    {selectedVehicle.deviceImei || "Unpaired"} · {Math.round(selectedVehicle.heading)}°
                    {selectedVehicle.gsmSignal != null ? ` · GSM ${selectedVehicle.gsmSignal}/5` : ""}
                  </span>
                </div>
                {selectedVehicle.driverRfid && (
                  <div className="col-span-2">
                    <span className="text-muted-foreground block text-[10px] uppercase">Driver RFID / iButton</span>
                    <span className="font-mono font-semibold text-primary">{selectedVehicle.driverRfid}</span>
                  </div>
                )}
                {selectedVehicle.fuelLevelLitres != null && (
                  <div>
                    <span className="text-muted-foreground block text-[10px] uppercase">Fuel Tank (LLS)</span>
                    <span className="font-mono font-semibold text-amber-600 inline-flex items-center gap-1">
                      <Fuel className="h-3 w-3" /> {formatNumber(selectedVehicle.fuelLevelLitres)} L
                    </span>
                  </div>
                )}
                {selectedVehicle.temperatureC != null && (
                  <div>
                    <span className="text-muted-foreground block text-[10px] uppercase">Cargo Temp</span>
                    <span className="font-mono font-semibold text-sky-600 inline-flex items-center gap-1">
                      <Thermometer className="h-3 w-3" /> {selectedVehicle.temperatureC}°C
                    </span>
                  </div>
                )}
              </div>

              {/* Action Buttons: Follow / Go with it, Share */}
              <div className="mt-3 grid grid-cols-2 gap-2">
                <Button
                  size="sm"
                  variant={followingVehicleId === selectedVehicle.vehicleId ? "default" : "outline"}
                  onClick={() => toggleFollow(selectedVehicle)}
                  className={`h-8 text-xs font-semibold ${
                    followingVehicleId === selectedVehicle.vehicleId
                      ? "bg-emerald-600 hover:bg-emerald-700 text-white"
                      : "border-border hover:bg-muted"
                  }`}
                >
                  <LocateFixed className="h-3.5 w-3.5 mr-1 text-current" />
                  {followingVehicleId === selectedVehicle.vehicleId ? "Following (Active)" : "Go With It (Chase)"}
                </Button>

                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void handleOpenShare(selectedVehicle)}
                  className="h-8 text-xs font-medium border-border hover:bg-muted"
                >
                  <Share2 className="h-3.5 w-3.5 mr-1 text-primary" />
                  Secure Share
                </Button>
              </div>

              {/* Real 2-Way Traccar Hardware Command Strip */}
              {(() => {
                const isCut = Boolean(selectedVehicle.engineImmobilized);
                const latestCmd = selectedCommands[0] || null;
                return (
                  <div className="mt-3 pt-3 border-t border-border space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-[10px] uppercase text-muted-foreground font-medium">Traccar 2-Way Relay</div>
                        <div className="text-xs font-semibold">
                          {isCut ? (
                            <span className="text-rose-600 inline-flex items-center gap-1">
                              <ZapOff className="h-3 w-3" /> Cut (Inhibited)
                            </span>
                          ) : (
                            <span className="text-emerald-600 inline-flex items-center gap-1">
                              <Zap className="h-3 w-3" /> Normal (Ready)
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={immobilizing}
                          onClick={() => void handlePingNow(selectedVehicle)}
                          className="h-7 text-[11px] px-2"
                          title="Send positionSingle ping via Traccar"
                        >
                          <Send className="h-3 w-3 mr-1 text-primary" />
                          Ping
                        </Button>
                        <Link
                          to={`/gps/replay?vehicleId=${selectedVehicle.vehicleId}`}
                          className="h-7 text-[11px] px-2 inline-flex items-center rounded-lg border border-border hover:bg-muted text-muted-foreground font-medium"
                        >
                          <History className="h-3 w-3 mr-1 text-primary" />
                          Replay
                        </Link>
                        {canControlRelay && (
                          <Button
                            size="sm"
                            variant={isCut ? "default" : "destructive"}
                            disabled={immobilizing || !selectedVehicle.deviceId}
                            onClick={() => void handleToggleImmobilizer(selectedVehicle)}
                            title={
                              !selectedVehicle.deviceId
                                ? "Assign a GPS tracker first"
                                : !selectedVehicle.engineCutRelayInstalled
                                ? "Relay flag not marked installed — verify wiring before cutting"
                                : isCut
                                ? "Restore engine relay"
                                : "Cut engine relay"
                            }
                            className={`h-7 text-[11px] px-2 font-semibold ${
                              isCut
                                ? "bg-emerald-600 hover:bg-emerald-700 text-white"
                                : "bg-rose-600 hover:bg-rose-700 text-white"
                            }`}
                          >
                            {immobilizing ? (
                              "..."
                            ) : isCut ? (
                              <>
                                <Power className="h-3 w-3 mr-1" /> Restore
                              </>
                            ) : (
                              <>
                                <PowerOff className="h-3 w-3 mr-1" /> Cut
                              </>
                            )}
                          </Button>
                        )}
                      </div>
                    </div>

                    {latestCmd && (
                      <div className="rounded-lg bg-muted/50 border border-border/60 px-2.5 py-1.5 text-[10px] flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <span className="font-mono font-bold text-foreground">{latestCmd.command_type}</span>
                          <span className="mx-1 text-muted-foreground">·</span>
                          <span
                            className={`font-semibold uppercase ${
                              latestCmd.status === "sent" || latestCmd.status === "acknowledged"
                                ? "text-emerald-600"
                                : latestCmd.status === "deferred_speed_guard"
                                ? "text-amber-600"
                                : latestCmd.status === "failed"
                                ? "text-rose-600"
                                : "text-sky-600"
                            }`}
                          >
                            {latestCmd.status.replace(/_/g, " ")}
                          </span>
                          {latestCmd.response_message && (
                            <p className="text-muted-foreground truncate">{latestCmd.response_message}</p>
                          )}
                        </div>
                        {(latestCmd.status === "queued" || latestCmd.status === "deferred_speed_guard") && (
                          <button
                            type="button"
                            onClick={() => void handleCancelCmd(latestCmd.id)}
                            className="text-rose-600 hover:underline font-semibold shrink-0"
                          >
                            Cancel
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          )}
        </div>
      </div>

      {/* Secure Expiring Customer Share Link Modal */}
      <Dialog open={shareModalOpen} onOpenChange={setShareModalOpen}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Share2 className="h-5 w-5 text-primary" />
              Secure Customer Live Tracking Link
            </DialogTitle>
            <DialogDescription className="text-xs">
              Generate a signed, expiring live tracking link for{" "}
              <strong>{shareVehicle?.plateNumber || shareVehicle?.name}</strong>. Customers can view live location without signing in and you can revoke access anytime.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-1 text-xs">
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <Label className="text-[11px]">Link Label / Trip Reference</Label>
                <Input
                  placeholder="e.g. Load #442 Dar → Lusaka"
                  value={shareLabel}
                  onChange={(e) => setShareLabel(e.target.value)}
                  className="mt-1 h-8 text-xs"
                />
              </div>
              <div>
                <Label className="text-[11px]">Customer / Recipient</Label>
                <Input
                  placeholder="e.g. Bonite Bottlers"
                  value={shareRecipient}
                  onChange={(e) => setShareRecipient(e.target.value)}
                  className="mt-1 h-8 text-xs"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5 text-muted-foreground" />
                <span className="text-[11px] font-medium text-muted-foreground">Expires in:</span>
                {[
                  { h: 2, label: "2h" },
                  { h: 12, label: "12h" },
                  { h: 24, label: "24h" },
                  { h: 72, label: "3 Days" },
                  { h: 168, label: "7 Days" },
                ].map((opt) => (
                  <button
                    key={opt.h}
                    type="button"
                    onClick={() => setShareExpiryHours(opt.h)}
                    className={`px-2 py-1 rounded text-[11px] font-semibold border transition-colors ${
                      shareExpiryHours === opt.h
                        ? "bg-primary text-primary-foreground border-primary"
                        : "bg-muted/40 text-muted-foreground border-border hover:text-foreground"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <Button
                size="sm"
                onClick={() => void handleCreateSecureShareLink()}
                disabled={creatingShare}
                className="h-8 text-xs font-semibold"
              >
                {creatingShare ? "Generating..." : "Generate New Link"}
              </Button>
            </div>

            {shareUrl && (
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3 space-y-2.5">
                <div className="flex items-center gap-2">
                  <Input
                    readOnly
                    value={shareUrl}
                    className="font-mono text-[11px] h-8 bg-background"
                  />
                  <Button
                    size="sm"
                    onClick={handleCopyShareLink}
                    className="h-8 px-3 gap-1 shrink-0"
                  >
                    {copiedLink ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedLink ? "Copied" : "Copy"}
                  </Button>
                </div>

                <div className="flex items-center gap-2">
                  <a
                    href={`https://wa.me/?text=${encodeURIComponent(
                      `Track vehicle ${shareVehicle?.plateNumber || shareVehicle?.name} live: ${shareUrl}`
                    )}`}
                    target="_blank"
                    rel="noreferrer"
                    className="flex-1 h-8 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <MessageSquare className="h-3.5 w-3.5" />
                    Share via WhatsApp
                  </a>
                  <a
                    href={`sms:?body=${encodeURIComponent(
                      `Track vehicle ${shareVehicle?.plateNumber || shareVehicle?.name} live: ${shareUrl}`
                    )}`}
                    className="h-8 px-4 rounded-md border border-border hover:bg-muted text-foreground font-semibold text-xs inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    SMS
                  </a>
                </div>
              </div>
            )}

            {shareLinks.length > 0 && (
              <div className="space-y-1.5 pt-2 border-t border-border">
                <div className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
                  Issued Share Links ({shareLinks.length})
                </div>
                <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                  {shareLinks.map((lnk) => {
                    const isExpired = new Date(lnk.expires_at).getTime() <= Date.now();
                    const isActive = !lnk.revoked_at && !isExpired;
                    return (
                      <div
                        key={lnk.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/30 px-2.5 py-1.5 text-[11px]"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-foreground truncate">
                            {lnk.label || "Live Tracking Link"}
                            {lnk.recipient_name ? ` · ${lnk.recipient_name}` : ""}
                          </div>
                          <div className="text-[10px] text-muted-foreground">
                            {lnk.revoked_at
                              ? "Revoked"
                              : isExpired
                              ? "Expired"
                              : `Expires ${new Date(lnk.expires_at).toLocaleString()}`}{" "}
                            · {lnk.access_count || 0} views
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {isActive && (
                            <>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-6 px-2 text-[10px]"
                                onClick={() => setActiveShareToken(lnk.token)}
                              >
                                Select
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-6 w-6 p-0 text-rose-600 hover:bg-rose-500/10"
                                title="Revoke Link"
                                onClick={() => void handleRevokeShare(lnk.id)}
                              >
                                <Trash2 className="h-3 w-3" />
                              </Button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
