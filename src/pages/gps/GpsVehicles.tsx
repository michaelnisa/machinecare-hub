import { useEffect, useState, useMemo, useCallback } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import {
  getLiveGpsFleet,
  type LiveTrackedVehicle,
} from "@/services/gpsService";
import { GpsNavHeader } from "./GpsNavHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import {
  Truck,
  Plus,
  Search,
  RefreshCw,
  Navigation,
  History,
  Cpu,
  Battery,
  Satellite,
  Lock,
  Tag,
  Edit3,
  Trash2,
} from "lucide-react";

const VEHICLE_CATEGORIES = ["Vehicle", "Truck", "Trailer", "Pickup", "Bus", "Heavy Equipment", "Tanker", "Motorbike"];

export default function GpsVehicles() {
  const { organisation } = useAuth();
  const [vehicles, setVehicles] = useState<LiveTrackedVehicle[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [groupFilter, setGroupFilter] = useState("all");

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    name: "",
    plate_number: "",
    make: "",
    model: "",
    category: "Truck",
    current_odometer_km: "",
    vehicle_group: "",
  });

  const loadVehicles = useCallback(async () => {
    if (!organisation?.id) return;
    setLoading(true);
    try {
      const list = await getLiveGpsFleet(organisation.id);
      setVehicles(list);
    } finally {
      setLoading(false);
    }
  }, [organisation?.id]);

  useEffect(() => {
    void loadVehicles();
  }, [loadVehicles]);

  const groups = useMemo(() => {
    const set = new Set<string>();
    vehicles.forEach((v) => {
      if (v.vehicleGroup) set.add(v.vehicleGroup);
    });
    return Array.from(set).sort();
  }, [vehicles]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return vehicles.filter((v) => {
      if (statusFilter !== "all" && v.motionStatus !== statusFilter) return false;
      if (groupFilter !== "all" && (v.vehicleGroup || "") !== groupFilter) return false;
      if (!q) return true;
      return (
        v.name.toLowerCase().includes(q) ||
        (v.plateNumber || "").toLowerCase().includes(q) ||
        (v.deviceImei || "").toLowerCase().includes(q) ||
        (v.vehicleGroup || "").toLowerCase().includes(q)
      );
    });
  }, [vehicles, search, statusFilter, groupFilter]);

  const openAdd = () => {
    setEditingId(null);
    setForm({
      name: "",
      plate_number: "",
      make: "",
      model: "",
      category: "Truck",
      current_odometer_km: "0",
      vehicle_group: "",
    });
    setModalOpen(true);
  };

  const openEdit = (v: LiveTrackedVehicle) => {
    setEditingId(v.vehicleId);
    setForm({
      name: v.name,
      plate_number: v.plateNumber || "",
      make: v.make || "",
      model: v.model || "",
      category: "Truck",
      current_odometer_km: String(v.currentOdometerKm || 0),
      vehicle_group: v.vehicleGroup || "",
    });
    setModalOpen(true);
  };

  const handleSave = async () => {
    if (!organisation?.id || !form.name.trim()) {
      toast.error("Vehicle name is required");
      return;
    }
    setSaving(true);
    try {
      const odo = Number(form.current_odometer_km || 0);
      if (editingId) {
        const { error } = await (supabase as any)
          .from("machines")
          .update({
            name: form.name.trim(),
            plate_number: form.plate_number.trim() || null,
            make: form.make.trim() || null,
            model: form.model.trim() || null,
            category: form.category,
            vehicle_group: form.vehicle_group.trim() || null,
          })
          .eq("id", editingId);
        if (error) throw error;
        toast.success("Vehicle updated");
      } else {
        const { error } = await (supabase as any).from("machines").insert({
          organisation_id: organisation.id,
          name: form.name.trim(),
          plate_number: form.plate_number.trim() || null,
          make: form.make.trim() || null,
          model: form.model.trim() || null,
          category: form.category,
          type: form.category,
          status: "operational",
          current_odometer_km: Number.isFinite(odo) && odo >= 0 ? odo : 0,
          gps_odometer_base_km: Number.isFinite(odo) && odo >= 0 ? odo : 0,
          vehicle_group: form.vehicle_group.trim() || null,
        });
        if (error) throw error;
        toast.success("Tracked vehicle added — now pair a Teltonika IMEI in Trackers & Health");
      }
      setModalOpen(false);
      await loadVehicles();
    } catch (err: any) {
      toast.error(err?.message || "Failed to save vehicle");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (v: LiveTrackedVehicle) => {
    if (!confirm(`Remove "${v.plateNumber || v.name}" from tracked fleet?`)) return;
    const { error } = await (supabase as any).from("machines").delete().eq("id", v.vehicleId);
    if (error) {
      toast.error(error.message);
    } else {
      toast.success("Vehicle removed");
      void loadVehicles();
    }
  };

  return (
    <div className="space-y-4">
      <GpsNavHeader />

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold flex items-center gap-2">
            <Truck className="h-5 w-5 text-primary" />
            Tracked Fleet Registry
          </h1>
          <p className="text-xs text-muted-foreground">
            Standalone GPS tracked vehicles &amp; assets — manage plates, groups, paired Teltonika IMEIs, and live status.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={loadVehicles} disabled={loading}>
            <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          <Button size="sm" onClick={openAdd}>
            <Plus className="h-3.5 w-3.5 mr-1.5" />
            Add Vehicle
          </Button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="h-3.5 w-3.5 absolute left-2.5 top-2.5 text-muted-foreground" />
          <Input
            placeholder="Search plate, vehicle name, IMEI, or group..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-8 h-9 text-xs"
          />
        </div>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-36 h-9 text-xs">
            <SelectValue placeholder="Status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Statuses</SelectItem>
            <SelectItem value="moving">Moving</SelectItem>
            <SelectItem value="idling">Idling</SelectItem>
            <SelectItem value="stopped">Parked / Stopped</SelectItem>
            <SelectItem value="offline">Offline</SelectItem>
          </SelectContent>
        </Select>
        {groups.length > 0 && (
          <Select value={groupFilter} onValueChange={setGroupFilter}>
            <SelectTrigger className="w-40 h-9 text-xs">
              <SelectValue placeholder="Group" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Groups</SelectItem>
              {groups.map((g) => (
                <SelectItem key={g} value={g}>{g}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>

      {/* Vehicle Table */}
      <Card>
        <CardHeader className="py-3">
          <CardTitle className="text-sm flex items-center justify-between">
            <span>Vehicles ({filtered.length})</span>
            <span className="text-xs font-normal text-muted-foreground">
              Paired: {vehicles.filter((v) => v.deviceImei).length} / {vehicles.length}
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-muted/50 text-muted-foreground border-y">
              <tr>
                <th className="text-left px-4 py-2.5 font-semibold">Vehicle / Plate</th>
                <th className="text-left px-3 py-2.5 font-semibold">Group</th>
                <th className="text-left px-3 py-2.5 font-semibold">Paired Tracker IMEI</th>
                <th className="text-left px-3 py-2.5 font-semibold">Live State</th>
                <th className="text-left px-3 py-2.5 font-semibold">Power / Backup</th>
                <th className="text-right px-3 py-2.5 font-semibold">Odometer</th>
                <th className="text-right px-4 py-2.5 font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-muted-foreground">
                    {loading ? "Loading tracked fleet..." : "No vehicles found. Click 'Add Vehicle' to register your first tracked asset."}
                  </td>
                </tr>
              ) : (
                filtered.map((v) => (
                  <tr key={v.vehicleId} className="hover:bg-muted/30">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-foreground">{v.plateNumber || v.name}</div>
                      <div className="text-[11px] text-muted-foreground">
                        {v.name} {v.make || v.model ? `· ${[v.make, v.model].filter(Boolean).join(" ")}` : ""}
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      {v.vehicleGroup ? (
                        <Badge variant="outline" className="text-[10px] gap-1">
                          <Tag className="h-2.5 w-2.5" /> {v.vehicleGroup}
                        </Badge>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="px-3 py-3 font-mono text-[11px]">
                      {v.deviceImei ? (
                        <span className="inline-flex items-center gap-1 text-foreground">
                          <Cpu className="h-3 w-3 text-emerald-500" />
                          {v.deviceImei}
                        </span>
                      ) : (
                        <Link to="/gps/devices" className="text-amber-600 hover:underline font-sans font-medium">
                          Unpaired — Pair IMEI →
                        </Link>
                      )}
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <Badge
                          variant={v.motionStatus === "moving" ? "default" : "outline"}
                          className={
                            v.motionStatus === "moving"
                              ? "bg-emerald-600 text-white"
                              : v.motionStatus === "idling"
                              ? "border-amber-500 text-amber-600"
                              : v.motionStatus === "stopped"
                              ? "border-sky-500 text-sky-600"
                              : "border-rose-500/40 text-rose-500"
                          }
                        >
                          {v.motionStatus === "moving" ? `${Math.round(v.speedKmh)} km/h` : v.motionStatus}
                        </Badge>
                        {v.engineImmobilized && (
                          <Badge variant="destructive" className="text-[10px] gap-0.5">
                            <Lock className="h-2.5 w-2.5" /> Cut
                          </Badge>
                        )}
                        {v.connectionMode === "satellite" && (
                          <Badge variant="outline" className="text-[10px] gap-0.5 border-indigo-400 text-indigo-600">
                            <Satellite className="h-2.5 w-2.5" /> SAT
                          </Badge>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex flex-col text-[11px]">
                        <span className="flex items-center gap-1">
                          <Battery className="h-3 w-3 text-emerald-500" />
                          Ext: {v.externalVoltageV != null ? `${v.externalVoltageV.toFixed(1)}V` : v.batteryVoltage != null ? `${Number(v.batteryVoltage).toFixed(1)}V` : "—"}
                        </span>
                        {v.internalBatteryV != null && (
                          <span className="text-[10px] text-muted-foreground">
                            Cell: {v.internalBatteryV.toFixed(2)}V{v.internalBatteryPct != null ? ` (${v.internalBatteryPct}%)` : ""}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right font-mono font-semibold">
                      {(v.currentOdometerKm || 0).toLocaleString()} km
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <Button asChild size="sm" variant="outline" className="h-7 px-2 text-[11px]">
                          <Link to={`/gps/live-map?selected=${v.vehicleId}`}>
                            <Navigation className="h-3 w-3 mr-1" /> Map
                          </Link>
                        </Button>
                        <Button asChild size="sm" variant="ghost" className="h-7 px-2 text-[11px]">
                          <Link to={`/gps/replay?vehicleId=${v.vehicleId}`}>
                            <History className="h-3 w-3 mr-1" /> Replay
                          </Link>
                        </Button>
                        <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => openEdit(v)}>
                          <Edit3 className="h-3.5 w-3.5" />
                        </Button>
                        <Button size="icon" variant="ghost" className="h-7 w-7 text-rose-600" onClick={() => handleDelete(v)}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{editingId ? "Edit Tracked Vehicle" : "Add Tracked Vehicle"}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-3 py-2">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label className="text-xs">Plate / Registration *</Label>
                <Input
                  placeholder="T 842 DKL"
                  value={form.plate_number}
                  onChange={(e) => setForm((f) => ({ ...f, plate_number: e.target.value }))}
                />
              </div>
              <div>
                <Label className="text-xs">Vehicle Name *</Label>
                <Input
                  placeholder="Scania R500 Prime Mover"
                  value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label className="text-xs">Make</Label>
                <Input placeholder="Scania / Howo / Toyota" value={form.make} onChange={(e) => setForm((f) => ({ ...f, make: e.target.value }))} />
              </div>
              <div>
                <Label className="text-xs">Model</Label>
                <Input placeholder="R500 / Hilux" value={form.model} onChange={(e) => setForm((f) => ({ ...f, model: e.target.value }))} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label className="text-xs">Asset Category</Label>
                <Select value={form.category} onValueChange={(v) => setForm((f) => ({ ...f, category: v }))}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {VEHICLE_CATEGORIES.map((c) => (
                      <SelectItem key={c} value={c}>{c}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label className="text-xs">Fleet Group / Tag</Label>
                <Input
                  placeholder="e.g. Tankers, Zambia Corridor"
                  value={form.vehicle_group}
                  onChange={(e) => setForm((f) => ({ ...f, vehicle_group: e.target.value }))}
                />
              </div>
            </div>
            {!editingId && (
              <div>
                <Label className="text-xs">Initial Dashboard Odometer (km)</Label>
                <Input
                  type="number"
                  min={0}
                  value={form.current_odometer_km}
                  onChange={(e) => setForm((f) => ({ ...f, current_odometer_km: e.target.value }))}
                />
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button onClick={handleSave} disabled={saving}>{saving ? "Saving..." : "Save Vehicle"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
