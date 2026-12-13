import { useEffect, useState, useMemo, useCallback } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { PageLoader, EmptyState } from "@/components/PageLoader";
import { GpsNavHeader } from "./GpsNavHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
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
import { Checkbox } from "@/components/ui/checkbox";
import {
  getGpsDevices,
  registerGpsDevice,
  updateGpsDevice,
  deleteGpsDevice,
  bulkImportGpsDevices,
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
  getTraccarBridgeHealth,
  getUnmappedImeiPings,
  deleteUnmappedImeiPing,
  listOrgIngestApiKeys,
  createOrgIngestApiKey,
  revokeOrgIngestApiKey,
  escapeHtml,
  type GpsDevice,
  type DeviceAssignmentHistoryItem,
  type GpsInstallationRecord,
  type GpsBridgeHealth,
  type GpsUnmappedPing,
  type OrgIngestApiKey,
  GPS_HARDWARE_PROFILES,
  SIM_APN_PRESETS,
  generateTrackerSmsCommands,
} from "@/services/gpsService";
import { isWorkshopAssetCategory } from "@/lib/fleet-metadata";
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
  Smartphone,
  Layers,
  Activity,
  Zap,
  ZapOff,
  Battery,
  BatteryWarning,
  RefreshCw,
  History,
  MapPin,
  Check,
  XCircle,
  Power,
  PowerOff,
  Satellite,
  ClipboardCheck,
  Copy,
  Pencil,
  Trash2,
  Upload,
  KeyRound,
  Inbox,
  Code2,
  Printer,
  Wifi,
  WifiOff,
  Signal,
} from "lucide-react";
import { toast } from "sonner";

const TELTONIKA_QUICK_MODELS = [
  { label: "FMC920 (4G LTE)", model: "FMC920 4G", mode: "cellular" as const },
  { label: "FMC130 (4G + Relay/CAN)", model: "FMC130 4G", mode: "cellular" as const },
  { label: "FMM130 (LTE-M/2G)", model: "FMM130 LTE-M", mode: "cellular" as const },
  { label: "FMB920 (2G Compact)", model: "FMB920 2G", mode: "cellular" as const },
  { label: "FMC650 + TSM232 (Dual Sat)", model: "FMC650 + TSM232", mode: "dual" as const },
];

function guessManufacturerFromProtocol(protocol?: string | null): string {
  const p = (protocol || "").toLowerCase();
  if (p.includes("teltonika")) return "Teltonika";
  if (p.includes("gt06")) return "Concox";
  if (p.includes("h02")) return "SinoTrack";
  if (p.includes("ruptela")) return "Ruptela";
  if (p.includes("gl200")) return "Queclink";
  if (p.includes("meitrack")) return "Meitrack";
  if (p.includes("suntech")) return "Suntech";
  if (p.includes("gps103") || p.includes("tk103") || p.includes("coban")) return "Coban";
  if (p.includes("wialon")) return "Wialon IPS";
  if (p.includes("iridium")) return "Iridium SBD";
  if (p.includes("osmand")) return "OsmAnd";
  return "Teltonika";
}

