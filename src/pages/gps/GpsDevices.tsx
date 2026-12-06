import { useEffect, useState, useMemo } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { PageLoader, EmptyState } from "@/components/PageLoader";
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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  getGpsDevices,
  registerGpsDevice,
  syncDeviceWithTraccar,
  assignDeviceToVehicle,
  unassignDevice,
  replaceDeviceOnVehicle,
  getDeviceAssignmentHistory,
  getGpsInstallations,
  createGpsInstallation,
  validateImei,
  computeDeviceHealthSummary,
  toggleDevicePowerState,
  GpsDevice,
  DeviceAssignmentHistoryItem,
  GpsInstallationRecord,
  GPS_HARDWARE_PROFILES,
  SIM_APN_PRESETS,
  generateTrackerSmsCommands,
} from "@/services/gpsService";
import { Checkbox } from "@/components/ui/checkbox";
import { supabase } from "@/integrations/supabase/client";
import { formatDate } from "@/lib/format";
import {
  Cpu,
  Plus,
  Truck,
  Search,
  Filter,
  CheckCircle2,
  AlertCircle,
  Clock,
  Radio,
  ArrowLeft,
  Smartphone,
  Layers,
  Wrench,
  Activity,
  Zap,
  ZapOff,
  Battery,
  BatteryWarning,
  RefreshCw,
  History,
  ShieldAlert,
  MapPin,
  Check,
  XCircle,
  Power,
  PowerOff,
  Satellite,
  ClipboardCheck,
  Copy,
} from "lucide-react";
import { toast } from "sonner";

