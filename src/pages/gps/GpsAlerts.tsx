import { useEffect, useState, useMemo, useRef } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { PageLoader, EmptyState } from "@/components/PageLoader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { GpsNavHeader } from "./GpsNavHeader";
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
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import {
  getGpsAlerts,
  acknowledgeGpsAlert,
  bulkAcknowledgeGpsAlerts,
  getGpsAlertRules,
  saveGpsAlertRules,
  getTraccarBridgeHealth,
  type GpsAlert,
  type GpsAlertRules,
  type GpsBridgeHealth,
} from "@/services/gpsService";
import { formatDate } from "@/lib/format";
import {
  AlertTriangle,
  ShieldAlert,
  CheckCircle2,
  Filter,
  Search,
  ArrowLeft,
  Truck,
  MapPin,
  Clock,
  ZapOff,
  Gauge,
  Target,
  RefreshCw,
  Radio,
  Settings2,
  Download,
  CheckCheck,
  Volume2,
  VolumeX,
} from "lucide-react";
import { toast } from "sonner";

export default function GpsAlerts() {
  const { organisation, profile } = useAuth();
  const orgId = organisation?.id || profile?.organisation_id || "";
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [alerts, setAlerts] = useState<GpsAlert[]>([]);
  const [search, setSearch] = useState("");
  const [severityFilter, setSeverityFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [vehicleFilter, setVehicleFilter] = useState("all");
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [bridgeHealth, setBridgeHealth] = useState<GpsBridgeHealth | null>(null);
  const [realtimeConnected, setRealtimeConnected] = useState(false);
  const [bulkAcking, setBulkAcking] = useState(false);

  // Alert Rules Config Dialog
  const [rulesOpen, setRulesOpen] = useState(false);
  const [savingRules, setSavingRules] = useState(false);
  const [rules, setRules] = useState<GpsAlertRules | null>(null);
  const [smsRecipientsText, setSmsRecipientsText] = useState("");

  // Acknowledge Dialog
  const [ackModalOpen, setAckModalOpen] = useState(false);
  const [selectedAlert, setSelectedAlert] = useState<GpsAlert | null>(null);
  const [ackNotes, setAckNotes] = useState("");
  const [submittingAck, setSubmittingAck] = useState(false);
  const soundEnabledRef = useRef(true);
  soundEnabledRef.current = soundEnabled;

  const playCriticalBeep = () => {
    try {
      const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = 880;
      gain.gain.value = 0.12;
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      setTimeout(() => {
        osc.stop();
        void ctx.close();
      }, 280);
    } catch {
      // browser autoplay policy
    }
  };

  // FIXED: silent refresh mode so incoming Realtime alerts NEVER unmount page or close Acknowledge modal!
  const loadData = async (silent = false) => {
    if (!orgId) return;
    if (!silent) setLoading(true);
    else setRefreshing(true);
    try {
      const data = await getGpsAlerts(orgId, 300);
      setAlerts(data);
    } catch {
      if (!silent) toast.error("Failed to load GPS alerts");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    if (!orgId) return;
    void loadData(false);
    void getTraccarBridgeHealth().then(setBridgeHealth);
    void getGpsAlertRules(orgId).then((r) => {
      setRules(r);
      setSmsRecipientsText((r.sms_recipients || []).join(", "));
    });

    const channel = supabase
      .channel(`gps-alerts-live-${orgId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "gps_alerts", filter: `organisation_id=eq.${orgId}` },
        (payload: any) => {
          if (payload?.eventType === "INSERT" && payload?.new?.severity === "critical" && soundEnabledRef.current) {
            playCriticalBeep();
            toast.error(`CRITICAL GPS ALERT: ${payload.new.title}`);
          }
          void loadData(true);
        }
      )
      .subscribe((st) => setRealtimeConnected(st === "SUBSCRIBED"));

    return () => {
      supabase.removeChannel(channel);
    };
  }, [orgId]);

  const metrics = useMemo(() => {
    let criticalCount = 0;
    let warningCount = 0;
    let unackCount = 0;

    alerts.forEach((a) => {
      if (a.severity === "critical") criticalCount++;
      if (a.severity === "warning") warningCount++;
      if (!a.is_acknowledged) unackCount++;
    });

    return { total: alerts.length, criticalCount, warningCount, unackCount };
  }, [alerts]);

  const vehicleOptions = useMemo(() => {
    const map = new Map<string, string>();
    alerts.forEach((a) => {
      if (a.vehicle_id && !map.has(a.vehicle_id)) {
        map.set(a.vehicle_id, a.vehicle?.plate_number || a.vehicle?.name || a.vehicle_id.slice(0, 8));
      }
    });
    return Array.from(map.entries());
  }, [alerts]);

  const filtered = useMemo(() => {
    return alerts.filter((a) => {
      if (severityFilter !== "all" && a.severity !== severityFilter) return false;
      if (vehicleFilter !== "all" && a.vehicle_id !== vehicleFilter) return false;
      if (typeFilter !== "all") {
        if (typeFilter === "geofence" && !a.alert_type.includes("geofence")) return false;
        else if (typeFilter !== "geofence" && a.alert_type !== typeFilter) return false;
      }
      if (statusFilter === "unack" && a.is_acknowledged) return false;
      if (statusFilter === "ack" && !a.is_acknowledged) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        const matchTitle = a.title.toLowerCase().includes(q);
        const matchMsg = a.message.toLowerCase().includes(q);
        const matchVehicle = (a.vehicle?.name || "").toLowerCase().includes(q) || (a.vehicle?.plate_number || "").toLowerCase().includes(q);
        if (!matchTitle && !matchMsg && !matchVehicle) return false;
      }
      return true;
    });
  }, [alerts, severityFilter, vehicleFilter, typeFilter, statusFilter, search]);

  const handleBulkAck = async () => {
    const ids = filtered.filter((a) => !a.is_acknowledged).map((a) => a.id);
    if (!ids.length) return;
    if (!confirm(`Acknowledge all ${ids.length} pending alert(s) in current view?`)) return;
    setBulkAcking(true);
    try {
      const res = await bulkAcknowledgeGpsAlerts(ids, "Bulk acknowledged in Alerts Center");
      if (!res.success) throw new Error(res.error);
      toast.success(`Acknowledged ${res.count} alerts`);
      await loadData(true);
    } catch (err: any) {
      toast.error(err?.message || "Bulk acknowledge failed");
    } finally {
      setBulkAcking(false);
    }
  };

  const handleExportCsv = () => {
    const esc = (v: unknown) => {
      const s = String(v ?? "");
      return s.includes(",") || s.includes('"') || s.includes("\n") ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const headers = ["Timestamp", "Severity", "Type", "Vehicle", "Title", "Message", "Acknowledged", "Ack Notes"];
    const rows = filtered.map((a) => [
      a.event_time,
      a.severity,
      a.alert_type,
      a.vehicle?.plate_number || a.vehicle?.name || a.vehicle_id,
      a.title,
      a.message,
      a.is_acknowledged ? a.acknowledged_at || "Yes" : "Pending",
      a.notes || "",
    ]);
    const csv = [headers.map(esc).join(","), ...rows.map((r) => r.map(esc).join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `machinecare_gps_alerts_${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleSaveRules = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orgId || !rules) return;
    setSavingRules(true);
    try {
      const smsList = smsRecipientsText
        .split(/[,;\n]+/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 9);
      const res = await saveGpsAlertRules(orgId, { ...rules, sms_recipients: smsList });
      if (!res.success) throw new Error(res.error);
      toast.success("Alert thresholds & SMS routing rules saved!");
      setRulesOpen(false);
    } catch (err: any) {
      toast.error(err?.message || "Failed to save rules");
    } finally {
      setSavingRules(false);
    }
  };

  const handleOpenAck = (alert: GpsAlert) => {
    setSelectedAlert(alert);
    setAckNotes("");
    setAckModalOpen(true);
  };

  const handleConfirmAck = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAlert) return;
    setSubmittingAck(true);

    try {
      const res = await acknowledgeGpsAlert(selectedAlert.id, ackNotes);
      if (!res.success) throw new Error(res.error || "Failed to acknowledge");
      toast.success("Alert acknowledged and recorded in audit log.");
      setAckModalOpen(false);
      setSelectedAlert(null);
      void loadData(true);
    } catch (err: any) {
      toast.error(err.message || "Failed to acknowledge alert");
    } finally {
      setSubmittingAck(false);
    }
  };

  if (loading) return <PageLoader />;

  return (
    <div className="space-y-4 p-4 sm:p-6">
      <GpsNavHeader />
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4">
        <div>
          <div className="flex items-center gap-2">
            <Link
              to="/gps/live-map"
              className="p-1 rounded-md text-muted-foreground hover:bg-muted transition-colors"
            >
              <ArrowLeft className="h-5 w-5" />
            </Link>
            <AlertTriangle className="h-6 w-6 text-rose-500" />
            <h1 className="text-xl font-bold tracking-tight text-foreground">
              GPS Telematics Alerts & Safety Events Center
            </h1>
          </div>
          <p className="text-xs text-muted-foreground mt-0.5 ml-7">
            Real-time feed of fleet speed violations, battery disconnects, geofence breaches, and device tampering.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold",
              bridgeHealth?.traccar_reachable || bridgeHealth?.bridge_ws_connected
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                : realtimeConnected
                ? "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400"
                : "border-rose-500/30 bg-rose-500/10 text-rose-700"
            )}
          >
            <Radio className="h-3.5 w-3.5 animate-pulse" />
            {bridgeHealth?.bridge_ws_connected ? "Traccar Live Feed" : realtimeConnected ? "Realtime Feed Ready" : "Connecting..."}
          </span>
          <Button variant="outline" size="sm" onClick={() => setSoundEnabled((s) => !s)} className="gap-1.5 text-xs" title="Toggle audible siren for critical alerts">
            {soundEnabled ? <Volume2 className="h-3.5 w-3.5 text-emerald-600" /> : <VolumeX className="h-3.5 w-3.5 text-muted-foreground" />}
            Alarm
          </Button>
          <Button variant="outline" size="sm" onClick={() => setRulesOpen(true)} className="gap-1.5 text-xs">
            <Settings2 className="h-3.5 w-3.5 text-primary" />
            Alert Rules (LATRA)
          </Button>
          {metrics.unackCount > 0 && (
            <Button variant="outline" size="sm" onClick={handleBulkAck} disabled={bulkAcking} className="gap-1.5 text-xs">
              <CheckCheck className="h-3.5 w-3.5 text-emerald-600" />
              Ack All ({filtered.filter((a) => !a.is_acknowledged).length})
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={handleExportCsv} className="gap-1.5 text-xs">
            <Download className="h-3.5 w-3.5" />
            CSV
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void loadData(true)}
            disabled={refreshing}
            className="gap-1.5 text-xs"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} />
            Refresh
          </Button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between text-muted-foreground text-xs font-medium uppercase">
            <span>Total Alerts</span>
            <AlertTriangle className="h-4 w-4 text-primary" />
          </div>
          <p className="mt-2 text-2xl font-bold tracking-tight text-foreground">
            {metrics.total}
          </p>
          <p className="text-xs text-muted-foreground mt-1">Recorded telematics triggers</p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between text-muted-foreground text-xs font-medium uppercase">
            <span>Critical Security Alerts</span>
            <ZapOff className="h-4 w-4 text-rose-500" />
          </div>
          <p className="mt-2 text-2xl font-bold tracking-tight text-rose-600">
            {metrics.criticalCount}
          </p>
          <p className="text-xs text-muted-foreground mt-1">Power cuts & high overspeeds</p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between text-muted-foreground text-xs font-medium uppercase">
            <span>Warning Events</span>
            <Gauge className="h-4 w-4 text-amber-500" />
          </div>
          <p className="mt-2 text-2xl font-bold tracking-tight text-amber-600">
            {metrics.warningCount}
          </p>
          <p className="text-xs text-muted-foreground mt-1">Speed & boundary excursions</p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between text-muted-foreground text-xs font-medium uppercase">
            <span>Pending Review</span>
            <Clock className="h-4 w-4 text-sky-500" />
          </div>
          <p className="mt-2 text-2xl font-bold tracking-tight text-sky-600">
            {metrics.unackCount}
          </p>
          <p className="text-xs text-muted-foreground mt-1">Unacknowledged by operator</p>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4 shadow-sm">
        <div className="flex flex-1 flex-wrap items-center gap-3 min-w-[280px]">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search alert title, message, vehicle..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9"
            />
          </div>

          <Select value={severityFilter} onValueChange={setSeverityFilter}>
            <SelectTrigger className="w-[170px]">
              <Filter className="h-4 w-4 mr-2 text-muted-foreground" />
              <SelectValue placeholder="Severity" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Severities</SelectItem>
              <SelectItem value="critical">Critical Only</SelectItem>
              <SelectItem value="warning">Warning Only</SelectItem>
              <SelectItem value="info">Info Only</SelectItem>
            </SelectContent>
          </Select>

          <Select value={typeFilter} onValueChange={setTypeFilter}>
            <SelectTrigger className="w-[180px]">
              <SelectValue placeholder="Alert Type" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Alert Types</SelectItem>
              <SelectItem value="overspeed">Road Overspeed</SelectItem>
              <SelectItem value="geofence">Geofence Entry/Exit/Speed</SelectItem>
              <SelectItem value="power_cut">Power Cut / Tamper</SelectItem>
              <SelectItem value="fuel_theft_drop">Fuel Theft Drop</SelectItem>
              <SelectItem value="engine_immobilized">Engine Immobilized</SelectItem>
              <SelectItem value="sos_panic">SOS Panic</SelectItem>
              <SelectItem value="harsh_braking">Harsh Braking</SelectItem>
              <SelectItem value="device_offline">Tracker Offline</SelectItem>
              <SelectItem value="low_battery">Low Battery</SelectItem>
            </SelectContent>
          </Select>

          <Select value={vehicleFilter} onValueChange={setVehicleFilter}>
            <SelectTrigger className="w-[170px]">
              <Truck className="h-4 w-4 mr-2 text-muted-foreground" />
              <SelectValue placeholder="Vehicle" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Vehicles</SelectItem>
              {vehicleOptions.map(([id, label]) => (
                <SelectItem key={id} value={id}>{label}</SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-[180px]">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Statuses</SelectItem>
              <SelectItem value="unack">Pending Review (Unack)</SelectItem>
              <SelectItem value="ack">Acknowledged</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="text-xs font-medium text-muted-foreground">
          Showing {filtered.length} of {alerts.length} alerts
        </div>
      </div>

      {/* Alerts Table */}
      {filtered.length === 0 ? (
        <EmptyState
          icon={<ShieldAlert className="h-6 w-6 text-muted-foreground" />}
          title="No alerts matching criteria"
          description="Your fleet has no unhandled overspeed, geofence, or hardware security alerts in this view."
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-muted/30 text-muted-foreground uppercase">
                <tr>
                  <th className="py-3 px-4 font-semibold">Timestamp</th>
                  <th className="py-3 px-4 font-semibold">Severity</th>
                  <th className="py-3 px-4 font-semibold">Vehicle</th>
                  <th className="py-3 px-4 font-semibold">Alert Type</th>
                  <th className="py-3 px-4 font-semibold">Details / Diagnostic</th>
                  <th className="py-3 px-4 font-semibold">Location</th>
                  <th className="py-3 px-4 font-semibold text-center">Status</th>
                  <th className="py-3 px-4 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filtered.map((a) => {
                  const isCrit = a.severity === "critical";
                  const isWarn = a.severity === "warning";

                  return (
                    <tr key={a.id} className="hover:bg-muted/20 transition-colors">
                      <td className="py-3 px-4 whitespace-nowrap text-muted-foreground font-mono">
                        {formatDate(a.event_time)} {new Date(a.event_time).toLocaleTimeString()}
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                            isCrit
                              ? "bg-rose-500/10 text-rose-600 border-rose-500/20"
                              : isWarn
                              ? "bg-amber-500/10 text-amber-600 border-amber-500/20"
                              : "bg-sky-500/10 text-sky-600 border-sky-500/20"
                          }`}
                        >
                          {a.severity.toUpperCase()}
                        </span>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        {a.vehicle ? (
                          <div className="font-semibold text-foreground">
                            {a.vehicle.name}
                            {a.vehicle.plate_number && (
                              <span className="text-muted-foreground ml-1.5 font-normal">
                                ({a.vehicle.plate_number})
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-muted-foreground">Fleet Vehicle</span>
                        )}
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap font-medium text-foreground">
                        {a.title}
                      </td>

                      <td className="py-3 px-4 text-muted-foreground max-w-xs truncate">
                        {a.message}
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap font-mono text-[11px] text-muted-foreground">
                        <div className="flex items-center gap-2">
                          <Link
                            to={`/gps/live-map?selected=${a.vehicle_id}`}
                            className="inline-flex items-center gap-1 text-emerald-600 hover:underline font-sans font-semibold"
                          >
                            <MapPin className="h-3 w-3" /> Map
                          </Link>
                          {a.latitude != null && a.longitude != null && (
                            <a
                              href={`https://www.google.com/maps?q=${a.latitude},${a.longitude}`}
                              target="_blank"
                              rel="noreferrer"
                              className="text-primary hover:underline"
                            >
                              {a.latitude.toFixed(3)}, {a.longitude.toFixed(3)}
                            </a>
                          )}
                        </div>
                      </td>

                      <td className="py-3 px-4 text-center whitespace-nowrap">
                        {a.is_acknowledged ? (
                          <div className="flex flex-col items-center">
                            <span className="inline-flex items-center gap-1 text-[11px] text-emerald-600 font-medium">
                              <CheckCircle2 className="h-3 w-3" /> Acknowledged
                            </span>
                            {a.acknowledged_at && (
                              <span className="text-[10px] text-muted-foreground">
                                {new Date(a.acknowledged_at).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                              </span>
                            )}
                            {a.notes && (
                              <span className="text-[10px] text-muted-foreground max-w-[160px] truncate" title={a.notes}>
                                "{a.notes}"
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] text-amber-600 font-medium">
                            <Clock className="h-3 w-3" /> Pending Review
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {!a.is_acknowledged ? (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs px-2.5 font-medium"
                            onClick={() => handleOpenAck(a)}
                          >
                            Acknowledge
                          </Button>
                        ) : (
                          <span className="text-[11px] text-muted-foreground italic">Cleared</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Alert Rules & LATRA Thresholds Configuration Dialog */}
      <Dialog open={rulesOpen} onOpenChange={setRulesOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Settings2 className="h-5 w-5 text-primary" />
              GPS Alert Rules &amp; SMS Dispatch Thresholds
            </DialogTitle>
            <DialogDescription>
              Configure organisation-wide LATRA speed limits, idling limits, night curfew (EAT), battery thresholds, and SMS recipients.
            </DialogDescription>
          </DialogHeader>
          {rules && (
            <form onSubmit={handleSaveRules} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label className="text-xs">Heavy Truck Speed Limit (LATRA km/h)</Label>
                  <Input
                    type="number"
                    value={rules.overspeed_heavy_kmh}
                    onChange={(e) => setRules({ ...rules, overspeed_heavy_kmh: Number(e.target.value) })}
                    className="mt-1"
                  />
                </div>
                <div>
                  <Label className="text-xs">Excessive Idling Limit (minutes)</Label>
                  <Input
                    type="number"
                    value={rules.idle_threshold_minutes}
                    onChange={(e) => setRules({ ...rules, idle_threshold_minutes: Number(e.target.value) })}
                    className="mt-1"
                  />
                </div>
                <div>
                  <Label className="text-xs">Offline Threshold — Cellular (min)</Label>
                  <Input
                    type="number"
                    value={rules.offline_cellular_minutes}
                    onChange={(e) => setRules({ ...rules, offline_cellular_minutes: Number(e.target.value) })}
                    className="mt-1"
                  />
                </div>
                <div>
                  <Label className="text-xs">Fuel Theft Sudden Drop (Litres)</Label>
                  <Input
                    type="number"
                    value={rules.fuel_drop_litres}
                    onChange={(e) => setRules({ ...rules, fuel_drop_litres: Number(e.target.value) })}
                    className="mt-1"
                  />
                </div>
                <div>
                  <Label className="text-xs">Low 12V / 24V External Alert (V)</Label>
                  <div className="grid grid-cols-2 gap-1.5 mt-1">
                    <Input
                      type="number"
                      step="0.1"
                      value={rules.low_external_12v}
                      onChange={(e) => setRules({ ...rules, low_external_12v: Number(e.target.value) })}
                      title="12V alert threshold"
                    />
                    <Input
                      type="number"
                      step="0.1"
                      value={rules.low_external_24v}
                      onChange={(e) => setRules({ ...rules, low_external_24v: Number(e.target.value) })}
                      title="24V alert threshold"
                    />
                  </div>
                </div>
                <div>
                  <Label className="text-xs">Idle Fuel Burn Rate (L / hour)</Label>
                  <Input
                    type="number"
                    step="0.1"
                    value={rules.idle_fuel_burn_lph}
                    onChange={(e) => setRules({ ...rules, idle_fuel_burn_lph: Number(e.target.value) })}
                    className="mt-1"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between rounded-lg border p-2.5">
                <div>
                  <div className="font-semibold">Night Driving Curfew (EAT UTC+3)</div>
                  <div className="text-[11px] text-muted-foreground">Alert if any vehicle moves during restricted night hours</div>
                </div>
                <Switch
                  checked={rules.curfew_enabled}
                  onCheckedChange={(v) => setRules({ ...rules, curfew_enabled: v })}
                />
              </div>

              {rules.curfew_enabled && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label className="text-xs">Curfew Start Hour (0–23 EAT)</Label>
                    <Input
                      type="number"
                      min={0}
                      max={23}
                      value={rules.curfew_start_hour}
                      onChange={(e) => setRules({ ...rules, curfew_start_hour: Number(e.target.value) })}
                    />
                  </div>
                  <div>
                    <Label className="text-xs">Curfew End Hour (0–23 EAT)</Label>
                    <Input
                      type="number"
                      min={0}
                      max={23}
                      value={rules.curfew_end_hour}
                      onChange={(e) => setRules({ ...rules, curfew_end_hour: Number(e.target.value) })}
                    />
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between rounded-lg border p-2.5">
                <div>
                  <div className="font-semibold">Critical Alarm SMS Dispatch</div>
                  <div className="text-[11px] text-muted-foreground">SMS managers immediately on SOS, Power Cut, Tamper, Jamming, Fuel Theft</div>
                </div>
                <Switch
                  checked={rules.sms_enabled}
                  onCheckedChange={(v) => setRules({ ...rules, sms_enabled: v })}
                />
              </div>

              <div>
                <Label className="text-xs">Additional SMS Recipient Numbers (comma-separated, e.g. +255712345678)</Label>
                <Input
                  value={smsRecipientsText}
                  onChange={(e) => setSmsRecipientsText(e.target.value)}
                  placeholder="+255712345678, +255754000111"
                  className="mt-1"
                />
              </div>

              <DialogFooter className="pt-2">
                <Button type="button" variant="outline" onClick={() => setRulesOpen(false)}>Cancel</Button>
                <Button type="submit" disabled={savingRules}>{savingRules ? "Saving..." : "Save Alert Rules"}</Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {/* Acknowledge Dialog */}
      <Dialog open={ackModalOpen} onOpenChange={setAckModalOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CheckCircle2 className="h-5 w-5 text-emerald-600" />
              Acknowledge Telematics Alert
            </DialogTitle>
            <DialogDescription>
              Record operator resolution or driver follow-up notes for {selectedAlert?.title}.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleConfirmAck} className="space-y-3 py-2 text-xs">
            <div className="p-3 rounded-lg bg-muted/40 border border-border">
              <div className="font-semibold text-foreground">{selectedAlert?.title}</div>
              <p className="text-muted-foreground mt-0.5">{selectedAlert?.message}</p>
            </div>

            <div>
              <label className="text-xs font-medium">Operator Resolution Notes</label>
              <Textarea
                placeholder="e.g. Contacted driver via radio; slowed down to 60 km/h. Maintenance team verified battery cable connection."
                value={ackNotes}
                onChange={(e) => setAckNotes(e.target.value)}
                rows={3}
                className="mt-1 text-xs"
              />
            </div>

            <DialogFooter className="pt-2">
              <Button type="button" variant="outline" onClick={() => setAckModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={submittingAck}>
                {submittingAck ? "Saving..." : "Confirm & Clear"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