export default function GpsDevices() {
  const { organisation, profile } = useAuth();
  const orgId = organisation?.id || profile?.organisation_id || "";

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [devices, setDevices] = useState<GpsDevice[]>([]);
  const [installations, setInstallations] = useState<GpsInstallationRecord[]>([]);
  const [vehicles, setVehicles] = useState<{ id: string; name: string; plate_number: string | null }[]>([]);
  const [bridgeHealth, setBridgeHealth] = useState<GpsBridgeHealth | null>(null);
  const [unmappedPings, setUnmappedPings] = useState<GpsUnmappedPing[]>([]);
  const [apiKeys, setApiKeys] = useState<OrgIngestApiKey[]>([]);

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [activeTab, setActiveTab] = useState("inventory");
  const [syncingDeviceId, setSyncingDeviceId] = useState<string | null>(null);
  const [togglingPowerId, setTogglingPowerId] = useState<string | null>(null);

  // Register Modal
  const [registerModalOpen, setRegisterModalOpen] = useState(false);
  const [submittingReg, setSubmittingReg] = useState(false);
  const [regImei, setRegImei] = useState("");
  const [regName, setRegName] = useState("");
  const [regManufacturer, setRegManufacturer] = useState("Teltonika");
  const [regModel, setRegModel] = useState("FMC920 4G");
  const [regSimPhone, setRegSimPhone] = useState("");
  const [regCarrier, setRegCarrier] = useState("Vodacom TZ");
  const [regSimIccid, setRegSimIccid] = useState("");
  const [regSimApn, setRegSimApn] = useState("internet");
  const [regSimExpiry, setRegSimExpiry] = useState("");
  const [regSerial, setRegSerial] = useState("");
  const [regConnMode, setRegConnMode] = useState<"cellular" | "satellite" | "dual">("cellular");
  const [regSatProvider, setRegSatProvider] = useState("Iridium SBD (Teltonika TSM232)");
  const [regSatModemId, setRegSatModemId] = useState("");
  const [regRelayInstalled, setRegRelayInstalled] = useState(false);
  const [regFuelSensor, setRegFuelSensor] = useState(false);
  const [regTempSensor, setRegTempSensor] = useState(false);

  // Edit Device Modal
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editingDevice, setEditingDevice] = useState<GpsDevice | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editName, setEditName] = useState("");
  const [editManufacturer, setEditManufacturer] = useState("Teltonika");
  const [editModel, setEditModel] = useState("");
  const [editSimPhone, setEditSimPhone] = useState("");
  const [editCarrier, setEditCarrier] = useState("Vodacom TZ");
  const [editSimIccid, setEditSimIccid] = useState("");
  const [editSimApn, setEditSimApn] = useState("");
  const [editSimExpiry, setEditSimExpiry] = useState("");
  const [editConnMode, setEditConnMode] = useState<"cellular" | "satellite" | "dual">("cellular");
  const [editSatProvider, setEditSatProvider] = useState("Iridium SBD (Teltonika TSM232)");
  const [editSatModemId, setEditSatModemId] = useState("");
  const [editRelayInstalled, setEditRelayInstalled] = useState(false);
  const [editFuelSensor, setEditFuelSensor] = useState(false);
  const [editTempSensor, setEditTempSensor] = useState(false);

  // Bulk CSV Import Modal
  const [bulkModalOpen, setBulkModalOpen] = useState(false);
  const [bulkCsvText, setBulkCsvText] = useState("");
  const [importingBulk, setImportingBulk] = useState(false);
  const [bulkResult, setBulkResult] = useState<{ imported: number; skipped: number; errors: string[] } | null>(null);

  // Raw Packet / Teltonika I/O Inspector Modal
  const [inspectModalOpen, setInspectModalOpen] = useState(false);
  const [inspectTitle, setInspectTitle] = useState("");
  const [inspectPayload, setInspectPayload] = useState<Record<string, any> | null>(null);

  // Webhook API Key State
  const [newKeyName, setNewKeyName] = useState("Traccar / Teltonika Webhook");
  const [creatingKey, setCreatingKey] = useState(false);
  const [createdPlainKey, setCreatedPlainKey] = useState<string | null>(null);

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

  const loadData = useCallback(
    async (silent = false) => {
      if (!orgId) return;
      if (!silent) setLoading(true);
      else setRefreshing(true);
      try {
        const [devs, installs, machinesRes, healthRes, unmappedRes, keysRes] = await Promise.all([
          getGpsDevices(orgId),
          getGpsInstallations(orgId),
          (supabase as any)
            .from("machines")
            .select("id, name, plate_number, category, notes")
            .eq("organisation_id", orgId)
            .order("name"),
          getTraccarBridgeHealth(),
          getUnmappedImeiPings(60),
          listOrgIngestApiKeys(orgId),
        ]);

        const fleetVehicles = ((machinesRes.data || []) as any[])
          .filter((m) => !isWorkshopAssetCategory(m.category, m.notes))
          .map((m) => ({ id: m.id, name: m.name, plate_number: m.plate_number }));

        setDevices(devs);
        setInstallations(installs);
        setVehicles(fleetVehicles);
        setBridgeHealth(healthRes);
        setUnmappedPings(unmappedRes);
        setApiKeys(keysRes);
      } catch {
        toast.error("Failed to load GPS devices");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [orgId]
  );

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  // Debounced Realtime updates for gps_devices & gps_unmapped_pings
  useEffect(() => {
    if (!orgId) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const scheduleReload = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void loadData(true), 1500);
    };

    const ch = supabase
      .channel(`gps-devices-live-${orgId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "gps_devices", filter: `organisation_id=eq.${orgId}` },
        scheduleReload
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "gps_unmapped_pings" },
        scheduleReload
      )
      .subscribe();

    return () => {
      if (timer) clearTimeout(timer);
      void supabase.removeChannel(ch);
    };
  }, [orgId, loadData]);

  const metrics = useMemo(() => computeDeviceHealthSummary(devices), [devices]);

  const imeiValidation = useMemo(() => {
    if (!regImei.trim()) return null;
    return validateImei(regImei.trim());
  }, [regImei]);

  const unassignedDevices = useMemo(
    () => devices.filter((d) => !d.active_assignment && d.status !== "decommissioned"),
    [devices]
  );

  const filtered = useMemo(() => {
    return devices.filter((d) => {
      const offlineThresholdHrs = d.connectivity_mode === "satellite" ? 12 : 2;
      const isOffline =
        d.status === "offline" ||
        (Boolean(d.active_assignment) && !d.last_communication_at && d.telematics_health?.hours_since_ping == null) ||
        (d.telematics_health?.hours_since_ping != null &&
          d.telematics_health.hours_since_ping >= offlineThresholdHrs);

      if (statusFilter === "assigned" && !d.active_assignment) return false;
      if (statusFilter === "unassigned" && d.active_assignment) return false;
      if (statusFilter === "offline" && !isOffline) return false;
      if (statusFilter === "tamper" && d.telematics_health?.external_power !== false) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        const matchImei = d.imei.toLowerCase().includes(q);
        const matchName = d.name.toLowerCase().includes(q);
        const matchModel = `${d.manufacturer} ${d.model}`.toLowerCase().includes(q);
        const matchSim = (d.sim_phone_number || "").toLowerCase().includes(q) || (d.sim_iccid || "").toLowerCase().includes(q);
        const matchVehicle =
          d.active_assignment?.vehicle_name?.toLowerCase().includes(q) ||
          d.active_assignment?.vehicle_plate?.toLowerCase().includes(q);
        if (!matchImei && !matchName && !matchModel && !matchSim && !matchVehicle) return false;
      }
      return true;
    });
  }, [devices, statusFilter, search]);

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orgId) return;

    const validation = validateImei(regImei.trim());
    if (!validation.valid) {
      toast.error(validation.reason || "Invalid IMEI format");
      return;
    }

    setSubmittingReg(true);
    try {
      const res = await registerGpsDevice(orgId, {
        imei: regImei.trim(),
        name: regName.trim() || `${regManufacturer} (${regImei.slice(-4)})`,
        manufacturer: regManufacturer,
        model: regModel,
        sim_phone_number: regSimPhone.trim() || undefined,
        sim_carrier: regCarrier,
        sim_iccid: regSimIccid.trim() || undefined,
        sim_apn: regSimApn.trim() || undefined,
        sim_bundle_expires_at: regSimExpiry || null,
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
          : "GPS/Satellite tracker registered (ready for Traccar Bridge sync)!"
      );
      setRegisterModalOpen(false);
      setRegImei("");
      setRegName("");
      setRegSerial("");
      setRegSimPhone("");
      setRegSimIccid("");
      setRegSimExpiry("");
      setRegConnMode("cellular");
      setRegSatModemId("");
      setRegRelayInstalled(false);
      setRegFuelSensor(false);
      setRegTempSensor(false);
      void loadData(true);
    } catch (err: any) {
      toast.error(err.message || "Failed to register GPS device");
    } finally {
      setSubmittingReg(false);
    }
  };

  const handleOpenEditDevice = (dev: GpsDevice) => {
    setEditingDevice(dev);
    setEditName(dev.name);
    setEditManufacturer(dev.manufacturer || "Teltonika");
    setEditModel(dev.model || "");
    setEditSimPhone(dev.sim_phone_number || "");
    setEditCarrier(dev.sim_carrier || "Vodacom TZ");
    setEditSimIccid(dev.sim_iccid || "");
    setEditSimApn(dev.sim_apn || "internet");
    setEditSimExpiry(dev.sim_bundle_expires_at ? dev.sim_bundle_expires_at.slice(0, 10) : "");
    setEditConnMode(dev.connectivity_mode || "cellular");
    setEditSatProvider(dev.satellite_provider || "Iridium SBD (Teltonika TSM232)");
    setEditSatModemId(dev.satellite_modem_id || "");
    setEditRelayInstalled(Boolean(dev.engine_cut_relay_installed));
    setEditFuelSensor(Boolean(dev.fuel_sensor_installed));
    setEditTempSensor(Boolean(dev.temp_sensor_installed));
    setEditModalOpen(true);
  };

  const handleSaveEditDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingDevice) return;
    setSavingEdit(true);
    try {
      const res = await updateGpsDevice(editingDevice.id, {
        name: editName.trim() || editingDevice.name,
        manufacturer: editManufacturer,
        model: editModel.trim() || editingDevice.model,
        sim_phone_number: editSimPhone.trim() || null,
        sim_carrier: editCarrier,
        sim_iccid: editSimIccid.trim() || null,
        sim_apn: editSimApn.trim() || null,
        sim_bundle_expires_at: editSimExpiry || null,
        connectivity_mode: editConnMode,
        satellite_provider: editConnMode === "cellular" ? null : editSatProvider,
        satellite_modem_id: editConnMode === "cellular" ? null : editSatModemId.trim() || null,
        engine_cut_relay_installed: editRelayInstalled,
        fuel_sensor_installed: editFuelSensor,
        temp_sensor_installed: editTempSensor,
      });
      if (!res.success) throw new Error(res.error || "Update failed");
      toast.success(`Updated tracker ${editingDevice.imei}`);
      setEditModalOpen(false);
      setEditingDevice(null);
      void loadData(true);
    } catch (err: any) {
      toast.error(err.message || "Failed to update tracker");
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteDevice = async (dev: GpsDevice) => {
    if (
      !window.confirm(
        `Delete tracker ${dev.imei} (${dev.name})?${
          dev.active_assignment
            ? ` This will also unlink it from ${dev.active_assignment.vehicle_plate || dev.active_assignment.vehicle_name}.`
            : ""
        }`
      )
    ) {
      return;
    }
    const res = await deleteGpsDevice(dev.id);
    if (res.success) {
      toast.success(`Tracker ${dev.imei} removed`);
      void loadData(true);
    } else {
      toast.error(res.error || "Failed to delete tracker");
    }
  };

  const handleRegisterFromUnmapped = (ping: GpsUnmappedPing) => {
    const mfr = guessManufacturerFromProtocol(ping.protocol);
    setRegImei(ping.imei);
    setRegName(`${mfr} ${ping.imei.slice(-6)}`);
    setRegManufacturer(mfr);
    setRegModel(mfr === "Teltonika" ? "FMC920 4G" : mfr);
    setRegConnMode(ping.protocol.toLowerCase().includes("iridium") ? "satellite" : "cellular");
    setRegisterModalOpen(true);
  };

  const handleDismissUnmapped = async (ping: GpsUnmappedPing) => {
    const res = await deleteUnmappedImeiPing(ping.id);
    if (res.success) {
      toast.success(`Dismissed unmapped ping ${ping.imei}`);
      void loadData(true);
    } else {
      toast.error(res.error || "Failed to dismiss");
    }
  };

  const handleRunBulkImport = async () => {
    if (!orgId || !bulkCsvText.trim()) {
      toast.error("Paste at least one CSV row to import.");
      return;
    }
    const lines = bulkCsvText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    const parsedRows: Array<{
      imei: string;
      name: string;
      manufacturer?: string;
      model?: string;
      sim_phone_number?: string;
      sim_carrier?: string;
      sim_iccid?: string;
    }> = [];

    for (let i = 0; i < lines.length; i++) {
      const cols = lines[i].split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
      if (i === 0 && cols[0].toLowerCase().includes("imei")) continue;
      if (!cols[0]) continue;
      parsedRows.push({
        imei: cols[0],
        name: cols[1] || "",
        manufacturer: cols[2] || "Teltonika",
        model: cols[3] || "FMC920 4G",
        sim_phone_number: cols[4] || undefined,
        sim_carrier: cols[5] || "Vodacom TZ",
        sim_iccid: cols[6] || undefined,
      });
    }

    if (parsedRows.length === 0) {
      toast.error("No valid rows found. Format: imei,name,manufacturer,model,sim_phone,sim_carrier,sim_iccid");
      return;
    }

    setImportingBulk(true);
    try {
      const res = await bulkImportGpsDevices(orgId, parsedRows);
      setBulkResult(res);
      if (res.imported > 0) {
        toast.success(`Imported ${res.imported} GPS tracker(s)${res.skipped ? ` (${res.skipped} skipped)` : ""}`);
        void loadData(true);
      } else {
        toast.warning(`0 imported, ${res.skipped} skipped — check validation errors below.`);
      }
    } finally {
      setImportingBulk(false);
    }
  };

  const handleGenerateApiKey = async () => {
    if (!orgId) return;
    setCreatingKey(true);
    try {
      const res = await createOrgIngestApiKey(orgId, newKeyName || "Traccar / Teltonika Webhook");
      if (!res.success || !res.plainKey) {
        toast.error(res.error || "Failed to generate webhook API key");
        return;
      }
      setCreatedPlainKey(res.plainKey);
      toast.success("Webhook API key generated! Copy it now — it will not be shown again.");
      void loadData(true);
    } finally {
      setCreatingKey(false);
    }
  };

  const handleRevokeApiKey = async (keyId: string, keyName: string) => {
    if (!window.confirm(`Revoke webhook API key "${keyName}"? Trackers using this key will stop authenticating.`)) {
      return;
    }
    const res = await revokeOrgIngestApiKey(keyId);
    if (res.success) {
      toast.success("API key revoked");
      void loadData(true);
    } else {
      toast.error(res.error || "Failed to revoke API key");
    }
  };

  const handleSyncToTraccar = async (dev: GpsDevice) => {
    setSyncingDeviceId(dev.id);
    try {
      const res = await syncDeviceWithTraccar(dev.id);
      if (res.traccarDeviceId) {
        toast.success(`Linked ${dev.imei} to Traccar Device #${res.traccarDeviceId}`);
        void loadData(true);
      } else {
        toast.info(res.message || "Queued for VPS Traccar Bridge auto-sync.");
      }
    } finally {
      setSyncingDeviceId(null);
    }
  };

  const handleSaveInstallationSignoff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orgId || !instDeviceId || !instVehicleId || !instTechName.trim()) {
      toast.error("Please select a device, vehicle, and technician name.");
      return;
    }
    setSubmittingInstall(true);
    try {
      const res = await createGpsInstallation(orgId, {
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
      toast.success("Hardware installation sign-off recorded & vehicle odometer calibrated!");
      setInstallModalOpen(false);
      setInstNotes("");
      setInstOdo("");
      void loadData(true);
    } catch (err: any) {
      toast.error(err.message || "Failed to save installation sign-off");
    } finally {
      setSubmittingInstall(false);
    }
  };

  const handlePrintCommissioningCertificate = (inst: GpsInstallationRecord) => {
    const win = window.open("", "_blank", "width=820,height=900");
    if (!win) {
      toast.error("Popup blocked — please allow popups to print certificates.");
      return;
    }
    const orgName = escapeHtml(organisation?.name || "MachineCare Tracking");
    const plate = escapeHtml(inst.vehicle?.plate_number || inst.vehicle?.name || "Vehicle");
    const vehName = escapeHtml(inst.vehicle?.name || "");
    const model = escapeHtml(inst.device?.model || "GPS Tracker");
    const imei = escapeHtml(inst.device?.imei || "—");
    const tech = escapeHtml(inst.technician_name);
    const techPhone = escapeHtml(inst.technician_phone || "—");
    const loc = escapeHtml(inst.location_address || "Depot");
    const power = escapeHtml(inst.power_source || "12V/24V + ACC");
    const antenna = escapeHtml(inst.antenna_placement || "Hidden Dash");
    const witness = escapeHtml(inst.customer_contact_name || "Fleet Supervisor");
    const notes = escapeHtml(inst.notes || "None");
    const odo = inst.odometer_at_install ? `${Number(inst.odometer_at_install).toLocaleString()} km` : "—";
    const dateStr = escapeHtml(formatDate(inst.installed_at));

    const checks = [
      ["GPS 3D Satellite Lock", inst.gps_fix_verified],
      ["Ignition ACC Sense", inst.ignition_sense_verified],
      ["Engine-Cut Relay Tested", inst.engine_cut_relay_installed],
      ["Fuel LLS Probe Calibrated", Boolean(inst.fuel_sensor_calibrated)],
      [`Satellite Module (${escapeHtml(inst.satellite_provider || "N/A")})`, Boolean(inst.satellite_module_installed)],
    ]
      .map(
        ([label, ok]) =>
          `<tr><td style="padding:8px;border:1px solid #cbd5e1">${label}</td><td style="padding:8px;border:1px solid #cbd5e1;font-weight:700;color:${
            ok ? "#059669" : "#64748b"
          }">${ok ? "VERIFIED" : "N/A"}</td></tr>`
      )
      .join("");

    win.document.write(`<!doctype html><html><head><title>GPS Installation Certificate — ${plate}</title>
      <style>body{font-family:system-ui,-apple-system,sans-serif;padding:32px;color:#0f172a}
      h1{font-size:20px;margin:0} .muted{color:#64748b;font-size:12px}
      table{width:100%;border-collapse:collapse;margin-top:16px;font-size:13px}
      .box{border:1px solid #cbd5e1;border-radius:8px;padding:16px;margin-top:16px}
      .grid{display:grid;grid-template-columns:1fr 1fr;gap:12px;font-size:13px}</style></head>
      <body>
        <div style="display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid #0f172a;padding-bottom:12px">
          <div><h1>GPS &amp; Telematics Commissioning Certificate</h1><div class="muted">${orgName}</div></div>
          <div style="text-align:right;font-size:12px"><div><strong>Date:</strong> ${dateStr}</div><div><strong>Site:</strong> ${loc}</div></div>
        </div>
        <div class="box"><div class="grid">
          <div><strong>Vehicle Plate / Name:</strong><br/>${plate}${vehName && vehName !== plate ? ` (${vehName})` : ""}</div>
          <div><strong>Tracker Model &amp; IMEI:</strong><br/>${model} · <code>${imei}</code></div>
          <div><strong>Odometer at Install:</strong><br/>${odo}</div>
          <div><strong>Power &amp; Antenna:</strong><br/>${power} / ${antenna}</div>
          <div><strong>Installer Technician:</strong><br/>${tech} (${techPhone})</div>
          <div><strong>Customer Witness:</strong><br/>${witness} (${inst.customer_signature_verified ? "Signed" : "Pending"})</div>
        </div></div>
        <table><thead><tr style="background:#f1f5f9"><th style="text-align:left;padding:8px;border:1px solid #cbd5e1">Commissioning Check</th><th style="text-align:left;padding:8px;border:1px solid #cbd5e1">Status</th></tr></thead><tbody>${checks}</tbody></table>
        <div class="box"><strong>Notes:</strong> ${notes}</div>
        <div style="margin-top:48px;display:flex;justify-content:space-between;font-size:12px">
          <div style="width:42%;border-top:1px solid #334155;padding-top:6px">Technician Signature (${tech})</div>
          <div style="width:42%;border-top:1px solid #334155;padding-top:6px">Fleet Manager / Client Signature (${witness})</div>
        </div>
      </body></html>`);
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 250);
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
    if (!orgId || !selectedDevice) return;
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
        orgId,
        selectedDevice.id,
        assignVehicleId,
        techName.trim(),
        installNotes.trim(),
        installLocation
      );

      if (!res.success) throw new Error(res.error || "Assignment failed");

      toast.success("GPS Tracker assigned to vehicle successfully!");
      setAssignModalOpen(false);
      setSelectedDevice(null);
      void loadData(true);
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
      void loadData(true);
    } catch (err: any) {
      toast.error(err.message || "Failed to unassign device");
    }
  };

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
      toast.success(isSuspended ? "Tracker activated (synced to Traccar)" : "Tracker suspended (synced to Traccar)");
      await loadData(true);
    } catch (err: any) {
      toast.error(err.message || "Failed to toggle tracker power state");
    } finally {
      setTogglingPowerId(null);
    }
  };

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
    if (!orgId || !replaceTargetDevice || !replaceTargetDevice.active_assignment) return;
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
        orgId,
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
      void loadData(true);
    } catch (err: any) {
      toast.error(err.message || "Failed to replace device");
    } finally {
      setSubmittingReplace(false);
    }
  };

  const handleOpenHistory = async (dev: GpsDevice) => {
    setHistoryDevice(dev);
    setHistoryModalOpen(true);
    setHistoryLoading(true);
    try {
      const items = await getDeviceAssignmentHistory(dev.id);
      setHistoryList(items);
    } catch {
      toast.error("Failed to load history audit log");
    } finally {
      setHistoryLoading(false);
    }
  };

  if (loading) return <PageLoader />;

  const webhookIngestUrl = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/telemetry-ingest`;

  return (
    <div className="space-y-4 p-6">
      <GpsNavHeader />

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4">
        <div>
          <div className="flex items-center gap-2">
            <Cpu className="h-6 w-6 text-primary" />
            <h1 className="text-xl font-bold tracking-tight text-foreground">
              GPS Hardware, Teltonika I/O &amp; Traccar Provisioning
            </h1>
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">
            Register Luhn-verified IMEIs, inspect raw Teltonika Codec 8/8E packets, manage SIM cards, webhook API keys, and live Traccar connectivity.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={refreshing}
            onClick={() => void loadData(true)}
            className="gap-1.5 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setBulkResult(null);
              setBulkModalOpen(true);
            }}
            className="gap-1.5 text-xs"
          >
            <Upload className="h-3.5 w-3.5" />
            Bulk CSV Import
          </Button>
          <Button size="sm" onClick={() => setRegisterModalOpen(true)} className="gap-1.5 text-xs">
            <Plus className="h-4 w-4" />
            Register GPS Tracker
          </Button>
        </div>
      </div>

      {/* Live Traccar & VPS Bridge Health Banner */}
      <div
        className={`rounded-xl border px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs ${
          bridgeHealth?.traccar_reachable && bridgeHealth?.bridge_online
            ? "border-emerald-500/30 bg-emerald-500/[0.05]"
            : bridgeHealth?.traccar_configured
            ? "border-amber-500/30 bg-amber-500/[0.05]"
            : "border-sky-500/30 bg-sky-500/[0.05]"
        }`}
      >
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-2">
            {bridgeHealth?.traccar_reachable ? (
              <Wifi className="h-4 w-4 text-emerald-600" />
            ) : (
              <WifiOff className="h-4 w-4 text-amber-600" />
            )}
            <div>
              <span className="font-bold text-foreground">Traccar Server: </span>
              {bridgeHealth?.traccar_reachable ? (
                <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                  Connected{bridgeHealth.traccar_version ? ` (v${bridgeHealth.traccar_version})` : ""}
                </span>
              ) : bridgeHealth?.traccar_configured ? (
                <span className="text-rose-600 font-semibold">
                  Unreachable ({bridgeHealth.traccar_error || "Check VPS / Firewall"})
                </span>
              ) : (
                <span className="text-sky-700 dark:text-sky-400 font-semibold">
                  Ready for live TRACCAR_API_URL &amp; credentials
                </span>
              )}
            </div>
          </div>

          <div className="h-4 w-px bg-border hidden sm:block" />

          <div className="flex items-center gap-2">
            <Radio
              className={`h-4 w-4 ${
                bridgeHealth?.bridge_online && bridgeHealth?.bridge_ws_connected
                  ? "text-emerald-600 animate-pulse"
                  : "text-muted-foreground"
              }`}
            />
            <div>
              <span className="font-bold text-foreground">VPS Bridge: </span>
              {bridgeHealth?.bridge_online ? (
                <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                  Online ({bridgeHealth.bridge_heartbeat?.devices_synced ?? 0} synced ·{" "}
                  {bridgeHealth.bridge_heartbeat?.positions_last_minute ?? 0} pos/min)
                </span>
              ) : (
                <span className="text-muted-foreground">Awaiting VPS bridge heartbeat</span>
              )}
            </div>
          </div>

          {unmappedPings.length > 0 && (
            <>
              <div className="h-4 w-px bg-border hidden sm:block" />
              <button
                type="button"
                onClick={() => setActiveTab("unmapped")}
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold hover:bg-amber-500/25"
              >
                <Inbox className="h-3.5 w-3.5" />
                {unmappedPings.length} Unmapped IMEI Ping(s) — Click to Pair
              </button>
            </>
          )}
        </div>

        <span className="text-[11px] font-mono text-muted-foreground">
          Teltonika TCP/UDP Port 5027 · Codec 8/8E + Codec 12
        </span>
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
          <p className="text-[11px] text-muted-foreground mt-0.5">{metrics.healthy} healthy online</p>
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
            <span>Offline (&gt;2h)</span>
            <AlertCircle className="h-4 w-4 text-rose-500" />
          </div>
          <p className="mt-1.5 text-2xl font-bold tracking-tight text-rose-600">{metrics.offlineOver24h}</p>
          <p className="text-[11px] text-muted-foreground mt-0.5">2h GSM / 12h Satellite</p>
        </div>

        <div className="rounded-xl border border-border bg-card p-3 shadow-sm">
          <div className="flex items-center justify-between text-muted-foreground text-[11px] font-medium uppercase">
            <span>Power Cut / Tamper</span>
            <ZapOff className="h-4 w-4 text-rose-500" />
          </div>
          <p className="mt-1.5 text-2xl font-bold tracking-tight text-rose-600">{metrics.powerCutTamper}</p>
          <p className="text-[11px] text-muted-foreground mt-0.5">12V/24V main line cut</p>
        </div>

        <div className="rounded-xl border border-border bg-card p-3 shadow-sm">
          <div className="flex items-center justify-between text-muted-foreground text-[11px] font-medium uppercase">
            <span>Low Backup Cell</span>
            <BatteryWarning className="h-4 w-4 text-amber-500" />
          </div>
          <p className="mt-1.5 text-2xl font-bold tracking-tight text-amber-600">{metrics.lowBackupBattery}</p>
          <p className="text-[11px] text-muted-foreground mt-0.5">&lt; 3.65V internal LiPo</p>
        </div>
      </div>

      {/* Tabs Navigation */}
      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList className="bg-muted flex-wrap h-auto">
            <TabsTrigger value="inventory" className="gap-1.5 text-xs">
              <Cpu className="h-3.5 w-3.5" />
              Inventory &amp; Assignments
            </TabsTrigger>
            <TabsTrigger value="health" className="gap-1.5 text-xs">
              <Activity className="h-3.5 w-3.5" />
              Dual Voltage &amp; Diagnostics
            </TabsTrigger>
            <TabsTrigger value="unmapped" className="gap-1.5 text-xs">
              <Inbox className="h-3.5 w-3.5" />
              Unmapped IMEI Inbox
              {unmappedPings.length > 0 && (
                <span className="ml-1 px-1.5 py-0.2 rounded-full bg-amber-500 text-white text-[10px] font-bold">
                  {unmappedPings.length}
                </span>
              )}
            </TabsTrigger>
            <TabsTrigger value="installations" className="gap-1.5 text-xs">
              <ClipboardCheck className="h-3.5 w-3.5" />
              Setup Wizard, API Keys &amp; Sign-Offs
            </TabsTrigger>
          </TabsList>

          {(activeTab === "inventory" || activeTab === "health") && (
            <div className="flex flex-1 flex-wrap items-center justify-end gap-3 min-w-[260px]">
              <div className="relative min-w-[210px]">
                <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  placeholder="Search IMEI, model, SIM, plate..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="pl-8 h-8 text-xs"
                />
              </div>

              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="w-[175px] h-8 text-xs">
                  <Filter className="h-3.5 w-3.5 mr-1.5 text-muted-foreground" />
                  <SelectValue placeholder="Status Filter" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Trackers ({devices.length})</SelectItem>
                  <SelectItem value="assigned">Active on Fleet ({metrics.active})</SelectItem>
                  <SelectItem value="unassigned">In Stock ({metrics.unassigned})</SelectItem>
                  <SelectItem value="offline">Offline &gt;2h ({metrics.offlineOver24h})</SelectItem>
                  <SelectItem value="tamper">Power Cut Alerts ({metrics.powerCutTamper})</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
        </div>

        {/* Tab 1: Inventory & Assignments */}
        <TabsContent value="inventory" className="space-y-4">
          {filtered.length === 0 ? (
            <EmptyState
              icon={<Cpu className="h-6 w-6 text-muted-foreground" />}
              title="No GPS devices found"
              description="Register your Teltonika FMC920/FMC130, Concox, Jimi IoT, or Ruptela trackers — or import a batch CSV."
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
                      <th className="py-3 px-4 font-semibold">Model &amp; Protocol</th>
                      <th className="py-3 px-4 font-semibold">Assigned Vehicle</th>
                      <th className="py-3 px-4 font-semibold">SIM Card &amp; Traccar</th>
                      <th className="py-3 px-4 font-semibold">Last Ping</th>
                      <th className="py-3 px-4 font-semibold text-center">Status</th>
                      <th className="py-3 px-4 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {filtered.map((d) => {
                      const hasAssigned = !!d.active_assignment;
                      const offlineThresholdHrs = d.connectivity_mode === "satellite" ? 12 : 2;
                      const isOffline =
                        d.status === "offline" ||
                        (d.telematics_health?.hours_since_ping != null &&
                          d.telematics_health.hours_since_ping >= offlineThresholdHrs);

                      return (
                        <tr key={d.id} className="hover:bg-muted/20 transition-colors">
                          <td className="py-3 px-4 whitespace-nowrap">
                            <div className="font-mono font-bold text-foreground text-sm flex items-center gap-1.5">
                              {d.imei}
                            </div>
                            <div className="text-[11px] text-muted-foreground flex items-center gap-1.5">
                              <span>{d.name}</span>
                              {d.engine_cut_relay_installed && (
                                <span className="px-1 py-0.2 rounded bg-rose-500/10 text-rose-600 text-[9px] font-semibold">
                                  RELAY
                                </span>
                              )}
                              {d.fuel_sensor_installed && (
                                <span className="px-1 py-0.2 rounded bg-amber-500/10 text-amber-600 text-[9px] font-semibold">
                                  LLS
                                </span>
                              )}
                              {d.temp_sensor_installed && (
                                <span className="px-1 py-0.2 rounded bg-sky-500/10 text-sky-600 text-[9px] font-semibold">
                                  TEMP
                                </span>
                              )}
                            </div>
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
                              <Link
                                to={`/gps/live-map?selected=${encodeURIComponent(d.active_assignment.vehicle_id)}`}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-muted border border-border hover:border-primary/50"
                              >
                                <Truck className="h-3.5 w-3.5 text-primary" />
                                <span className="font-semibold text-foreground">
                                  {d.active_assignment.vehicle_name}
                                </span>
                                {d.active_assignment.vehicle_plate && (
                                  <span className="text-muted-foreground font-mono">
                                    ({d.active_assignment.vehicle_plate})
                                  </span>
                                )}
                              </Link>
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
                            {d.sim_iccid && (
                              <div className="text-[10px] font-mono text-muted-foreground">
                                ICCID: {d.sim_iccid}
                              </div>
                            )}
                            <div className="text-[11px] text-muted-foreground flex flex-wrap items-center gap-1 mt-0.5">
                              <span>{d.sim_carrier || "Vodacom TZ"}</span>
                              {d.sim_bundle_expires_at && (
                                <span className="text-[9.5px] font-mono text-amber-600">
                                  Exp {formatDate(d.sim_bundle_expires_at)}
                                </span>
                              )}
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
                            {d.status === "suspended" ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/10 text-amber-600 border border-amber-500/20">
                                <PowerOff className="h-3 w-3" /> SUSPENDED
                              </span>
                            ) : isOffline ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-rose-500/10 text-rose-600 border border-rose-500/20">
                                <AlertCircle className="h-3 w-3" /> OFFLINE
                              </span>
                            ) : hasAssigned ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/10 text-emerald-600 border border-emerald-500/20">
                                <CheckCircle2 className="h-3 w-3" /> ACTIVE
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-500/10 text-slate-600 border border-slate-500/20">
                                <Clock className="h-3 w-3" /> IN STOCK
                              </span>
                            )}
                          </td>

                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="flex items-center justify-end gap-1">
                              {d.last_raw_attributes && Object.keys(d.last_raw_attributes).length > 0 && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  title="Inspect Raw Teltonika / Traccar I/O Attributes"
                                  className="h-7 w-7 p-0 text-sky-600 hover:text-sky-700"
                                  onClick={() => {
                                    setInspectTitle(`Raw I/O Attributes — ${d.name} (${d.imei})`);
                                    setInspectPayload(d.last_raw_attributes || {});
                                    setInspectModalOpen(true);
                                  }}
                                >
                                  <Code2 className="h-3.5 w-3.5" />
                                </Button>
                              )}

                              <Button
                                size="sm"
                                variant="ghost"
                                title="Edit Tracker / SIM Details"
                                className="h-7 w-7 p-0 text-muted-foreground hover:text-primary"
                                onClick={() => handleOpenEditDevice(d)}
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </Button>

                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={togglingPowerId === d.id}
                                title={d.status === "suspended" ? "Activate Tracker" : "Suspend Tracker"}
                                className={`h-7 w-7 p-0 ${
                                  d.status === "suspended" ? "text-emerald-600" : "text-amber-600"
                                }`}
                                onClick={() => void handleToggleDevicePower(d)}
                              >
                                {d.status === "suspended" ? (
                                  <Power className="h-3.5 w-3.5" />
                                ) : (
                                  <PowerOff className="h-3.5 w-3.5" />
                                )}
                              </Button>

                              <Button
                                size="sm"
                                variant="ghost"
                                title="Assignment History Audit Log"
                                className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
                                onClick={() => void handleOpenHistory(d)}
                              >
                                <History className="h-3.5 w-3.5" />
                              </Button>

                              {!hasAssigned ? (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-7 text-xs px-2 font-medium"
                                  onClick={() => handleOpenAssign(d)}
                                >
                                  Assign
                                </Button>
                              ) : (
                                <>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-7 text-xs px-2"
                                    title="Swap with replacement tracker"
                                    onClick={() => handleOpenReplace(d)}
                                  >
                                    Replace
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="h-7 text-xs px-1.5 text-rose-600 hover:bg-rose-500/10"
                                    onClick={() => void handleUnassign(d)}
                                  >
                                    Unassign
                                  </Button>
                                </>
                              )}

                              <Button
                                size="sm"
                                variant="ghost"
                                title="Delete Tracker"
                                className="h-7 w-7 p-0 text-muted-foreground hover:text-rose-600"
                                onClick={() => void handleDeleteDevice(d)}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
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

        {/* Tab 2: Dual Voltage Health & Diagnostics */}
        <TabsContent value="health" className="space-y-4">
          <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border bg-muted/40 text-muted-foreground uppercase text-[11px]">
                  <tr>
                    <th className="py-3 px-4 font-semibold">Device &amp; Vehicle</th>
                    <th className="py-3 px-4 font-semibold">External 12V/24V Vehicle Power</th>
                    <th className="py-3 px-4 font-semibold">Internal 3.7V Backup Cell</th>
                    <th className="py-3 px-4 font-semibold">GPS Fix &amp; GSM Signal</th>
                    <th className="py-3 px-4 font-semibold">Last Ping Age</th>
                    <th className="py-3 px-4 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filtered.map((d) => {
                    const health = d.telematics_health;
                    const hasAssigned = !!d.active_assignment;
                    const isTampered = health?.external_power === false;
                    const extV = health?.external_voltage_v ?? (health?.battery_voltage && health.battery_voltage > 6 ? health.battery_voltage : null);
                    const intV = health?.internal_battery_v ?? (health?.battery_voltage && health.battery_voltage <= 6 ? health.battery_voltage : null);
                    const intPct = health?.internal_battery_pct;
                    const isLowInternal =
                      (intV != null && intV > 0 && intV < 3.65) ||
                      (intPct != null && intPct > 0 && intPct <= 15);
                    const offlineThresholdHrs = d.connectivity_mode === "satellite" ? 12 : 2;
                    const isOffline =
                      d.status === "offline" ||
                      (health?.hours_since_ping != null && health.hours_since_ping >= offlineThresholdHrs);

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
                              POWER CUT / TAMPER{extV != null ? ` (${extV.toFixed(1)}V)` : ""}
                            </span>
                          ) : extV != null ? (
                            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-mono font-semibold bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20">
                              <Zap className="h-3.5 w-3.5" />
                              {extV.toFixed(2)} V
                              <span className="font-sans font-normal text-[10px]">
                                ({extV >= 20 ? "24V Truck" : "12V System"})
                              </span>
                            </div>
                          ) : health?.external_power === true ? (
                            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium bg-emerald-500/10 text-emerald-600">
                              <Zap className="h-3.5 w-3.5" /> Main Connected
                            </span>
                          ) : (
                            <span className="text-muted-foreground text-[11px]">No external reading</span>
                          )}
                        </td>

                        <td className="py-3 px-4 whitespace-nowrap">
                          {intV != null || intPct != null ? (
                            <div className="flex items-center gap-1.5">
                              {isLowInternal ? (
                                <BatteryWarning className="h-4 w-4 text-amber-500" />
                              ) : (
                                <Battery className="h-4 w-4 text-emerald-500" />
                              )}
                              <span className={`font-mono font-semibold ${isLowInternal ? "text-amber-600" : "text-foreground"}`}>
                                {intV != null ? `${intV.toFixed(2)} V` : ""}
                                {intV != null && intPct != null ? " · " : ""}
                                {intPct != null ? `${Math.round(intPct)}%` : ""}
                              </span>
                              <span className="text-[10px] text-muted-foreground">
                                {isLowInternal ? "(Low cell)" : "(Healthy)"}
                              </span>
                            </div>
                          ) : (
                            <span className="text-muted-foreground text-[11px]">No backup cell data</span>
                          )}
                        </td>

                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="flex flex-col gap-0.5 font-mono text-[11px]">
                            {health?.satellite_count !== undefined ? (
                              <div className="flex items-center gap-1.5">
                                <Radio
                                  className={`h-3.5 w-3.5 ${
                                    health.satellite_count >= 8
                                      ? "text-emerald-500"
                                      : health.satellite_count >= 4
                                      ? "text-amber-500"
                                      : "text-rose-500"
                                  }`}
                                />
                                <span className="font-semibold text-foreground">{health.satellite_count} Sats</span>
                                {health.hdop != null && (
                                  <span className="text-[10px] text-muted-foreground">
                                    HDOP {Number(health.hdop).toFixed(1)}
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                            {health?.gsm_signal != null && (
                              <div className="flex items-center gap-1 text-[10px] text-muted-foreground">
                                <Signal className="h-3 w-3 text-sky-500" />
                                GSM: {health.gsm_signal}
                              </div>
                            )}
                          </div>
                        </td>

                        <td className="py-3 px-4 whitespace-nowrap font-mono text-[11px]">
                          {isOffline ? (
                            <span className="text-rose-600 font-semibold">
                              Offline ({health?.hours_since_ping != null ? `${health.hours_since_ping}h ago` : "No ping"})
                            </span>
                          ) : health?.hours_since_ping !== undefined ? (
                            <span className="text-emerald-600 font-medium">
                              {health.hours_since_ping < 0.05
                                ? "Live (Just now)"
                                : health.hours_since_ping < 1
                                ? `${Math.round(health.hours_since_ping * 60)}m ago`
                                : `${health.hours_since_ping}h ago`}
                            </span>
                          ) : (
                            <span className="text-muted-foreground italic">Never connected</span>
                          )}
                        </td>

                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="flex items-center justify-end gap-1.5">
                            {hasAssigned && (
                              <Link
                                to={`/gps/live-map?selected=${encodeURIComponent(d.active_assignment!.vehicle_id)}`}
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

        {/* Tab 3 (New): Unmapped IMEI Inbox & Raw Teltonika I/O Inspector */}
        <TabsContent value="unmapped" className="space-y-4">
          <div className="rounded-xl border border-border bg-card p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                <Inbox className="h-4 w-4 text-amber-500" />
                Auto-Discovered Unmapped Trackers ({unmappedPings.length})
              </h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                Whenever a newly powered Teltonika or third-party tracker connects to Traccar before its IMEI is registered here, its live packet is captured safely in this inbox so you can verify signal &amp; voltage and pair it in 1 click.
              </p>
            </div>
            <Button size="sm" variant="outline" onClick={() => void loadData(true)} className="gap-1.5 text-xs">
              <RefreshCw className="h-3.5 w-3.5" /> Check for New Pings
            </Button>
          </div>

          {unmappedPings.length === 0 ? (
            <EmptyState
              icon={<Inbox className="h-6 w-6 text-muted-foreground" />}
              title="No unmapped IMEIs waiting"
              description="Power on a new Teltonika tracker pointed to port 5027 — even before registering it, its first packet will show up here for 1-click pairing and raw I/O inspection."
            />
          ) : (
            <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border bg-muted/40 text-muted-foreground uppercase text-[10.5px]">
                    <tr>
                      <th className="py-3 px-4 font-semibold">IMEI &amp; Protocol</th>
                      <th className="py-3 px-4 font-semibold">Last Fix &amp; Sats</th>
                      <th className="py-3 px-4 font-semibold">Voltages &amp; Ignition</th>
                      <th className="py-3 px-4 font-semibold">Packets Seen</th>
                      <th className="py-3 px-4 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {unmappedPings.map((p) => (
                      <tr key={p.id} className="hover:bg-muted/20">
                        <td className="py-3 px-4">
                          <div className="font-mono font-bold text-sm text-foreground">{p.imei}</div>
                          <div className="text-[10.5px] font-mono text-muted-foreground uppercase">
                            {p.protocol} {p.remote_ip ? `· ${p.remote_ip}` : ""}
                          </div>
                        </td>
                        <td className="py-3 px-4 font-mono text-[11px]">
                          {p.latitude != null && p.longitude != null ? (
                            <div>
                              {p.latitude.toFixed(5)}, {p.longitude.toFixed(5)}
                            </div>
                          ) : (
                            <div className="text-muted-foreground">No GPS lock yet</div>
                          )}
                          <div className="text-[10px] text-muted-foreground">
                            {p.satellite_count} sats · {Math.round(p.speed_kmh)} km/h
                            {p.gsm_signal != null ? ` · GSM ${p.gsm_signal}` : ""}
                          </div>
                        </td>
                        <td className="py-3 px-4 font-mono text-[11px]">
                          <div>
                            Ext:{" "}
                            <span className="font-semibold text-emerald-600">
                              {p.external_voltage_v != null ? `${p.external_voltage_v.toFixed(2)}V` : "—"}
                            </span>
                            {" · "}Int:{" "}
                            <span>
                              {p.internal_battery_v != null ? `${p.internal_battery_v.toFixed(2)}V` : "—"}
                            </span>
                          </div>
                          <div className="text-[10px] text-muted-foreground">
                            Ignition: {p.ignition ? "ON" : "OFF"}
                          </div>
                        </td>
                        <td className="py-3 px-4 font-mono text-[11px]">
                          <div className="font-semibold text-foreground">{p.hit_count} ping(s)</div>
                          <div className="text-[10px] text-muted-foreground">
                            {formatDate(p.last_seen_at)}{" "}
                            {new Date(p.last_seen_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="flex items-center justify-end gap-1.5">
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 text-xs px-2 gap-1"
                              onClick={() => {
                                setInspectTitle(`Raw Packet I/O — Unmapped IMEI ${p.imei}`);
                                setInspectPayload(p.raw_attributes || {});
                                setInspectModalOpen(true);
                              }}
                            >
                              <Code2 className="h-3 w-3" /> Raw I/O
                            </Button>
                            <Button
                              size="sm"
                              className="h-7 text-xs px-2.5 gap-1"
                              onClick={() => handleRegisterFromUnmapped(p)}
                            >
                              <Plus className="h-3 w-3" /> Register &amp; Pair
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 w-7 p-0 text-muted-foreground hover:text-rose-600"
                              onClick={() => void handleDismissUnmapped(p)}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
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

        {/* Tab 4: Installation Sign-Offs, Multi-Brand SMS Wizard & Webhook API Keys */}
        <TabsContent value="installations" className="space-y-5">
          {/* Interactive Multi-Brand 2G/4G & Satellite SMS Provisioning Helper */}
          <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/[0.04] p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                  <Satellite className="h-4 w-4 text-indigo-600" />
                  Multi-Brand Teltonika, 2G/4G &amp; Satellite Setup Wizard (Traccar 6.x)
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Point any Teltonika (Port 5027), Concox/Jimi, SinoTrack, Ruptela, or Satellite tracker to{" "}
                  <code className="font-mono">{setupHost}</code>. Offline black-box replays are protected automatically.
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
                    navigator.clipboard.writeText(webhookIngestUrl);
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
                <Label className="text-[11px] font-semibold">1. Select Tracker Brand / Protocol</Label>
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
                <Label className="text-[11px] font-semibold">3. Traccar Server Host / IP</Label>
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
                  {activeHardwareProfile.supportsRelayCut ? "Supported (Codec 12 / DOUT1)" : "Tracking / Telemetry Only"}
                </div>
                <div className="text-[11px] text-muted-foreground mt-0.5">Speed safety guard (&le;10 km/h)</div>
              </div>
            </div>

            {/* Generated Copyable SMS Commands */}
            <div className="rounded-lg border border-border bg-card p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-foreground">
                  Installer SMS / Configurator Commands — {activeHardwareProfile.brand}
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
                      {step.note && <div className="text-[10.5px] text-muted-foreground mt-0.5">{step.note}</div>}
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

          {/* Direct HTTP Telemetry Webhook API Keys Manager */}
          <div className="rounded-xl border border-border bg-card p-5 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                  <KeyRound className="h-4 w-4 text-primary" />
                  Direct HTTP Telemetry Webhook &amp; API Keys
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Use SHA-256 hashed <code className="font-mono">x-api-key</code> tokens to push telemetry directly from Traccar forwarders, Iridium/ORBCOMM gateways, or custom IoT scripts to{" "}
                  <code className="font-mono text-foreground">{webhookIngestUrl}</code>.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Input
                  value={newKeyName}
                  onChange={(e) => setNewKeyName(e.target.value)}
                  placeholder="Key label (e.g. Traccar VPS)"
                  className="h-8 w-48 text-xs"
                />
                <Button size="sm" disabled={creatingKey} onClick={() => void handleGenerateApiKey()} className="h-8 gap-1.5 text-xs">
                  <Plus className="h-3.5 w-3.5" />
                  {creatingKey ? "Generating..." : "Generate Key"}
                </Button>
              </div>
            </div>

            {createdPlainKey && (
              <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 space-y-1.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-emerald-700 dark:text-emerald-300">
                    New API Key Created — Copy now (shown once only):
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-6 text-[11px] gap-1"
                    onClick={() => {
                      navigator.clipboard.writeText(createdPlainKey);
                      toast.success("Copied API key!");
                    }}
                  >
                    <Copy className="h-3 w-3" /> Copy Key
                  </Button>
                </div>
                <code className="block font-mono text-xs bg-background/80 px-2.5 py-1.5 rounded border border-border select-all break-all">
                  {createdPlainKey}
                </code>
              </div>
            )}

            {apiKeys.length > 0 && (
              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full text-left text-xs">
                  <thead className="bg-muted/40 text-muted-foreground uppercase text-[10px]">
                    <tr>
                      <th className="py-2 px-3">Label</th>
                      <th className="py-2 px-3">Key Prefix</th>
                      <th className="py-2 px-3">Last Used</th>
                      <th className="py-2 px-3">Status</th>
                      <th className="py-2 px-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {apiKeys.map((k) => (
                      <tr key={k.id}>
                        <td className="py-2 px-3 font-medium text-foreground">{k.name}</td>
                        <td className="py-2 px-3 font-mono text-muted-foreground">{k.key_prefix}••••••••</td>
                        <td className="py-2 px-3 font-mono text-[11px] text-muted-foreground">
                          {k.last_used_at ? formatDate(k.last_used_at) : "Never"}
                        </td>
                        <td className="py-2 px-3">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase ${
                              k.status.toUpperCase() === "ACTIVE"
                                ? "bg-emerald-500/10 text-emerald-600"
                                : "bg-rose-500/10 text-rose-600"
                            }`}
                          >
                            {k.status}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-right">
                          {k.status.toUpperCase() === "ACTIVE" && (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-6 text-[11px] text-rose-600 hover:bg-rose-500/10"
                              onClick={() => void handleRevokeApiKey(k.id, k.name)}
                            >
                              Revoke
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Hardware Installation Sign-Off Registry */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                <ClipboardCheck className="h-4 w-4 text-primary" />
                Technician Installation Sign-Off Certificates ({installations.length})
              </h3>
              <p className="text-xs text-muted-foreground">
                Verified wiring, GPS lock, ignition sense, engine-cut relay, odometer calibration, and commissioning certificates.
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
              description="Record technician sign-offs verifying 12V/24V wiring, hidden antenna placement, engine-cut relay, and odometer baseline."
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
                      <th className="py-3 px-4 font-semibold text-right">Certificate</th>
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
                                ✓ LLS Calibrated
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
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-[11px] gap-1"
                            onClick={() => handlePrintCommissioningCertificate(inst)}
                          >
                            <Printer className="h-3 w-3" /> Print PDF
                          </Button>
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

      {/* Register Device Modal */}
      <Dialog open={registerModalOpen} onOpenChange={setRegisterModalOpen}>
        <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Cpu className="h-5 w-5 text-primary" />
              Register GPS Hardware Tracker
            </DialogTitle>
            <DialogDescription>
              Add a Luhn-verified Teltonika, multi-brand cellular, or satellite tracker and auto-sync to Traccar.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleRegister} className="space-y-3 py-1 text-xs">
            <div>
              <Label className="text-xs">Device IMEI (15 Digits) *</Label>
              <div className="relative mt-1">
                <Input
                  required
                  maxLength={18}
                  placeholder="e.g. 352093082451982"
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
              {imeiValidation && (
                <p className={`text-[11px] mt-1 ${imeiValidation.valid ? "text-emerald-600" : "text-rose-600"}`}>
                  {imeiValidation.valid ? "Valid 15-digit IMEI with verified Luhn checksum." : imeiValidation.reason}
                </p>
              )}
            </div>

            <div>
              <Label className="text-xs">Device Label / Identifier</Label>
              <Input
                placeholder="e.g. Scania G460 FMC920 #1"
                value={regName}
                onChange={(e) => setRegName(e.target.value)}
                className="mt-1"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label className="text-xs">Manufacturer</Label>
                <Select
                  value={regManufacturer}
                  onValueChange={(val) => {
                    setRegManufacturer(val);
                    if (val === "Teltonika") setRegModel("FMC920 4G");
                    else if (val === "Concox") setRegModel("GT06 / VG02U");
                    else if (val === "Jimi IoT") setRegModel("VL103 4G+2G");
                    else if (val === "SinoTrack") setRegModel("ST-901 4G (H02)");
                    else if (val === "Ruptela") setRegModel("Pro5 4G+2G");
                    else if (val === "Queclink") setRegModel("GV350CEU 4G");
                    else if (val === "Meitrack") setRegModel("T399L 4G");
                    else if (val === "Coban") setRegModel("GPS403 / TK103");
                    else if (val === "Suntech") setRegModel("ST4310 4G");
                    else if (val === "Wialon IPS") setRegModel("Generic Wialon IPS");
                    else if (val === "Iridium SBD") {
                      setRegModel("T622 Iridium SBD");
                      setRegConnMode("satellite");
                    } else if (val === "OsmAnd") setRegModel("Mobile / HTTP");
                  }}
                >
                  <SelectTrigger className="mt-1">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Teltonika">Teltonika (Port 5027)</SelectItem>
                    <SelectItem value="Jimi IoT">Jimi IoT / VL103 (Port 5023)</SelectItem>
                    <SelectItem value="Concox">Concox / GT06 (Port 5023)</SelectItem>
                    <SelectItem value="SinoTrack">SinoTrack / H02 (Port 5013)</SelectItem>
                    <SelectItem value="Ruptela">Ruptela (Port 5046)</SelectItem>
                    <SelectItem value="Queclink">Queclink / GL200 (Port 5004)</SelectItem>
                    <SelectItem value="Meitrack">Meitrack (Port 5020)</SelectItem>
                    <SelectItem value="Suntech">Suntech (Port 5011)</SelectItem>
                    <SelectItem value="Coban">Coban / GPS103 (Port 5001)</SelectItem>
                    <SelectItem value="Wialon IPS">Wialon IPS (Port 5039)</SelectItem>
                    <SelectItem value="Iridium SBD">Iridium SBD (Port 6248)</SelectItem>
                    <SelectItem value="OsmAnd">OsmAnd HTTP (Port 5055)</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label className="text-xs">Hardware Model</Label>
                <Input value={regModel} onChange={(e) => setRegModel(e.target.value)} className="mt-1" />
              </div>
            </div>

            {regManufacturer === "Teltonika" && (
              <div className="flex flex-wrap gap-1.5">
                {TELTONIKA_QUICK_MODELS.map((m) => (
                  <button
                    key={m.model}
                    type="button"
                    onClick={() => {
                      setRegModel(m.model);
                      setRegConnMode(m.mode);
                    }}
                    className={`px-2 py-0.5 rounded-full border text-[10px] transition-colors ${
                      regModel === m.model
                        ? "bg-primary text-primary-foreground border-primary font-semibold"
                        : "bg-muted/50 text-muted-foreground border-border hover:text-foreground"
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            )}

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

            <div className="grid grid-cols-3 gap-2">
              <div>
                <Label className="text-xs">SIM ICCID</Label>
                <Input
                  placeholder="892550..."
                  value={regSimIccid}
                  onChange={(e) => setRegSimIccid(e.target.value)}
                  className="mt-1 font-mono text-xs"
                />
              </div>
              <div>
                <Label className="text-xs">SIM APN</Label>
                <Input
                  placeholder="internet"
                  value={regSimApn}
                  onChange={(e) => setRegSimApn(e.target.value)}
                  className="mt-1 font-mono text-xs"
                />
              </div>
              <div>
                <Label className="text-xs">Bundle Expiry</Label>
                <Input
                  type="date"
                  value={regSimExpiry}
                  onChange={(e) => setRegSimExpiry(e.target.value)}
                  className="mt-1 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label className="text-xs">Connectivity Mode</Label>
                <Select
                  value={regConnMode}
                  onValueChange={(v) => setRegConnMode(v as "cellular" | "satellite" | "dual")}
                >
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
                      <SelectItem value="Iridium SBD DirectIP">Iridium SBD DirectIP (Port 6248)</SelectItem>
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
                <span>Engine Cut Relay (DOUT1)</span>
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
              <Button type="submit" disabled={submittingReg || Boolean(imeiValidation && !imeiValidation.valid)}>
                {submittingReg ? "Registering..." : "Register & Sync to Traccar"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Edit Device Modal */}
      <Dialog open={editModalOpen} onOpenChange={setEditModalOpen}>
        <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Pencil className="h-4 w-4 text-primary" />
              Edit GPS Tracker — <span className="font-mono">{editingDevice?.imei}</span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              Update SIM details, bundle expiry, protocol, connectivity mode, and wired sensor flags.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSaveEditDevice} className="space-y-3 py-1 text-xs">
            <div>
              <Label className="text-xs">Device Label</Label>
              <Input value={editName} onChange={(e) => setEditName(e.target.value)} className="mt-1" />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label className="text-xs">Manufacturer</Label>
                <Input value={editManufacturer} onChange={(e) => setEditManufacturer(e.target.value)} className="mt-1" />
              </div>
              <div>
                <Label className="text-xs">Hardware Model</Label>
                <Input value={editModel} onChange={(e) => setEditModel(e.target.value)} className="mt-1" />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label className="text-xs">SIM Phone</Label>
                <Input value={editSimPhone} onChange={(e) => setEditSimPhone(e.target.value)} className="mt-1 font-mono" />
              </div>
              <div>
                <Label className="text-xs">Carrier</Label>
                <Input value={editCarrier} onChange={(e) => setEditCarrier(e.target.value)} className="mt-1" />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <Label className="text-xs">SIM ICCID</Label>
                <Input value={editSimIccid} onChange={(e) => setEditSimIccid(e.target.value)} className="mt-1 font-mono" />
              </div>
              <div>
                <Label className="text-xs">SIM APN</Label>
                <Input value={editSimApn} onChange={(e) => setEditSimApn(e.target.value)} className="mt-1 font-mono" />
              </div>
              <div>
                <Label className="text-xs">Bundle Expiry</Label>
                <Input type="date" value={editSimExpiry} onChange={(e) => setEditSimExpiry(e.target.value)} className="mt-1" />
              </div>
            </div>

            <div>
              <Label className="text-xs">Connectivity Mode</Label>
              <Select
                value={editConnMode}
                onValueChange={(v) => setEditConnMode(v as "cellular" | "satellite" | "dual")}
              >
                <SelectTrigger className="mt-1">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="cellular">4G / GSM Cellular Only</SelectItem>
                  <SelectItem value="dual">Dual Cellular + Satellite</SelectItem>
                  <SelectItem value="satellite">Satellite Only</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {editConnMode !== "cellular" && (
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label className="text-xs">Satellite Provider</Label>
                  <Input value={editSatProvider} onChange={(e) => setEditSatProvider(e.target.value)} className="mt-1" />
                </div>
                <div>
                  <Label className="text-xs">Satellite Modem ID</Label>
                  <Input value={editSatModemId} onChange={(e) => setEditSatModemId(e.target.value)} className="mt-1 font-mono" />
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-4 pt-1">
              <label className="flex items-center gap-1.5 cursor-pointer text-[11px]">
                <Checkbox checked={editRelayInstalled} onCheckedChange={(c) => setEditRelayInstalled(Boolean(c))} />
                <span>Engine Cut Relay</span>
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer text-[11px]">
                <Checkbox checked={editFuelSensor} onCheckedChange={(c) => setEditFuelSensor(Boolean(c))} />
                <span>Fuel LLS Sensor</span>
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer text-[11px]">
                <Checkbox checked={editTempSensor} onCheckedChange={(c) => setEditTempSensor(Boolean(c))} />
                <span>Temp Probe</span>
              </label>
            </div>

            <DialogFooter className="pt-2">
              <Button type="button" variant="outline" onClick={() => setEditModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={savingEdit}>
                {savingEdit ? "Saving..." : "Save Changes"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Bulk CSV Import Modal */}
      <Dialog open={bulkModalOpen} onOpenChange={setBulkModalOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Upload className="h-4 w-4 text-primary" />
              Bulk CSV IMEI Import
            </DialogTitle>
            <DialogDescription className="text-xs">
              Paste one tracker per line: <code className="font-mono">imei,name,manufacturer,model,sim_phone,sim_carrier,sim_iccid</code>. Each IMEI is Luhn-verified and auto-synced to Traccar.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-1 text-xs">
            <Textarea
              rows={7}
              value={bulkCsvText}
              onChange={(e) => setBulkCsvText(e.target.value)}
              placeholder={`imei,name,manufacturer,model,sim_phone,sim_carrier,sim_iccid\n352093082451982,Truck 01 FMC920,Teltonika,FMC920 4G,+255754000111,Vodacom TZ,892550123456`}
              className="font-mono text-[11px]"
            />

            {bulkResult && (
              <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-1">
                <div className="font-semibold text-foreground">
                  Result: <span className="text-emerald-600">{bulkResult.imported} imported</span> ·{" "}
                  <span className="text-amber-600">{bulkResult.skipped} skipped</span>
                </div>
                {bulkResult.errors.length > 0 && (
                  <div className="max-h-28 overflow-y-auto text-[11px] text-rose-600 font-mono space-y-0.5">
                    {bulkResult.errors.map((err, i) => (
                      <div key={i}>{err}</div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setBulkModalOpen(false)}>
              Close
            </Button>
            <Button disabled={importingBulk} onClick={() => void handleRunBulkImport()}>
              {importingBulk ? "Importing..." : "Validate & Import CSV"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Raw Packet / Teltonika Codec 8E I/O Inspector Modal */}
      <Dialog open={inspectModalOpen} onOpenChange={setInspectModalOpen}>
        <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-sm">
              <Code2 className="h-4 w-4 text-sky-600" />
              {inspectTitle}
            </DialogTitle>
            <DialogDescription className="text-xs">
              Raw Traccar &amp; Teltonika Codec 8/8E I/O elements captured from the tracker&apos;s latest telemetry packet.
            </DialogDescription>
          </DialogHeader>
          <pre className="rounded-lg border border-border bg-slate-950 text-emerald-300 p-3 text-[11px] font-mono overflow-x-auto max-h-[420px]">
            {JSON.stringify(inspectPayload || {}, null, 2)}
          </pre>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                navigator.clipboard.writeText(JSON.stringify(inspectPayload || {}, null, 2));
                toast.success("Copied raw I/O JSON!");
              }}
            >
              <Copy className="h-3.5 w-3.5 mr-1" /> Copy JSON
            </Button>
            <Button size="sm" onClick={() => setInspectModalOpen(false)}>
              Close
            </Button>
          </DialogFooter>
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
              Certify hardware wiring, GPS lock, engine-cut relay, and calibrate initial dashboard odometer.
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
              Link IMEI <span className="font-mono font-semibold">{selectedDevice?.imei}</span> to any registered vehicle in your fleet.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleConfirmAssign} className="space-y-3 py-2 text-xs">
            <div>
              <Label className="text-xs">Target Vehicle ({vehicles.length} available) *</Label>
              <Select value={assignVehicleId} onValueChange={setAssignVehicleId}>
                <SelectTrigger className="mt-1">
                  <SelectValue placeholder="Choose vehicle..." />
                </SelectTrigger>
                <SelectContent>
                  {vehicles.map((v) => (
                    <SelectItem key={v.id} value={v.id}>
                      {v.plate_number ? `${v.plate_number} — ${v.name}` : v.name}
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
              <Button type="submit" disabled={submittingReplace || unassignedDevices.length === 0}>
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
              Installation &amp; Assignment Audit Log
            </DialogTitle>
            <DialogDescription>
              Complete vehicle assignment history for tracker IMEI:{" "}
              <span className="font-mono font-bold text-foreground">{historyDevice?.imei}</span> ({historyDevice?.name})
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
                  <div key={item.id} className="p-3 rounded-lg border border-border bg-muted/20 space-y-1.5">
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
                        Installed: <span className="font-mono text-foreground">{formatDate(item.installed_at)}</span>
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