export default function GpsDevices() {
  const { organisation } = useAuth();
  const [loading, setLoading] = useState(true);
  const [devices, setDevices] = useState<GpsDevice[]>([]);
  const [installations, setInstallations] = useState<GpsInstallationRecord[]>([]);
  const [vehicles, setVehicles] = useState<{ id: string; name: string; plate_number: string | null }[]>([]);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [activeTab, setActiveTab] = useState("inventory");
  const [syncingDeviceId, setSyncingDeviceId] = useState<string | null>(null);

  // Register Modal
  const [registerModalOpen, setRegisterModalOpen] = useState(false);
  const [submittingReg, setSubmittingReg] = useState(false);
  const [regImei, setRegImei] = useState("");
  const [regName, setRegName] = useState("");
  const [regManufacturer, setRegManufacturer] = useState("Teltonika");
  const [regModel, setRegModel] = useState("FMC920 4G");
  const [regSimPhone, setRegSimPhone] = useState("");
  const [regCarrier, setRegCarrier] = useState("Vodacom TZ");
  const [regSerial, setRegSerial] = useState("");
  const [regConnMode, setRegConnMode] = useState<"cellular" | "satellite" | "dual">("cellular");
  const [regSatProvider, setRegSatProvider] = useState("Iridium SBD (Teltonika TSM232)");
  const [regSatModemId, setRegSatModemId] = useState("");
  const [regRelayInstalled, setRegRelayInstalled] = useState(false);
  const [regFuelSensor, setRegFuelSensor] = useState(false);
  const [regTempSensor, setRegTempSensor] = useState(false);

  // Installation Sign-off Modal
  const [installModalOpen, setInstallModalOpen] = useState(false);
  const [submittingInstall, setSubmittingInstall] = useState(false);
  const [instDeviceId, setInstDeviceId] = useState("");
  const [instVehicleId, setInstVehicleId] = useState("");
  const [instTechName, setInstTechName] = useState("");
  const [instTechPhone, setInstTechPhone] = useState("");
  const [instLocation, setInstLocation] = useState("Dar es Salaam Yard");
  const [instPowerSource, setInstPowerSource] = useState("Permanent 12V/24V + Ignition ACC");
  const [instAntenna, setInstAntenna] = useState("Hidden under plastic windshield cowl");
  const [instGpsVerified, setInstGpsVerified] = useState(true);
  const [instIgnVerified, setInstIgnVerified] = useState(true);
  const [instRelay, setInstRelay] = useState(false);
  const [instSatModule, setInstSatModule] = useState(false);
  const [instSatProvider, setInstSatProvider] = useState("Iridium SBD (Teltonika TSM232)");
  const [instFuelCal, setInstFuelCal] = useState(false);
  const [instOdo, setInstOdo] = useState("");
  const [instCustomerName, setInstCustomerName] = useState("");
  const [instCustomerSigned, setInstCustomerSigned] = useState(true);
  const [instNotes, setInstNotes] = useState("");

  // Assign Modal
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [submittingAssign, setSubmittingAssign] = useState(false);
  const [selectedDevice, setSelectedDevice] = useState<GpsDevice | null>(null);
  const [assignVehicleId, setAssignVehicleId] = useState("");
  const [techName, setTechName] = useState("");
  const [installLocation, setInstallLocation] = useState("Under Dashboard / OBD");
  const [installNotes, setInstallNotes] = useState("");

  // Replace Tracker Modal
  const [replaceModalOpen, setReplaceModalOpen] = useState(false);
  const [submittingReplace, setSubmittingReplace] = useState(false);
  const [replaceTargetDevice, setReplaceTargetDevice] = useState<GpsDevice | null>(null);
  const [newDeviceId, setNewDeviceId] = useState("");
  const [replaceTechName, setReplaceTechName] = useState("");
  const [replaceReason, setReplaceReason] = useState("Hardware defect / failure");
  const [replaceNotes, setReplaceNotes] = useState("");

  // History Audit Modal
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyDevice, setHistoryDevice] = useState<GpsDevice | null>(null);
  const [historyList, setHistoryList] = useState<DeviceAssignmentHistoryItem[]>([]);

  // Multi-Brand SMS Provisioning Helper State (Tab 3)
  const [setupProfileId, setSetupProfileId] = useState<string>("teltonika_4g_2g");
  const [setupHost, setSetupHost] = useState<string>("gps.machinecare.co.tz");
  const [setupApn, setSetupApn] = useState<string>("internet");
  const [setupSmsPwd, setSetupSmsPwd] = useState<string>("");

  const activeHardwareProfile = useMemo(
    () => GPS_HARDWARE_PROFILES.find((p) => p.id === setupProfileId) || GPS_HARDWARE_PROFILES[0],
    [setupProfileId]
  );

  const generatedSmsSteps = useMemo(
    () =>
      generateTrackerSmsCommands(activeHardwareProfile.id, {
        host: setupHost,
        apn: setupApn,
        smsPassword: setupSmsPwd || activeHardwareProfile.defaultSmsPassword,
      }),
    [activeHardwareProfile, setupHost, setupApn, setupSmsPwd]
  );

  const loadData = async () => {
    if (!organisation?.id) return;
    setLoading(true);
    try {
      const [devs, installs, { data: vList }] = await Promise.all([
        getGpsDevices(organisation.id),
        getGpsInstallations(organisation.id),
        (supabase as any)
          .from("machines")
          .select("id, name, plate_number")
          .eq("organisation_id", organisation.id)
          .in("category", ["Vehicle", "Trailer", "Fleet", "Truck", "heavy_equipment"])
          .order("name"),
      ]);

      setDevices(devs);
      setInstallations(installs);
      setVehicles(vList || []);
    } catch (err) {
      toast.error("Failed to load GPS devices");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [organisation?.id]);

  const metrics = useMemo(() => {
    return computeDeviceHealthSummary(devices);
  }, [devices]);

  // Luhn IMEI validation state for registration
  const imeiValidation = useMemo(() => {
    if (!regImei.trim()) return null;
    return validateImei(regImei.trim());
  }, [regImei]);

  // Unassigned devices ready for replacement or assignment
  const unassignedDevices = useMemo(() => {
    return devices.filter((d) => !d.active_assignment && d.status !== "decommissioned");
  }, [devices]);

  const filtered = useMemo(() => {
    return devices.filter((d) => {
      if (statusFilter === "assigned" && !d.active_assignment) return false;
      if (statusFilter === "unassigned" && d.active_assignment) return false;
      if (statusFilter === "offline" && d.status !== "offline") return false;
      if (statusFilter === "tamper" && d.telematics_health?.external_power !== false) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        const matchImei = d.imei.toLowerCase().includes(q);
        const matchName = d.name.toLowerCase().includes(q);
        const matchVehicle =
          d.active_assignment?.vehicle_name?.toLowerCase().includes(q) ||
          d.active_assignment?.vehicle_plate?.toLowerCase().includes(q);
        if (!matchImei && !matchName && !matchVehicle) return false;
      }
      return true;
    });
  }, [devices, statusFilter, search]);

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organisation?.id) return;

    const validation = validateImei(regImei.trim());
    if (!validation.valid) {
      toast.error(validation.reason || "Invalid IMEI format");
      return;
    }

    setSubmittingReg(true);
    try {
      const res = await registerGpsDevice(organisation.id, {
        imei: regImei.trim(),
        name: regName.trim() || `${regManufacturer} (${regImei.slice(-4)})`,
        manufacturer: regManufacturer,
        model: regModel,
        sim_phone_number: regSimPhone.trim() || undefined,
        sim_carrier: regCarrier,
        connectivity_mode: regConnMode,
        satellite_provider: regConnMode === "cellular" ? undefined : regSatProvider,
        satellite_modem_id: regSatModemId.trim() || undefined,
        engine_cut_relay_installed: regRelayInstalled,
        fuel_sensor_installed: regFuelSensor,
        temp_sensor_installed: regTempSensor,
        serial_number: regSerial.trim() || undefined,
      });

      if (!res.success) throw new Error(res.error || "Failed to register device");

      toast.success(
        res.device?.traccar_device_id
          ? `Tracker registered & synced to Traccar (#${res.device.traccar_device_id})!`
          : "GPS/Satellite tracker registered (queued for Traccar Bridge auto-sync)!"
      );
      setRegisterModalOpen(false);
      setRegImei("");
      setRegName("");
      setRegSerial("");
      setRegSimPhone("");
      setRegConnMode("cellular");
      setRegSatModemId("");
      setRegRelayInstalled(false);
      setRegFuelSensor(false);
      setRegTempSensor(false);
      void loadData();
    } catch (err: any) {
      toast.error(err.message || "Failed to register GPS device");
    } finally {
      setSubmittingReg(false);
    }
  };

  const handleSyncToTraccar = async (dev: GpsDevice) => {
    setSyncingDeviceId(dev.id);
    try {
      const res = await syncDeviceWithTraccar(dev.id);
      if (res.traccarDeviceId) {
        toast.success(`Linked ${dev.imei} to Traccar Device #${res.traccarDeviceId}`);
        void loadData();
      } else {
        toast.info(res.message || "Queued for VPS Traccar Bridge auto-sync.");
      }
    } finally {
      setSyncingDeviceId(null);
    }
  };

  const handleSaveInstallationSignoff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organisation?.id || !instDeviceId || !instVehicleId || !instTechName.trim()) {
      toast.error("Please select a device, vehicle, and technician name.");
      return;
    }
    setSubmittingInstall(true);
    try {
      const res = await createGpsInstallation(organisation.id, {
        device_id: instDeviceId,
        vehicle_id: instVehicleId,
        technician_name: instTechName.trim(),
        technician_phone: instTechPhone.trim() || null,
        installed_at: new Date().toISOString(),
        location_address: instLocation.trim() || null,
        power_source: instPowerSource.trim() || null,
        antenna_placement: instAntenna.trim() || null,
        gps_fix_verified: instGpsVerified,
        ignition_sense_verified: instIgnVerified,
        engine_cut_relay_installed: instRelay,
        satellite_module_installed: instSatModule,
        satellite_provider: instSatModule ? instSatProvider : null,
        fuel_sensor_calibrated: instFuelCal,
        odometer_at_install: instOdo ? Number(instOdo) : 0,
        customer_contact_name: instCustomerName.trim() || null,
        customer_signature_verified: instCustomerSigned,
        notes: instNotes.trim() || null,
      });
      if (!res.success) throw new Error(res.error || "Failed to save sign-off");
      toast.success("Hardware installation sign-off recorded!");
      setInstallModalOpen(false);
      setInstNotes("");
      void loadData();
    } catch (err: any) {
      toast.error(err.message || "Failed to save installation sign-off");
    } finally {
      setSubmittingInstall(false);
    }
  };

  const handleOpenAssign = (dev: GpsDevice) => {
    setSelectedDevice(dev);
    setAssignVehicleId(dev.active_assignment?.vehicle_id || "");
    setTechName(dev.active_assignment?.technician_name || "");
    setInstallLocation(dev.active_assignment?.installation_location || "Under Dashboard / OBD");
    setInstallNotes("");
    setAssignModalOpen(true);
  };

  const handleConfirmAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organisation?.id || !selectedDevice) return;
    if (!assignVehicleId) {
      toast.error("Please select a target vehicle.");
      return;
    }
    if (!techName.trim()) {
      toast.error("Please specify the installation technician.");
      return;
    }

    setSubmittingAssign(true);
    try {
      const res = await assignDeviceToVehicle(
        organisation.id,
        selectedDevice.id,
        assignVehicleId,
        techName.trim(),
        `${installLocation ? `Location: ${installLocation}. ` : ""}${installNotes.trim()}`
      );

      if (!res.success) throw new Error(res.error || "Assignment failed");

      toast.success("GPS Tracker assigned to vehicle successfully!");
      setAssignModalOpen(false);
      setSelectedDevice(null);
      loadData();
    } catch (err: any) {
      toast.error(err.message || "Failed to assign device");
    } finally {
      setSubmittingAssign(false);
    }
  };

  const handleUnassign = async (dev: GpsDevice) => {
    if (!dev.active_assignment) return;
    if (!confirm(`Unassign tracker ${dev.imei} from vehicle ${dev.active_assignment.vehicle_name || "vehicle"}?`)) {
      return;
    }

    try {
      const res = await unassignDevice(dev.active_assignment.id, dev.id);
      if (!res.success) throw new Error(res.error || "Unassignment failed");
      toast.success("Tracker unassigned and moved to available stock.");
      loadData();
    } catch (err: any) {
      toast.error(err.message || "Failed to unassign device");
    }
  };

  const [togglingPowerId, setTogglingPowerId] = useState<string | null>(null);

  const handleToggleDevicePower = async (dev: GpsDevice) => {
    const isSuspended = dev.status === "suspended";
    const targetStatus = isSuspended ? "active" : "suspended";
    const actionLabel = isSuspended ? "turn ON / activate" : "turn OFF / suspend";

    if (!window.confirm(`Are you sure you want to ${actionLabel} tracker ${dev.imei} (${dev.name})?`)) {
      return;
    }

    setTogglingPowerId(dev.id);
    try {
      const res = await toggleDevicePowerState(dev.id, targetStatus);
      if (!res.success) throw new Error(res.error || "Failed to update device status");
      toast.success(isSuspended ? "Tracker activated successfully" : "Tracker suspended / turned off");
      await loadData();
    } catch (err: any) {
      toast.error(err.message || "Failed to toggle tracker power state");
    } finally {
      setTogglingPowerId(null);
    }
  };

  // Open Replace Modal
  const handleOpenReplace = (dev: GpsDevice) => {
    setReplaceTargetDevice(dev);
    setNewDeviceId("");
    setReplaceTechName(dev.active_assignment?.technician_name || "");
    setReplaceReason("Hardware defect / failure");
    setReplaceNotes("");
    setReplaceModalOpen(true);
  };

  const handleConfirmReplace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organisation?.id || !replaceTargetDevice || !replaceTargetDevice.active_assignment) return;
    if (!newDeviceId) {
      toast.error("Please pick a replacement tracker from available inventory.");
      return;
    }
    if (!replaceTechName.trim()) {
      toast.error("Please specify the replacing technician name.");
      return;
    }

    setSubmittingReplace(true);
    try {
      const res = await replaceDeviceOnVehicle(
        organisation.id,
        replaceTargetDevice.id,
        newDeviceId,
        replaceTargetDevice.active_assignment.vehicle_id,
        replaceTechName.trim(),
        replaceReason,
        replaceNotes.trim()
      );

      if (!res.success) throw new Error(res.error || "Replacement failed");

      toast.success("Vehicle tracker replaced cleanly. Previous assignment archived.");
      setReplaceModalOpen(false);
      setReplaceTargetDevice(null);
      loadData();
    } catch (err: any) {
      toast.error(err.message || "Failed to replace device");
    } finally {
      setSubmittingReplace(false);
    }
  };

  // Open History Audit Modal
  const handleOpenHistory = async (dev: GpsDevice) => {
    setHistoryDevice(dev);
    setHistoryModalOpen(true);
    setHistoryLoading(true);
    try {
      const items = await getDeviceAssignmentHistory(dev.id);
      setHistoryList(items);
    } catch (err) {
      toast.error("Failed to load history audit log");
    } finally {
      setHistoryLoading(false);
    }
  };

  if (loading) return <PageLoader />;

  return (
    <div className="space-y-4 p-6">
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
            <Cpu className="h-6 w-6 text-primary" />
            <h1 className="text-xl font-bold tracking-tight text-foreground">
              GPS Hardware & Telematics Health
            </h1>
          </div>
          <p className="text-xs text-muted-foreground mt-0.5 ml-7">
            Manage device IMEIs, Luhn checksum validation, technician audit logs, replacement workflows, and real-time hardware diagnostics.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={loadData} className="gap-1.5 text-xs">
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
          <Button onClick={() => setRegisterModalOpen(true)} className="gap-1.5 text-xs">
            <Plus className="h-4 w-4" />
            Register GPS Tracker
          </Button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <div className="rounded-xl border border-border bg-card p-3 shadow-sm">
          <div className="flex items-center justify-between text-muted-foreground text-[11px] font-medium uppercase">
            <span>Total Trackers</span>
            <Cpu className="h-4 w-4 text-primary" />
          </div>
          <p className="mt-1.5 text-2xl font-bold tracking-tight text-foreground">{metrics.total}</p>
          <p className="text-[11px] text-muted-foreground mt-0.5">Hardware inventory</p>
        </div>

        <div className="rounded-xl border border-border bg-card p-3 shadow-sm">
          <div className="flex items-center justify-between text-muted-foreground text-[11px] font-medium uppercase">
            <span>Active on Fleet</span>
            <Truck className="h-4 w-4 text-emerald-500" />
          </div>
          <p className="mt-1.5 text-2xl font-bold tracking-tight text-emerald-600">{metrics.active}</p>
          <p className="text-[11px] text-muted-foreground mt-0.5">Mounted & streaming</p>
        </div>

        <div className="rounded-xl border border-border bg-card p-3 shadow-sm">
          <div className="flex items-center justify-between text-muted-foreground text-[11px] font-medium uppercase">
            <span>In Stock</span>
            <Layers className="h-4 w-4 text-amber-500" />
          </div>
          <p className="mt-1.5 text-2xl font-bold tracking-tight text-amber-600">{metrics.unassigned}</p>
          <p className="text-[11px] text-muted-foreground mt-0.5">Ready for deployment</p>
        </div>

        <div className="rounded-xl border border-border bg-card p-3 shadow-sm">
          <div className="flex items-center justify-between text-muted-foreground text-[11px] font-medium uppercase">
            <span>Offline (&gt;24h)</span>
            <AlertCircle className="h-4 w-4 text-rose-500" />
          </div>
          <p className="mt-1.5 text-2xl font-bold tracking-tight text-rose-600">{metrics.offlineOver24h}</p>
          <p className="text-[11px] text-muted-foreground mt-0.5">Cellular / power lost</p>
        </div>

        <div className="rounded-xl border border-border bg-card p-3 shadow-sm">
          <div className="flex items-center justify-between text-muted-foreground text-[11px] font-medium uppercase">
            <span>Power Cut / Tamper</span>
            <ZapOff className="h-4 w-4 text-rose-500" />
          </div>
          <p className="mt-1.5 text-2xl font-bold tracking-tight text-rose-600">{metrics.powerCutTamper}</p>
          <p className="text-[11px] text-muted-foreground mt-0.5">12V/24V line disconnected</p>
        </div>

        <div className="rounded-xl border border-border bg-card p-3 shadow-sm">
          <div className="flex items-center justify-between text-muted-foreground text-[11px] font-medium uppercase">
            <span>Low Backup Batt</span>
            <BatteryWarning className="h-4 w-4 text-amber-500" />
          </div>
          <p className="mt-1.5 text-2xl font-bold tracking-tight text-amber-600">{metrics.lowBackupBattery}</p>
          <p className="text-[11px] text-muted-foreground mt-0.5">&lt; 3.65V internal cell</p>
        </div>
      </div>

      {/* Tabs Navigation */}
      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList className="bg-muted">
            <TabsTrigger value="inventory" className="gap-1.5 text-xs">
              <Cpu className="h-3.5 w-3.5" />
              Hardware Inventory &amp; Assignments
            </TabsTrigger>
            <TabsTrigger value="health" className="gap-1.5 text-xs">
              <Activity className="h-3.5 w-3.5" />
              Health &amp; Diagnostics
            </TabsTrigger>
            <TabsTrigger value="installations" className="gap-1.5 text-xs">
              <ClipboardCheck className="h-3.5 w-3.5" />
              Installation Sign-Offs &amp; Traccar/Satellite Setup
            </TabsTrigger>
          </TabsList>

          {/* Filter Bar */}
          <div className="flex flex-1 flex-wrap items-center justify-end gap-3 min-w-[280px]">
            <div className="relative min-w-[220px]">
              <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                placeholder="Search IMEI, model, vehicle plate..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-8 h-8 text-xs"
              />
            </div>

            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-[170px] h-8 text-xs">
                <Filter className="h-3.5 w-3.5 mr-1.5 text-muted-foreground" />
                <SelectValue placeholder="Status Filter" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Trackers ({devices.length})</SelectItem>
                <SelectItem value="assigned">Active on Fleet ({metrics.active})</SelectItem>
                <SelectItem value="unassigned">In Stock ({metrics.unassigned})</SelectItem>
                <SelectItem value="offline">Offline &gt;24h ({metrics.offlineOver24h})</SelectItem>
                <SelectItem value="tamper">Power Cut Alerts ({metrics.powerCutTamper})</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        {/* Tab 1: Inventory & Assignments */}
        <TabsContent value="inventory" className="space-y-4">
          {filtered.length === 0 ? (
            <EmptyState
              icon={<Cpu className="h-6 w-6 text-muted-foreground" />}
              title="No GPS devices found"
              description="Register your Teltonika, Concox, Jimi IoT, or Queclink trackers to link them with fleet vehicles."
              action={
                <Button size="sm" onClick={() => setRegisterModalOpen(true)}>
                  <Plus className="h-4 w-4 mr-1.5" />
                  Register First Tracker
                </Button>
              }
            />
          ) : (
            <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border bg-muted/40 text-muted-foreground uppercase text-[11px]">
                    <tr>
                      <th className="py-3 px-4 font-semibold">Device IMEI</th>
                      <th className="py-3 px-4 font-semibold">Model & Protocol</th>
                      <th className="py-3 px-4 font-semibold">Assigned Vehicle</th>
                      <th className="py-3 px-4 font-semibold">SIM Card / Carrier</th>
                      <th className="py-3 px-4 font-semibold">Last Ping</th>
                      <th className="py-3 px-4 font-semibold text-center">Status</th>
                      <th className="py-3 px-4 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {filtered.map((d) => {
                      const hasAssigned = !!d.active_assignment;

                      return (
                        <tr key={d.id} className="hover:bg-muted/20 transition-colors">
                          <td className="py-3 px-4 whitespace-nowrap">
                            <div className="font-mono font-bold text-foreground text-sm flex items-center gap-1.5">
                              {d.imei}
                            </div>
                            <div className="text-[11px] text-muted-foreground">{d.name}</div>
                          </td>

                          <td className="py-3 px-4 whitespace-nowrap">
                            <div className="font-semibold text-foreground">
                              {d.manufacturer} {d.model}
                            </div>
                            <div className="text-[10px] text-muted-foreground font-mono uppercase">
                              Protocol: {d.protocol}
                            </div>
                          </td>

                          <td className="py-3 px-4 whitespace-nowrap">
                            {d.active_assignment ? (
                              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-muted border border-border">
                                <Truck className="h-3.5 w-3.5 text-primary" />
                                <span className="font-semibold text-foreground">
                                  {d.active_assignment.vehicle_name}
                                </span>
                                {d.active_assignment.vehicle_plate && (
                                  <span className="text-muted-foreground font-mono">
                                    ({d.active_assignment.vehicle_plate})
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span className="text-muted-foreground italic">Unassigned (In Stock)</span>
                            )}
                          </td>

                          <td className="py-3 px-4 whitespace-nowrap">
                            {d.sim_phone_number ? (
                              <div className="flex items-center gap-1 font-mono text-foreground">
                                <Smartphone className="h-3.5 w-3.5 text-muted-foreground" />
                                {d.sim_phone_number}
                              </div>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                            <div className="text-[11px] text-muted-foreground flex flex-wrap items-center gap-1 mt-0.5">
                              <span>{d.sim_carrier || "Vodacom TZ"}</span>
                              {d.connectivity_mode && d.connectivity_mode !== "cellular" && (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 border border-indigo-500/20 text-[9.5px] font-semibold">
                                  <Satellite className="h-2.5 w-2.5" />
                                  {d.connectivity_mode === "dual" ? "Dual GSM+Sat" : "Satellite"}
                                </span>
                              )}
                              {d.traccar_device_id ? (
                                <span className="px-1.5 py-0.2 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20 text-[9.5px] font-mono">
                                  Traccar #{d.traccar_device_id}
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  disabled={syncingDeviceId === d.id}
                                  onClick={() => void handleSyncToTraccar(d)}
                                  className="px-1.5 py-0.2 rounded bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20 text-[9.5px] font-semibold hover:bg-amber-500/20"
                                >
                                  {syncingDeviceId === d.id ? "Syncing..." : "Sync Traccar"}
                                </button>
                              )}
                            </div>
                          </td>

                          <td className="py-3 px-4 whitespace-nowrap text-muted-foreground font-mono text-[11px]">
                            {d.last_communication_at ? (
                              <>
                                {formatDate(d.last_communication_at)}{" "}
                                {new Date(d.last_communication_at).toLocaleTimeString([], {
                                  hour: "2-digit",
                                  minute: "2-digit",
                                })}
                              </>
                            ) : (
                              <span className="italic">Never connected</span>
                            )}
                          </td>

                          <td className="py-3 px-4 text-center whitespace-nowrap">
                            {d.status === "offline" ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-rose-500/10 text-rose-600 border border-rose-500/20">
                                <AlertCircle className="h-3 w-3" /> OFFLINE &gt;24H
                              </span>
                            ) : d.status === "suspended" ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/10 text-amber-600 border border-amber-500/20">
                                <PowerOff className="h-3 w-3" /> SUSPENDED (OFF)
                              </span>
                            ) : hasAssigned ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/10 text-emerald-600 border border-emerald-500/20">
                                <CheckCircle2 className="h-3 w-3" /> ACTIVE (ON)
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-500/10 text-slate-600 border border-slate-500/20">
                                <Clock className="h-3 w-3" /> IN STOCK
                              </span>
                            )}
                          </td>

                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="flex items-center justify-end gap-1.5">
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={togglingPowerId === d.id}
                                title={d.status === "suspended" ? "Turn Tracker ON (Activate)" : "Turn Tracker OFF (Suspend)"}
                                className={`h-7 text-xs px-2 ${
                                  d.status === "suspended"
                                    ? "text-emerald-600 hover:text-emerald-700 hover:bg-emerald-500/10"
                                    : "text-amber-600 hover:text-amber-700 hover:bg-amber-500/10"
                                }`}
                                onClick={() => handleToggleDevicePower(d)}
                              >
                                {d.status === "suspended" ? (
                                  <Power className="h-3.5 w-3.5 text-emerald-600" />
                                ) : (
                                  <PowerOff className="h-3.5 w-3.5 text-amber-600" />
                                )}
                              </Button>

                              <Button
                                size="sm"
                                variant="ghost"
                                title="View Installation & Assignment History"
                                className="h-7 text-xs px-2 text-muted-foreground hover:text-foreground"
                                onClick={() => handleOpenHistory(d)}
                              >
                                <History className="h-3.5 w-3.5" />
                              </Button>

                              {!hasAssigned ? (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-7 text-xs px-2.5 font-medium"
                                  onClick={() => handleOpenAssign(d)}
                                >
                                  Assign Vehicle
                                </Button>
                              ) : (
                                <>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-7 text-xs px-2 text-muted-foreground hover:text-foreground"
                                    title="Swap with replacement tracker"
                                    onClick={() => handleOpenReplace(d)}
                                  >
                                    <RefreshCw className="h-3 w-3 mr-1" />
                                    Replace
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="h-7 text-xs px-2 text-rose-600 hover:text-rose-700 hover:bg-rose-500/10"
                                    onClick={() => handleUnassign(d)}
                                  >
                                    Unassign
                                  </Button>
                                </>
                              )}
                            </div>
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

        {/* Tab 2: Health & Telematics Diagnostics */}
        <TabsContent value="health" className="space-y-4">
          <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border bg-muted/40 text-muted-foreground uppercase text-[11px]">
                  <tr>
                    <th className="py-3 px-4 font-semibold">Device & Vehicle</th>
                    <th className="py-3 px-4 font-semibold">External 12V/24V Power</th>
                    <th className="py-3 px-4 font-semibold">Internal Backup Battery</th>
                    <th className="py-3 px-4 font-semibold">GPS Satellite Quality</th>
                    <th className="py-3 px-4 font-semibold">Last Ping Age</th>
                    <th className="py-3 px-4 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filtered.map((d) => {
                    const health = d.telematics_health;
                    const hasAssigned = !!d.active_assignment;
                    const isTampered = health?.external_power === false;
                    const isLowBatt = health?.battery_voltage != null && health.battery_voltage < 3.65;
                    const isOffline = d.status === "offline" || (health?.hours_since_ping != null && health.hours_since_ping >= 24);

                    return (
                      <tr key={`health-${d.id}`} className="hover:bg-muted/20 transition-colors">
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="font-mono font-bold text-foreground text-sm">{d.imei}</div>
                          {hasAssigned ? (
                            <div className="text-[11px] text-muted-foreground flex items-center gap-1">
                              <Truck className="h-3 w-3 text-primary" />
                              {d.active_assignment?.vehicle_name} ({d.active_assignment?.vehicle_plate || "No Plate"})
                            </div>
                          ) : (
                            <span className="text-[11px] text-amber-600 font-medium">Unassigned (In Stock)</span>
                          )}
                        </td>

                        <td className="py-3 px-4 whitespace-nowrap">
                          {isTampered ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold bg-rose-500/10 text-rose-600 border border-rose-500/30">
                              <ZapOff className="h-3.5 w-3.5" />
                              POWER CUT / TAMPER
                            </span>
                          ) : health?.external_power !== undefined ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium bg-emerald-500/10 text-emerald-600 border border-emerald-500/20">
                              <Zap className="h-3.5 w-3.5" />
                              12V/24V Main Connected
                            </span>
                          ) : (
                            <span className="text-muted-foreground text-[11px]">—</span>
                          )}
                        </td>

                        <td className="py-3 px-4 whitespace-nowrap">
                          {health?.battery_voltage != null ? (
                            <div className="flex items-center gap-1.5">
                              {isLowBatt ? (
                                <BatteryWarning className="h-4 w-4 text-amber-500" />
                              ) : (
                                <Battery className="h-4 w-4 text-emerald-500" />
                              )}
                              <span className={`font-mono font-semibold ${isLowBatt ? "text-amber-600" : "text-foreground"}`}>
                                {health.battery_voltage.toFixed(2)} V
                              </span>
                              <span className="text-[10px] text-muted-foreground">
                                {health.battery_voltage >= 3.9 ? "(Full)" : health.battery_voltage >= 3.65 ? "(Normal)" : "(Low cell)"}
                              </span>
                            </div>
                          ) : (
                            <span className="text-muted-foreground text-[11px]">No battery reading</span>
                          )}
                        </td>

                        <td className="py-3 px-4 whitespace-nowrap">
                          {health?.satellite_count !== undefined ? (
                            <div className="flex items-center gap-1.5 font-mono">
                              <Radio className={`h-3.5 w-3.5 ${health.satellite_count >= 8 ? "text-emerald-500" : health.satellite_count >= 4 ? "text-amber-500" : "text-rose-500"}`} />
                              <span className="font-semibold text-foreground">
                                {health.satellite_count} Sats
                              </span>
                              <span className="text-[10px] text-muted-foreground">
                                {health.satellite_count >= 8 ? "(3D Fix)" : health.satellite_count >= 4 ? "(2D Fix)" : "(No Lock)"}
                              </span>
                            </div>
                          ) : (
                            <span className="text-muted-foreground text-[11px]">—</span>
                          )}
                        </td>

                        <td className="py-3 px-4 whitespace-nowrap font-mono text-[11px]">
                          {isOffline ? (
                            <span className="text-rose-600 font-semibold">
                              &gt; 24h Offline ({health?.hours_since_ping ? `${health.hours_since_ping}h ago` : "No ping"})
                            </span>
                          ) : health?.hours_since_ping !== undefined ? (
                            <span className="text-emerald-600 font-medium">
                              {health.hours_since_ping < 0.1
                                ? "Active (Just now)"
                                : `${health.hours_since_ping < 1 ? Math.round(health.hours_since_ping * 60) + "m ago" : health.hours_since_ping + "h ago"}`}
                            </span>
                          ) : (
                            <span className="text-muted-foreground italic">Never connected</span>
                          )}
                        </td>

                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="flex items-center justify-end gap-1.5">
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={togglingPowerId === d.id}
                              title={d.status === "suspended" ? "Turn Tracker ON (Activate)" : "Turn Tracker OFF (Suspend)"}
                              className={`h-7 text-xs px-2 ${
                                d.status === "suspended"
                                  ? "text-emerald-600 hover:text-emerald-700 hover:bg-emerald-500/10"
                                  : "text-amber-600 hover:text-amber-700 hover:bg-amber-500/10"
                              }`}
                              onClick={() => handleToggleDevicePower(d)}
                            >
                              {d.status === "suspended" ? (
                                <Power className="h-3.5 w-3.5 text-emerald-600" />
                              ) : (
                                <PowerOff className="h-3.5 w-3.5 text-amber-600" />
                              )}
                            </Button>

                            {hasAssigned && (
                              <Link
                                to="/gps/live-map"
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-border text-[11px] font-medium hover:bg-muted text-muted-foreground hover:text-foreground"
                              >
                                <MapPin className="h-3 w-3 text-primary" />
                                Track
                              </Link>
                            )}
                            {hasAssigned && (
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 text-xs px-2"
                                onClick={() => handleOpenReplace(d)}
                              >
                                Replace
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </TabsContent>

        {/* Tab 3: Installation Sign-Offs & Multi-Brand Traccar / Satellite Hardware Setup */}
        <TabsContent value="installations" className="space-y-5">
          {/* Interactive Multi-Brand 2G/4G & Satellite SMS Provisioning Helper */}
          <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/[0.04] p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                  <Satellite className="h-4 w-4 text-indigo-600" />
                  Multi-Brand 2G/4G &amp; Satellite Device Setup Wizard (Traccar)
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Connect any third-party 2G, 4G, or Dual-Mode Satellite tracker to MachineCare (<code className="font-mono">{setupHost}</code>). Offline dead-zone black-box replays are protected automatically.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-1.5 text-xs"
                  onClick={() => {
                    const allCmds = generatedSmsSteps.map((s) => `${s.label}\n${s.command}`).join("\n\n");
                    navigator.clipboard.writeText(allCmds);
                    toast.success(`Copied ${activeHardwareProfile.brand} setup commands!`);
                  }}
                >
                  <Copy className="h-3.5 w-3.5" />
                  Copy All SMS Steps
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-1.5 text-xs"
                  onClick={() => {
                    const ingestUrl = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/telemetry-ingest`;
                    navigator.clipboard.writeText(ingestUrl);
                    toast.success("Copied telemetry-ingest webhook URL!");
                  }}
                >
                  <Copy className="h-3.5 w-3.5" />
                  Copy Webhook URL
                </Button>
              </div>
            </div>

            {/* Config Controls */}
            <div className="grid gap-3 md:grid-cols-4">
              <div className="md:col-span-2">
                <Label className="text-[11px] font-semibold">1. Select Third-Party Tracker Brand / Protocol</Label>
                <Select
                  value={setupProfileId}
                  onValueChange={(val) => {
                    setSetupProfileId(val);
                    const found = GPS_HARDWARE_PROFILES.find((p) => p.id === val);
                    setSetupSmsPwd(found?.defaultSmsPassword || "");
                  }}
                >
                  <SelectTrigger className="mt-1 h-9 text-xs bg-card">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {GPS_HARDWARE_PROFILES.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.brand} — Port {p.port} ({p.transport})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label className="text-[11px] font-semibold">2. SIM APN</Label>
                <Input
                  value={setupApn}
                  onChange={(e) => setSetupApn(e.target.value)}
                  placeholder="internet"
                  className="mt-1 h-9 font-mono text-xs bg-card"
                />
              </div>

              <div>
                <Label className="text-[11px] font-semibold">3. Traccar Server Host</Label>
                <Input
                  value={setupHost}
                  onChange={(e) => setSetupHost(e.target.value)}
                  placeholder="gps.machinecare.co.tz"
                  className="mt-1 h-9 font-mono text-xs bg-card"
                />
              </div>
            </div>

            {/* Quick SIM Carrier APN Pills + Optional SMS Password */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="text-muted-foreground font-medium">Quick APN:</span>
                {SIM_APN_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => setSetupApn(preset.apn)}
                    className={`px-2 py-0.5 rounded-full border text-[10.5px] transition-colors ${
                      setupApn === preset.apn
                        ? "bg-primary text-primary-foreground border-primary font-semibold"
                        : "bg-card text-muted-foreground border-border hover:text-foreground"
                    }`}
                  >
                    {preset.label} ({preset.apn})
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] text-muted-foreground">SMS Password:</span>
                <Input
                  value={setupSmsPwd}
                  onChange={(e) => setSetupSmsPwd(e.target.value)}
                  placeholder={activeHardwareProfile.defaultSmsPassword || "(blank)"}
                  className="h-7 w-28 font-mono text-[11px] bg-card"
                />
              </div>
            </div>

            {/* Selected Hardware Capabilities Summary */}
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4 text-xs">
              <div className="rounded-lg border border-border bg-card p-3">
                <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Traccar Endpoint</div>
                <div className="font-mono font-bold text-primary text-xs mt-0.5">
                  {setupHost}:{activeHardwareProfile.port} ({activeHardwareProfile.transport})
                </div>
                <div className="text-[11px] text-muted-foreground mt-0.5 truncate" title={activeHardwareProfile.models}>
                  {activeHardwareProfile.models}
                </div>
              </div>
              <div className="rounded-lg border border-border bg-card p-3">
                <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Network &amp; Fallback</div>
                <div className="font-semibold text-foreground mt-0.5">{activeHardwareProfile.networkSupport}</div>
                <div className="text-[11px] text-muted-foreground mt-0.5">
                  Voltage: {activeHardwareProfile.voltageRange}
                </div>
              </div>
              <div className="rounded-lg border border-border bg-card p-3">
                <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Dead-Zone Black Box</div>
                <div className="font-semibold text-foreground mt-0.5">{activeHardwareProfile.offlineBlackBox}</div>
                <div className="text-[11px] text-emerald-600 dark:text-emerald-400 mt-0.5">
                  Out-of-order replay guard active
                </div>
              </div>
              <div className="rounded-lg border border-border bg-card p-3">
                <div className="text-[10px] uppercase tracking-wider text-muted-foreground">2-Way Engine Cut Relay</div>
                <div className="font-semibold text-foreground mt-0.5">
                  {activeHardwareProfile.supportsRelayCut
                    ? "Supported (Traccar engineStop)"
                    : "Tracking / Telemetry Only"}
                </div>
                <div className="text-[11px] text-muted-foreground mt-0.5">
                  Speed safety guard (&le;10 km/h)
                </div>
              </div>
            </div>

            {/* Generated Copyable SMS Commands */}
            <div className="rounded-lg border border-border bg-card p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-foreground">
                  Installer SMS / Configuration Commands — {activeHardwareProfile.brand}
                </span>
                <span className="text-[11px] text-muted-foreground">
                  Protocol: <code className="font-mono font-semibold text-foreground">{activeHardwareProfile.traccarProtocol}</code>
                </span>
              </div>
              <div className="space-y-2">
                {generatedSmsSteps.map((step, idx) => (
                  <div
                    key={idx}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-md border border-border/70 bg-muted/30 px-3 py-2"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] font-semibold text-foreground">{step.label}</div>
                      <code className="block font-mono text-xs text-primary break-all mt-0.5 select-all">
                        {step.command}
                      </code>
                      {step.note && (
                        <div className="text-[10.5px] text-muted-foreground mt-0.5">{step.note}</div>
                      )}
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-[11px] shrink-0"
                      onClick={() => {
                        navigator.clipboard.writeText(step.command);
                        toast.success("Copied SMS command!");
                      }}
                    >
                      <Copy className="h-3 w-3 mr-1" />
                      Copy
                    </Button>
                  </div>
                ))}
              </div>
              <p className="text-[11px] text-muted-foreground pt-1 border-t border-border/60">
                <strong>Dead-Zone Note:</strong> {activeHardwareProfile.deadZoneNotes}
              </p>
            </div>
          </div>

          {/* Hardware Installation Sign-Off Registry */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                <ClipboardCheck className="h-4 w-4 text-primary" />
                Technician Installation Sign-Off Certificates ({installations.length})
              </h3>
              <p className="text-xs text-muted-foreground">
                Verified wiring, GPS lock, ignition sense, engine-cut relay, fuel sensor calibration, and satellite fallback commissioning logs.
              </p>
            </div>
            <Button size="sm" onClick={() => setInstallModalOpen(true)} className="gap-1.5 text-xs">
              <Plus className="h-3.5 w-3.5" />
              Record Installation Sign-Off
            </Button>
          </div>

          {installations.length === 0 ? (
            <EmptyState
              icon={<ClipboardCheck className="h-6 w-6 text-muted-foreground" />}
              title="No installation sign-offs recorded yet"
              description="Record technician sign-offs verifying 12V/24V wiring, hidden antenna placement, engine-cut relay, and satellite fallback testing."
              action={
                <Button size="sm" onClick={() => setInstallModalOpen(true)}>
                  <Plus className="h-4 w-4 mr-1.5" />
                  Record First Installation Sign-Off
                </Button>
              }
            />
          ) : (
            <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border bg-muted/30 text-muted-foreground uppercase">
                    <tr>
                      <th className="py-3 px-4 font-semibold">Date &amp; Site</th>
                      <th className="py-3 px-4 font-semibold">Vehicle &amp; Tracker</th>
                      <th className="py-3 px-4 font-semibold">Technician</th>
                      <th className="py-3 px-4 font-semibold">Verified Checks</th>
                      <th className="py-3 px-4 font-semibold">Customer Sign-Off</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {installations.map((inst) => (
                      <tr key={inst.id} className="hover:bg-muted/20">
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="font-medium text-foreground">{formatDate(inst.installed_at)}</div>
                          <div className="text-[11px] text-muted-foreground">{inst.location_address || "Depot"}</div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-mono font-bold text-foreground">
                            {inst.vehicle?.plate_number || inst.vehicle?.name || "Vehicle"}
                          </div>
                          <div className="font-mono text-[10px] text-muted-foreground">
                            {inst.device?.model || "Tracker"} · {inst.device?.imei || "—"}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-foreground">{inst.technician_name}</div>
                          {inst.technician_phone && (
                            <div className="text-[11px] text-muted-foreground font-mono">{inst.technician_phone}</div>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex flex-wrap gap-1">
                            {inst.gps_fix_verified && (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 text-[10px] font-semibold">
                                ✓ GPS Fix
                              </span>
                            )}
                            {inst.ignition_sense_verified && (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 text-[10px] font-semibold">
                                ✓ ACC Sense
                              </span>
                            )}
                            {inst.engine_cut_relay_installed && (
                              <span className="px-1.5 py-0.5 rounded bg-rose-500/10 text-rose-700 dark:text-rose-400 text-[10px] font-semibold">
                                ✓ Engine Relay
                              </span>
                            )}
                            {inst.satellite_module_installed && (
                              <span className="px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 text-[10px] font-semibold">
                                ✓ {inst.satellite_provider || "Satellite"}
                              </span>
                            )}
                            {inst.fuel_sensor_calibrated && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-700 dark:text-amber-400 text-[10px] font-semibold">
                                ✓ LLS Fuel Calibrated
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="font-medium text-foreground">
                            {inst.customer_contact_name || "Fleet Supervisor"}
                          </div>
                          <div className="text-[10px] text-emerald-600 font-semibold">
                            {inst.customer_signature_verified ? "✓ Signed & Commissioned" : "Pending Sign-off"}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* Register Device Modal with Luhn Checksum Feedback */}
      <Dialog open={registerModalOpen} onOpenChange={setRegisterModalOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Cpu className="h-5 w-5 text-primary" />
              Register GPS Hardware Tracker
            </DialogTitle>
            <DialogDescription>
              Add a new GPS telematics tracker to your hardware inventory.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleRegister} className="space-y-3 py-2 text-xs">
            <div>
              <Label className="text-xs">Device IMEI (15 Digits) *</Label>
              <div className="relative mt-1">
                <Input
                  required
                  maxLength={18}
                  placeholder="e.g. 867823050123456"
                  value={regImei}
                  onChange={(e) => setRegImei(e.target.value)}
                  className={`font-mono text-xs pr-8 ${
                    imeiValidation
                      ? imeiValidation.valid
                        ? "border-emerald-500 focus-visible:ring-emerald-500"
                        : "border-rose-500 focus-visible:ring-rose-500"
                      : ""
                  }`}
                />
                {imeiValidation && (
                  <div className="absolute right-2.5 top-2.5">
                    {imeiValidation.valid ? (
                      <Check className="h-4 w-4 text-emerald-500" />
                    ) : (
                      <XCircle className="h-4 w-4 text-rose-500" />
                    )}
                  </div>
                )}
              </div>
              {/* Luhn algorithm feedback helper */}
              {imeiValidation && (
                <p
                  className={`text-[11px] mt-1 ${
                    imeiValidation.valid ? "text-emerald-600" : "text-rose-600"
                  }`}
                >
                  {imeiValidation.valid
                    ? "Valid 15-digit IMEI with verified Luhn checksum."
                    : imeiValidation.reason}
                </p>
              )}
              {!imeiValidation && (
                <p className="text-[11px] text-muted-foreground mt-1">
                  Standard 15-digit hardware IMEI with Luhn checksum verification.
                </p>
              )}
            </div>

            <div>
              <Label className="text-xs">Device Label / Identifier</Label>
              <Input
                placeholder="e.g. Scania G460 Tracker #1"
                value={regName}
                onChange={(e) => setRegName(e.target.value)}
                className="mt-1"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label className="text-xs">Manufacturer</Label>
                <Select value={regManufacturer} onValueChange={(val) => {
                  setRegManufacturer(val);
                  if (val === "Teltonika") setRegModel("FMC920 4G");
                  else if (val === "Concox") setRegModel("GT06 / VG02U");
                  else if (val === "Jimi IoT") setRegModel("VL103 4G+2G");
                  else if (val === "SinoTrack") setRegModel("ST-901 4G (H02)");
                  else if (val === "Ruptela") setRegModel("Pro5 4G+2G");
                  else if (val === "Queclink") setRegModel("GV350CEU 4G");
                  else if (val === "Meitrack") setRegModel("T399L 4G");
                  else if (val === "Coban") setRegModel("GPS403 4G / TK103");
                  else if (val === "Suntech") setRegModel("ST4310 4G");
                  else if (val === "Wialon IPS") setRegModel("Generic Wialon IPS");
                }}>
                  <SelectTrigger className="mt-1">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Teltonika">Teltonika (Port 5027)</SelectItem>
                    <SelectItem value="Jimi IoT">Jimi IoT / VL103 (Port 5023)</SelectItem>
                    <SelectItem value="Concox">Concox / GT06 (Port 5023)</SelectItem>
                    <SelectItem value="SinoTrack">SinoTrack / H02 (Port 5013)</SelectItem>
                    <SelectItem value="Ruptela">Ruptela (Port 5046)</SelectItem>
                    <SelectItem value="Queclink">Queclink (Port 5004)</SelectItem>
                    <SelectItem value="Meitrack">Meitrack (Port 5020)</SelectItem>
                    <SelectItem value="Suntech">Suntech (Port 5011)</SelectItem>
                    <SelectItem value="Coban">Coban / TK103 (Port 5005)</SelectItem>
                    <SelectItem value="Wialon IPS">Wialon IPS Generic (Port 5093)</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label className="text-xs">Hardware Model</Label>
                <Input
                  value={regModel}
                  onChange={(e) => setRegModel(e.target.value)}
                  className="mt-1"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label className="text-xs">SIM Phone Number</Label>
                <Input
                  placeholder="+255 7..."
                  value={regSimPhone}
                  onChange={(e) => setRegSimPhone(e.target.value)}
                  className="mt-1 font-mono text-xs"
                />
              </div>

              <div>
                <Label className="text-xs">Cellular Carrier</Label>
                <Select value={regCarrier} onValueChange={setRegCarrier}>
                  <SelectTrigger className="mt-1">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Vodacom TZ">Vodacom Tanzania</SelectItem>
                    <SelectItem value="Airtel TZ">Airtel Tanzania</SelectItem>
                    <SelectItem value="Yas / Tigo TZ">Yas / Tigo Tanzania</SelectItem>
                    <SelectItem value="Halotel TZ">Halotel Tanzania</SelectItem>
                    <SelectItem value="1NCE M2M Roaming">1NCE Multi-Network M2M</SelectItem>
                    <SelectItem value="ThingsMobile M2M">ThingsMobile Multi-Network M2M</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label className="text-xs">Connectivity Mode</Label>
                <Select value={regConnMode} onValueChange={(v) => setRegConnMode(v as "cellular" | "satellite" | "dual")}>
                  <SelectTrigger className="mt-1">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cellular">4G / GSM Cellular Only</SelectItem>
                    <SelectItem value="dual">Dual Cellular + Satellite Fallback</SelectItem>
                    <SelectItem value="satellite">Satellite Only (Iridium / ORBCOMM)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label className="text-xs">Hardware Serial Number</Label>
                <Input
                  placeholder="e.g. SN-920-884102"
                  value={regSerial}
                  onChange={(e) => setRegSerial(e.target.value)}
                  className="mt-1 font-mono text-xs"
                />
              </div>
            </div>

            {regConnMode !== "cellular" && (
              <div className="grid grid-cols-2 gap-2 rounded-lg border border-indigo-500/30 bg-indigo-500/5 p-2.5">
                <div>
                  <Label className="text-[11px]">Satellite Service (via Traccar)</Label>
                  <Select value={regSatProvider} onValueChange={setRegSatProvider}>
                    <SelectTrigger className="mt-1 h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Iridium SBD (Teltonika TSM232)">Iridium SBD (Teltonika TSM232)</SelectItem>
                      <SelectItem value="Iridium SBD DirectIP">Iridium SBD DirectIP (Port 5128)</SelectItem>
                      <SelectItem value="ORBCOMM OGx">ORBCOMM OGx (HTTP/5055)</SelectItem>
                      <SelectItem value="Globalstar IoT">Globalstar IoT (HTTP/5055)</SelectItem>
                      <SelectItem value="Skylo 3GPP NTN">Skylo 3GPP Satellite NTN</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label className="text-[11px]">Satellite Modem ID / ESN</Label>
                  <Input
                    placeholder="Iridium IMEI / ESN"
                    value={regSatModemId}
                    onChange={(e) => setRegSatModemId(e.target.value)}
                    className="mt-1 h-8 font-mono text-xs"
                  />
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-4 pt-1">
              <label className="flex items-center gap-1.5 cursor-pointer text-[11px]">
                <Checkbox checked={regRelayInstalled} onCheckedChange={(c) => setRegRelayInstalled(Boolean(c))} />
                <span>Engine Cut Relay</span>
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer text-[11px]">
                <Checkbox checked={regFuelSensor} onCheckedChange={(c) => setRegFuelSensor(Boolean(c))} />
                <span>Fuel LLS Sensor</span>
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer text-[11px]">
                <Checkbox checked={regTempSensor} onCheckedChange={(c) => setRegTempSensor(Boolean(c))} />
                <span>Temp Probe</span>
              </label>
            </div>

            <DialogFooter className="pt-2">
              <Button type="button" variant="outline" onClick={() => setRegisterModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={submittingReg || (imeiValidation && !imeiValidation.valid)}>
                {submittingReg ? "Registering..." : "Register & Sync to Traccar"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Record Installation Sign-Off Modal */}
      <Dialog open={installModalOpen} onOpenChange={setInstallModalOpen}>
        <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ClipboardCheck className="h-5 w-5 text-primary" />
              Record GPS &amp; Satellite Installation Sign-Off
            </DialogTitle>
            <DialogDescription className="text-xs">
              Certify hardware wiring, GPS lock, engine-cut relay, and satellite fallback testing.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSaveInstallationSignoff} className="space-y-3 py-1 text-xs">
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <Label className="text-xs">GPS Hardware Tracker *</Label>
                <Select value={instDeviceId} onValueChange={setInstDeviceId}>
                  <SelectTrigger className="mt-1 h-8 text-xs">
                    <SelectValue placeholder="Select tracker" />
                  </SelectTrigger>
                  <SelectContent>
                    {devices.map((d) => (
                      <SelectItem key={d.id} value={d.id}>
                        {d.name} ({d.imei.slice(-6)})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label className="text-xs">Target Vehicle *</Label>
                <Select value={instVehicleId} onValueChange={setInstVehicleId}>
                  <SelectTrigger className="mt-1 h-8 text-xs">
                    <SelectValue placeholder="Select vehicle" />
                  </SelectTrigger>
                  <SelectContent>
                    {vehicles.map((v) => (
                      <SelectItem key={v.id} value={v.id}>
                        {v.plate_number || v.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <Label className="text-xs">Installer Technician *</Label>
                <Input
                  required
                  placeholder="e.g. Juma Hassan"
                  value={instTechName}
                  onChange={(e) => setInstTechName(e.target.value)}
                  className="mt-1 h-8 text-xs"
                />
              </div>
              <div>
                <Label className="text-xs">Technician Phone</Label>
                <Input
                  placeholder="+255 7..."
                  value={instTechPhone}
                  onChange={(e) => setInstTechPhone(e.target.value)}
                  className="mt-1 h-8 text-xs font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <Label className="text-xs">Installation Site</Label>
                <Input value={instLocation} onChange={(e) => setInstLocation(e.target.value)} className="mt-1 h-8 text-xs" />
              </div>
              <div>
                <Label className="text-xs">Odometer at Install (km)</Label>
                <Input
                  type="number"
                  placeholder="e.g. 142500"
                  value={instOdo}
                  onChange={(e) => setInstOdo(e.target.value)}
                  className="mt-1 h-8 text-xs font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <Label className="text-xs">Power Wiring</Label>
                <Input value={instPowerSource} onChange={(e) => setInstPowerSource(e.target.value)} className="mt-1 h-8 text-xs" />
              </div>
              <div>
                <Label className="text-xs">Antenna Placement</Label>
                <Input value={instAntenna} onChange={(e) => setInstAntenna(e.target.value)} className="mt-1 h-8 text-xs" />
              </div>
            </div>

            <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-2">
              <div className="font-semibold text-[11px] uppercase tracking-wider text-muted-foreground">
                Commissioning Verification Checklist
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="flex items-center gap-2 cursor-pointer">
                  <Checkbox checked={instGpsVerified} onCheckedChange={(c) => setInstGpsVerified(Boolean(c))} />
                  <span>GPS 3D Satellite Lock Verified</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <Checkbox checked={instIgnVerified} onCheckedChange={(c) => setInstIgnVerified(Boolean(c))} />
                  <span>Ignition ACC Sense Verified</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <Checkbox checked={instRelay} onCheckedChange={(c) => setInstRelay(Boolean(c))} />
                  <span>Engine-Cut Relay Tested</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <Checkbox checked={instFuelCal} onCheckedChange={(c) => setInstFuelCal(Boolean(c))} />
                  <span>Fuel LLS Probe Calibrated</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer col-span-2">
                  <Checkbox checked={instSatModule} onCheckedChange={(c) => setInstSatModule(Boolean(c))} />
                  <span>Satellite Fallback Modem Installed (e.g. TSM232 Iridium)</span>
                </label>
              </div>
              {instSatModule && (
                <Input
                  value={instSatProvider}
                  onChange={(e) => setInstSatProvider(e.target.value)}
                  placeholder="Satellite provider & modem model"
                  className="h-8 text-xs mt-1 bg-background"
                />
              )}
            </div>

            <div className="grid grid-cols-2 gap-2.5 items-end">
              <div>
                <Label className="text-xs">Customer / Supervisor Witness</Label>
                <Input
                  placeholder="Full name"
                  value={instCustomerName}
                  onChange={(e) => setInstCustomerName(e.target.value)}
                  className="mt-1 h-8 text-xs"
                />
              </div>
              <label className="flex items-center gap-2 cursor-pointer pb-2">
                <Checkbox checked={instCustomerSigned} onCheckedChange={(c) => setInstCustomerSigned(Boolean(c))} />
                <span>Customer Signed Handover</span>
              </label>
            </div>

            <div>
              <Label className="text-xs">Commissioning Notes</Label>
              <Input
                placeholder="Relay location, seal number, or special instructions..."
                value={instNotes}
                onChange={(e) => setInstNotes(e.target.value)}
                className="mt-1 h-8 text-xs"
              />
            </div>

            <DialogFooter className="pt-2">
              <Button type="button" variant="outline" onClick={() => setInstallModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={submittingInstall}>
                {submittingInstall ? "Saving..." : "Save Sign-Off Certificate"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Assign Device Modal */}
      <Dialog open={assignModalOpen} onOpenChange={setAssignModalOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Truck className="h-5 w-5 text-primary" />
              Assign Tracker to Vehicle
            </DialogTitle>
            <DialogDescription>
              Link IMEI {selectedDevice?.imei} to a vehicle in your fleet.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleConfirmAssign} className="space-y-3 py-2 text-xs">
            <div>
              <Label className="text-xs">Target Vehicle *</Label>
              <Select value={assignVehicleId} onValueChange={setAssignVehicleId}>
                <SelectTrigger className="mt-1">
                  <SelectValue placeholder="Choose vehicle..." />
                </SelectTrigger>
                <SelectContent>
                  {vehicles.map((v) => (
                    <SelectItem key={v.id} value={v.id}>
                      {v.name} ({v.plate_number || "No Plate"})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div>
              <Label className="text-xs">Installation Technician *</Label>
              <Input
                required
                placeholder="e.g. Ally Mwinyi (Auto Electrician)"
                value={techName}
                onChange={(e) => setTechName(e.target.value)}
                className="mt-1"
              />
            </div>

            <div>
              <Label className="text-xs">Physical Mounting Location</Label>
              <Select value={installLocation} onValueChange={setInstallLocation}>
                <SelectTrigger className="mt-1">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Under Dashboard / OBD">Under Dashboard / OBD Port</SelectItem>
                  <SelectItem value="Behind Instrument Cluster">Behind Instrument Cluster</SelectItem>
                  <SelectItem value="Central Fuse Box">Central Fuse Box Tapped</SelectItem>
                  <SelectItem value="Engine Compartment (IP67)">Engine Compartment (IP67 Rated)</SelectItem>
                  <SelectItem value="Roof Cowl / Hidden Liner">Roof Cowl / Windshield Liner</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div>
              <Label className="text-xs">Installation Notes / Ignition Wiring</Label>
              <Input
                placeholder="e.g. ACC wire spliced to ignition relay pin 15, tamper seal #481"
                value={installNotes}
                onChange={(e) => setInstallNotes(e.target.value)}
                className="mt-1"
              />
            </div>

            <DialogFooter className="pt-2">
              <Button type="button" variant="outline" onClick={() => setAssignModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={submittingAssign}>
                {submittingAssign ? "Saving..." : "Confirm Assignment"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Replace Tracker Modal */}
      <Dialog open={replaceModalOpen} onOpenChange={setReplaceModalOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <RefreshCw className="h-5 w-5 text-primary" />
              Swap / Replace Vehicle Tracker
            </DialogTitle>
            <DialogDescription>
              Replace existing tracker {replaceTargetDevice?.imei} on vehicle{" "}
              <strong>{replaceTargetDevice?.active_assignment?.vehicle_name}</strong>.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleConfirmReplace} className="space-y-3 py-2 text-xs">
            <div>
              <Label className="text-xs">Replacement Tracker (From In-Stock Inventory) *</Label>
              {unassignedDevices.length === 0 ? (
                <div className="mt-1 p-2 rounded bg-amber-500/10 border border-amber-500/20 text-amber-700 text-[11px]">
                  No unassigned trackers available in stock. Please register a new device first.
                </div>
              ) : (
                <Select value={newDeviceId} onValueChange={setNewDeviceId}>
                  <SelectTrigger className="mt-1">
                    <SelectValue placeholder="Select available tracker..." />
                  </SelectTrigger>
                  <SelectContent>
                    {unassignedDevices.map((d) => (
                      <SelectItem key={d.id} value={d.id}>
                        {d.manufacturer} {d.model} - IMEI: {d.imei} ({d.name})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>

            <div>
              <Label className="text-xs">Replacement Reason *</Label>
              <Select value={replaceReason} onValueChange={setReplaceReason}>
                <SelectTrigger className="mt-1">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Hardware defect / failure">Hardware defect / failure</SelectItem>
                  <SelectItem value="Upgrade to 4G FMC920">Upgrade to 4G FMC920</SelectItem>
                  <SelectItem value="Physical damage / wire cut">Physical damage / wire cut</SelectItem>
                  <SelectItem value="Routine maintenance swap">Routine maintenance swap</SelectItem>
                  <SelectItem value="SIM / modem failure">SIM / modem communication failure</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div>
              <Label className="text-xs">Technician Name *</Label>
              <Input
                required
                placeholder="e.g. Juma Hamisi"
                value={replaceTechName}
                onChange={(e) => setReplaceTechName(e.target.value)}
                className="mt-1"
              />
            </div>

            <div>
              <Label className="text-xs">Replacement Notes</Label>
              <Input
                placeholder="e.g. Defective internal GPS antenna replaced with new FMC920 unit"
                value={replaceNotes}
                onChange={(e) => setReplaceNotes(e.target.value)}
                className="mt-1"
              />
            </div>

            <DialogFooter className="pt-2">
              <Button type="button" variant="outline" onClick={() => setReplaceModalOpen(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={submittingReplace || unassignedDevices.length === 0}
              >
                {submittingReplace ? "Processing Swap..." : "Confirm Replacement"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* History Audit Modal */}
      <Dialog open={historyModalOpen} onOpenChange={setHistoryModalOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <History className="h-5 w-5 text-primary" />
              Installation & Assignment Audit Log
            </DialogTitle>
            <DialogDescription>
              Complete vehicle assignment history for tracker IMEI:{" "}
              <span className="font-mono font-bold text-foreground">{historyDevice?.imei}</span> (
              {historyDevice?.name})
            </DialogDescription>
          </DialogHeader>

          <div className="py-2 text-xs">
            {historyLoading ? (
              <div className="py-8 text-center text-muted-foreground">Loading audit records...</div>
            ) : historyList.length === 0 ? (
              <div className="py-8 text-center text-muted-foreground italic">
                No past assignments recorded for this device.
              </div>
            ) : (
              <div className="space-y-3 max-h-[350px] overflow-y-auto pr-1">
                {historyList.map((item) => (
                  <div
                    key={item.id}
                    className="p-3 rounded-lg border border-border bg-muted/20 space-y-1.5"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5 font-semibold text-foreground">
                        <Truck className="h-3.5 w-3.5 text-primary" />
                        {item.vehicle_name || "Vehicle"}
                        {item.vehicle_plate && (
                          <span className="font-mono text-muted-foreground">({item.vehicle_plate})</span>
                        )}
                      </div>
                      {item.status === "active" ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/10 text-emerald-600 border border-emerald-500/20">
                          CURRENTLY ACTIVE
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-muted text-muted-foreground">
                          ARCHIVED
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-[11px] text-muted-foreground">
                      <div>
                        Installed:{" "}
                        <span className="font-mono text-foreground">
                          {formatDate(item.installed_at)}
                        </span>
                      </div>
                      <div>
                        Removed:{" "}
                        <span className="font-mono text-foreground">
                          {item.removed_at ? formatDate(item.removed_at) : "Active"}
                        </span>
                      </div>
                    </div>

                    {item.technician_name && (
                      <div className="text-[11px] text-muted-foreground">
                        Technician: <span className="text-foreground">{item.technician_name}</span>
                      </div>
                    )}

                    {item.installation_location && (
                      <div className="text-[11px] text-muted-foreground">
                        Location: <span className="text-foreground">{item.installation_location}</span>
                      </div>
                    )}

                    {item.installation_notes && (
                      <div className="text-[11px] text-muted-foreground italic bg-background/50 p-1.5 rounded border border-border">
                        Notes: {item.installation_notes}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setHistoryModalOpen(false)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
