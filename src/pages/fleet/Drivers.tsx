import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useUserRole } from "@/hooks/useUserRole";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PageLoader, EmptyState } from "@/components/PageLoader";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { StatusBadge } from "@/components/StatusBadge";
import { CoverImage } from "@/components/CoverImage";
import {
  Contact,
  Plus,
  Pencil,
  Trash2,
  Loader2,
  Search,
  Upload,
  User,
  Shield,
  Phone,
  Eye,
  HeartHandshake,
  Copy,
  Check,
  RefreshCw,
  Mail,
  Calendar,
  CreditCard,
  CheckCircle2,
  Users,
  LayoutGrid,
  List,
  Truck,
  RotateCcw,
  KeyRound,
  MapPin,
  Printer,
} from "lucide-react";
import { toast } from "sonner";
import { formatDate } from "@/lib/format";
import { scheduleStatus } from "@/lib/machine-constants";
import { useI18n } from "@/i18n/I18nProvider";
import {
  SAFE_DRIVER_COLUMNS,
  SAFE_MACHINE_COLUMNS,
  parseDriver,
  parseMachine,
  serializeDriverPayload,
  generateDriverCode,
  getGuaranteedUniqueDriverCode,
  updateStaffNumberYear,
  formatDriverContract,
  normalizeTrakzeeDriverKey,
  saveDriverPin,
  TANZANIA_DRIVING_CLASSES,
  type TanzaniaDrivingClassOption,
  type FleetDriver,
  type DriverContractType,
} from "@/lib/fleet-metadata";
import {
  syncTrakzeeDrivers,
  getExcludedTrakzeeDrivers,
  unexcludeTrakzeeDriver,
  reconcileTrakzeeDrivers,
  softDeleteTrakzeeDriver,
  isDeletedDriverRecord,
} from "@/services/trakzeeService";
import { isLogistixwareAccount } from "@/services/customerService";
import { MonthlyDriverRoster } from "@/components/fleet/MonthlyDriverRoster";

type Driver = FleetDriver;

const OTHER_ID_TYPES = [
  "Voter ID",
  "Resident Permit",
  "Alien ID",
  "Military ID",
  "Tax / TIN Card",
  "Other ID",
];

const NOK_RELATIONS = [
  "Spouse",
  "Parent",
  "Sibling",
  "Child",
  "Relative",
  "Next of Kin",
  "Other",
];

const EMPTY_FORM = {
  driver_code: "",
  full_name: "",
  phone: "",
  email: "",
  date_of_joining: new Date().toISOString().slice(0, 10),
  contract_type: "1_year" as DriverContractType,
  login_pin: "",
  licence_number: "",
  licence_class: "",
  licence_expiry: "",
  medical_expiry: "",
  passport_number: "",
  nida_number: "",
  other_id_type: "Voter ID",
  other_id_number: "",
  photo_url: "",
  residential_address: "",
  next_of_kin_name: "",
  next_of_kin_relation: "Spouse",
  next_of_kin_phone: "",
  next_of_kin_address: "",
  next_of_kin_nida: "",
  next_of_kin_photo_url: "",
  next_of_kin_2_name: "",
  next_of_kin_2_relation: "Sibling",
  next_of_kin_2_phone: "",
  next_of_kin_2_address: "",
  next_of_kin_2_nida: "",
  next_of_kin_2_photo_url: "",
  status: "active",
  notes: "",
};

export default function Drivers() {
  const { profile } = useAuth();
  const { isManager, isHr, canWrite } = useUserRole();
  const canDeleteDriver = isManager || isHr;
  const { t } = useI18n();
  const [loading, setLoading] = useState(true);
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Driver | null>(null);
  const [selectedDriver, setSelectedDriver] = useState<Driver | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [nokDriver, setNokDriver] = useState<Driver | null>(null);
  const [search, setSearch] = useState("");
  const [syncingLiveDrivers, setSyncingLiveDrivers] = useState(false);

  const [viewMode, setViewMode] = useState<"table" | "cards" | "roster">("table");

  const handleSyncDrivers = async () => {
    const orgId = profile?.organisation_id;
    if (!orgId) {
      toast.error("Organisation not loaded yet");
      return;
    }
    setSyncingLiveDrivers(true);
    const res = await syncTrakzeeDrivers(orgId);
    setSyncingLiveDrivers(false);
    if (!res.success) {
      toast.error(res.error || "Failed to sync live drivers");
    } else if (res.drivers_imported === 0) {
      toast.info(`Found ${res.drivers_found} live driver(s). All are already registered.`);
      load();
    } else {
      toast.success(`Successfully imported ${res.drivers_imported} new live driver(s)!`);
      load();
    }
  };

  const load = async (silent = false) => {
    if (!profile) return;
    if (!silent) setLoading(true);

    try {
      const orgId = profile.organisation_id || "";
      const [excludedSet, { data: driverData, error: dErr }, { data: machineData }] = await Promise.all([
        orgId ? getExcludedTrakzeeDrivers(orgId) : Promise.resolve(new Set<string>()),
        orgId
          ? supabase.from("drivers").select(SAFE_DRIVER_COLUMNS).eq("organisation_id", orgId).order("full_name")
          : supabase.from("drivers").select(SAFE_DRIVER_COLUMNS).order("full_name"),
        orgId
          ? supabase.from("machines").select(SAFE_MACHINE_COLUMNS).eq("organisation_id", orgId).in("category", ["Vehicle", "Trailer"]).order("name")
          : supabase.from("machines").select(SAFE_MACHINE_COLUMNS).in("category", ["Vehicle", "Trailer"]).order("name"),
      ]);

      if (dErr) toast.error(dErr.message);

      // Exclude DB-tombstoned drivers (`status = 'deleted'` or `notes.deleted_in_machinecare`) immediately
      const visibleDriverRows = (driverData ?? []).filter((raw) => {
        if (isDeletedDriverRecord(raw)) {
          const nk = normalizeTrakzeeDriverKey(raw.full_name);
          if (nk) excludedSet.add(nk);
          return false;
        }
        return true;
      });

      const rawRegisteredDrivers = visibleDriverRows.map((raw, idx) => parseDriver(raw, idx));
      // Sort manually-edited / human-managed drivers ahead of auto-imported telematics records
      rawRegisteredDrivers.sort((a, b) => {
        const aEdited = a.manually_edited || a.source !== "trakzee_telematics" ? 0 : 1;
        const bEdited = b.manually_edited || b.source !== "trakzee_telematics" ? 0 : 1;
        return aEdited - bEdited;
      });

      const uniqueDriversMap = new Map<string, Driver>();
      const registeredKeys = new Set<string>();
      const strayExcludedIds: string[] = [];

      for (const d of rawRegisteredDrivers) {
        const normKey = normalizeTrakzeeDriverKey(d.full_name);
        const trakzeeKey = normalizeTrakzeeDriverKey(d.trakzee_driver_key);
        const isAutoTelematics = d.source === "trakzee_telematics" && !d.manually_edited;

        // Skip and clean up unedited Trakzee drivers that were manually deleted in MachineCare
        if (isAutoTelematics && (excludedSet.has(normKey) || (trakzeeKey && excludedSet.has(trakzeeKey)))) {
          strayExcludedIds.push(d.id);
          continue;
        }

        const canonicalKey = trakzeeKey || normKey;
        const alreadyTracked =
          (normKey && registeredKeys.has(normKey)) || (trakzeeKey && registeredKeys.has(trakzeeKey));

        if (!alreadyTracked) {
          uniqueDriversMap.set(canonicalKey, d);
          if (normKey) registeredKeys.add(normKey);
          if (trakzeeKey) registeredKeys.add(trakzeeKey);
        } else {
          // Merge missing optional metadata into the primary/edited driver record without overwriting edits
          const existing = Array.from(uniqueDriversMap.values()).find((item) => {
            const iName = normalizeTrakzeeDriverKey(item.full_name);
            const iKey = normalizeTrakzeeDriverKey(item.trakzee_driver_key);
            return (
              (normKey && (iName === normKey || iKey === normKey)) ||
              (trakzeeKey && (iName === trakzeeKey || iKey === trakzeeKey))
            );
          });
          if (existing) {
            if (!existing.assigned_vehicle && d.assigned_vehicle) {
              existing.assigned_vehicle = d.assigned_vehicle;
            }
            if (!existing.phone && d.phone) {
              existing.phone = d.phone;
            }
            if (!existing.licence_number && d.licence_number) {
              existing.licence_number = d.licence_number;
            }
          }
        }
      }

      if (strayExcludedIds.length > 0) {
        supabase.from("drivers").delete().in("id", strayExcludedIds).then(() => {}).catch(() => {});
      }

      // Extract telematics drivers from machines (skipping deleted/excluded & already-edited drivers)
      const missingToInsert: Array<{ full_name: string; assigned_vehicle: string; trakzee_driver_key: string }> = [];

      for (const rawMachine of machineData || []) {
        const m = parseMachine(rawMachine);
        if (m.telematics_driver_name) {
          const cleanName = m.telematics_driver_name.trim();
          const normKey = normalizeTrakzeeDriverKey(cleanName);
          const vehiclePlate = m.plate_number || m.name;

          if (!normKey || excludedSet.has(normKey)) {
            continue;
          }

          if (!registeredKeys.has(normKey)) {
            const optimisticDriver = parseDriver({
              id: `telematics-${cleanName.replace(/\s+/g, "-").toLowerCase()}`,
              full_name: cleanName,
              phone: null,
              status: "active",
              notes: JSON.stringify({
                driver_code: generateDriverCode(cleanName),
                source: "trakzee_telematics",
                trakzee_driver_key: normKey,
                assigned_vehicle: vehiclePlate,
                manually_edited: false,
              }),
            });
            uniqueDriversMap.set(normKey, optimisticDriver);
            registeredKeys.add(normKey);
            missingToInsert.push({ full_name: cleanName, assigned_vehicle: vehiclePlate, trakzee_driver_key: normKey });
          } else {
            const existing = Array.from(uniqueDriversMap.values()).find((item) => {
              const iName = normalizeTrakzeeDriverKey(item.full_name);
              const iKey = normalizeTrakzeeDriverKey(item.trakzee_driver_key);
              return iName === normKey || iKey === normKey;
            });
            if (existing && !existing.assigned_vehicle && vehiclePlate) {
              existing.assigned_vehicle = vehiclePlate;
            }
          }
        }
      }

      setDrivers(Array.from(uniqueDriversMap.values()));

      // Automatically persist missing live drivers in the background
      if (missingToInsert.length > 0 && profile.organisation_id) {
        (async () => {
          for (const item of missingToInsert) {
            try {
              const latestExcluded = await getExcludedTrakzeeDrivers(profile.organisation_id);
              if (latestExcluded.has(item.trakzee_driver_key)) continue;
              await supabase.from("drivers").insert({
                organisation_id: profile.organisation_id,
                full_name: item.full_name,
                status: "active",
                notes: JSON.stringify({
                  driver_code: generateDriverCode(item.full_name),
                  source: "trakzee_telematics",
                  trakzee_driver_key: item.trakzee_driver_key,
                  assigned_vehicle: item.assigned_vehicle,
                  manually_edited: false,
                }),
              });
            } catch (_err) {
              // Ignore background driver sync insert error
            }
          }
        })();
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to load drivers");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    const orgId = profile?.organisation_id;
    // Auto-sync live drivers from Trakzee telematics on page mount
    if (orgId) {
      syncTrakzeeDrivers(orgId).then((res) => {
        if (res.success && res.drivers_imported > 0) {
          void load(true);
        }
      }).catch(() => {});
    }

    let channel: any = null;
    if (orgId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orgId)) {
      try {
        channel = supabase
          .channel(`fleet-drivers-live-${orgId}`)
          .on(
            "postgres_changes",
            {
              event: "*",
              schema: "public",
              table: "drivers",
              filter: `organisation_id=eq.${orgId}`,
            },
            () => {
              void load(true);
            },
          )
          .subscribe();
      } catch {
        // Non-fatal if realtime is unavailable
      }
    }

    const handleFocus = () => {
      void load(true);
    };
    window.addEventListener("focus", handleFocus);

    return () => {
      window.removeEventListener("focus", handleFocus);
      if (channel) {
        supabase.removeChannel(channel);
      }
    };
  }, [profile]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return drivers;
    return drivers.filter((d) =>
      [
        d.full_name,
        d.driver_code,
        d.phone,
        d.email,
        d.licence_number,
        d.nida_number,
        d.passport_number,
        d.other_id_number,
        d.next_of_kin_name,
        d.next_of_kin_phone,
      ]
        .filter(Boolean)
        .some((s) => String(s).toLowerCase().includes(q)),
    );
  }, [drivers, search]);

  const worstExpiryStatus = (d: Driver) => {
    const lic = scheduleStatus(d.licence_expiry);
    const med = scheduleStatus(d.medical_expiry);
    if (lic === "overdue" || med === "overdue") return "overdue";
    if (lic === "due_soon" || med === "due_soon") return "due_soon";
    return "ok";
  };

  const handleDelete = async () => {
    if (!confirm) return;
    const targetDriver = drivers.find((d) => d.id === confirm);

    // Persist tombstone (`status = 'deleted'`) directly in live Postgres `drivers` table + exclusion list
    // so logout/login, other devices, and Trakzee live sync never re-import this driver
    if (profile?.organisation_id && targetDriver) {
      const res = await softDeleteTrakzeeDriver(profile.organisation_id, {
        id: targetDriver.id,
        full_name: targetDriver.full_name,
        trakzee_driver_key: targetDriver.trakzee_driver_key,
        notes: (targetDriver as any).raw_notes ?? null,
      });
      if (!res.success) {
        return toast.error(res.error || "Failed to remove driver");
      }
      await reconcileTrakzeeDrivers(profile.organisation_id);
    } else if (!String(confirm).startsWith("telematics-")) {
      const { error } = await supabase.from("drivers").update({ status: "deleted" }).eq("id", confirm);
      if (error) return toast.error(error.message);
    }

    toast.success("Driver permanently removed and excluded from future Trakzee live imports");
    setConfirm(null);
    load();
  };

  if (loading) return <PageLoader />;

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t.fleet.driversTitle}</h1>
          <p className="text-sm text-muted-foreground">{t.fleet.driversSub}</p>
        </div>
        {canWrite && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              onClick={() => setViewMode(viewMode === "roster" ? "table" : "roster")}
              className={`gap-2 shadow-xs cursor-pointer ${
                viewMode === "roster" ? "bg-primary text-primary-foreground hover:bg-primary/90" : ""
              }`}
              title="Plan and print monthly driver shift roster"
            >
              <Calendar className="h-4 w-4" />
              Monthly Roster
            </Button>
            <Button
              variant="outline"
              onClick={handleSyncDrivers}
              disabled={syncingLiveDrivers}
              className="gap-2 shadow-xs cursor-pointer"
              title="Fetch and register assigned drivers from live telematics"
            >
              <RefreshCw className={`h-4 w-4 ${syncingLiveDrivers ? "animate-spin text-amber-500" : "text-emerald-600"}`} />
              {syncingLiveDrivers ? "Syncing Live Drivers..." : "Sync Live Drivers"}
            </Button>
            <Button onClick={() => { setEditing(null); setOpen(true); }} className="gap-2 shadow-xs cursor-pointer">
              <Plus className="h-4 w-4" /> {t.fleet.addDriver}
            </Button>
          </div>
        )}
      </div>

      {/* Fleet Driver Insights Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="flex items-center gap-3.5 p-3.5 rounded-xl border border-border bg-card shadow-2xs">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <Users className="h-5 w-5" />
          </div>
          <div>
            <div className="text-lg font-bold text-foreground leading-none">{drivers.length}</div>
            <div className="text-xs text-muted-foreground mt-1">Total Fleet Drivers</div>
          </div>
        </div>

        <div className="flex items-center gap-3.5 p-3.5 rounded-xl border border-border bg-card shadow-2xs">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
            <CheckCircle2 className="h-5 w-5" />
          </div>
          <div>
            <div className="text-lg font-bold text-foreground leading-none">
              {drivers.filter((d) => d.status === "active").length} Active
            </div>
            <div className="text-xs text-muted-foreground mt-1">Authorized for Dispatch</div>
          </div>
        </div>

        <div className="flex items-center gap-3.5 p-3.5 rounded-xl border border-border bg-card shadow-2xs">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-400">
            <Shield className="h-5 w-5" />
          </div>
          <div>
            <div className="text-lg font-bold text-foreground leading-none">
              {drivers.filter((d) => Boolean(d.licence_number || d.licence_class)).length} Licensed
            </div>
            <div className="text-xs text-muted-foreground mt-1">Commercial Licences</div>
          </div>
        </div>
      </div>

      {/* Search & View Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, driver ID, phone, licence…"
            className="pl-9"
          />
        </div>

        <div className="flex items-center rounded-lg border border-border bg-muted/40 p-0.5">
          <Button
            type="button"
            variant={viewMode === "table" ? "secondary" : "ghost"}
            size="sm"
            className="h-8 px-2.5 text-xs gap-1.5 cursor-pointer"
            onClick={() => setViewMode("table")}
            title="Table View"
          >
            <List className="h-3.5 w-3.5" /> Table
          </Button>
          <Button
            type="button"
            variant={viewMode === "cards" ? "secondary" : "ghost"}
            size="sm"
            className="h-8 px-2.5 text-xs gap-1.5 cursor-pointer"
            onClick={() => setViewMode("cards")}
            title="Badges / Cards View"
          >
            <LayoutGrid className="h-3.5 w-3.5" /> Badges
          </Button>
          <Button
            type="button"
            variant={viewMode === "roster" ? "secondary" : "ghost"}
            size="sm"
            className="h-8 px-2.5 text-xs gap-1.5 cursor-pointer"
            onClick={() => setViewMode("roster")}
            title="Monthly Duty Roster & Print View"
          >
            <Calendar className="h-3.5 w-3.5" /> Monthly Roster
          </Button>
        </div>
      </div>

      {viewMode === "roster" ? (
        <MonthlyDriverRoster
          drivers={drivers}
          onClose={() => setViewMode("table")}
        />
      ) : drivers.length === 0 ? (
        <EmptyState
          icon={<Contact className="h-5 w-5" />}
          title="No drivers yet"
          description="Add your first driver or sync live drivers directly from telematics."
          action={
            canWrite ? (
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button variant="outline" onClick={handleSyncDrivers} disabled={syncingLiveDrivers}>
                  <RefreshCw className={`mr-2 h-4 w-4 ${syncingLiveDrivers ? "animate-spin text-amber-500" : "text-emerald-600"}`} />
                  Sync Live Drivers
                </Button>
                <Button onClick={() => { setEditing(null); setOpen(true); }}>
                  <Plus className="mr-2 h-4 w-4" /> New driver
                </Button>
              </div>
            ) : undefined
          }
        />
      ) : viewMode === "cards" ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((d) => (
            <div
              key={d.id}
              className="group rounded-xl border border-border bg-card p-4 space-y-3.5 shadow-2xs hover:shadow-md transition-all hover:border-primary/40 relative"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setSelectedDriver(d)}
                    className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-muted ring-2 ring-transparent group-hover:ring-primary/20 transition-all cursor-pointer"
                  >
                    <CoverImage
                      value={d.photo_url}
                      alt={d.full_name}
                      className="h-full w-full object-cover"
                      fallback={<User className="h-6 w-6 text-muted-foreground" />}
                    />
                  </button>
                  <div>
                    <button
                      type="button"
                      onClick={() => setSelectedDriver(d)}
                      className="text-left font-semibold text-foreground group-hover:text-primary transition-colors block cursor-pointer"
                    >
                      {d.full_name}
                    </button>
                    <div className="flex items-center gap-1.5 flex-wrap mt-1">
                      <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-mono font-bold bg-muted/80 text-foreground border border-border/80">
                        <span className="text-[9px] uppercase font-sans text-muted-foreground">ID</span>
                        <span>{d.driver_code}</span>
                      </div>
                      {d.assigned_vehicle && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-primary/10 text-primary border border-primary/20">
                          <Truck className="h-3 w-3" /> {d.assigned_vehicle}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <StatusBadge status={d.status === "active" ? worstExpiryStatus(d) === "overdue" ? "overdue" : "active" : "retired"} />
              </div>

              <div className="space-y-1.5 text-xs text-muted-foreground pt-1 border-t border-border/60">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Contact:</span>
                  {d.phone ? (
                    <a href={`tel:${d.phone}`} className="font-semibold text-foreground hover:text-primary transition-colors">
                      {d.phone}
                    </a>
                  ) : (
                    <span>—</span>
                  )}
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Licence:</span>
                  {d.licence_class ? (
                    <span className="inline-flex items-center gap-1 font-medium text-foreground">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                      Class {d.licence_class}
                    </span>
                  ) : d.licence_number ? (
                    <span className="inline-flex items-center gap-1 font-medium text-foreground">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                      Licensed
                    </span>
                  ) : (
                    <span className="italic">—</span>
                  )}
                </div>

                {d.contract_type && (
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Contract:</span>
                    <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-blue-500/10 text-blue-700 dark:text-blue-300 border border-blue-500/20">
                      {formatDriverContract(d.contract_type)}
                    </span>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-border/60">
                <Button
                  variant="outline"
                  size="sm"
                  className="flex-1 h-8 text-xs gap-1.5 cursor-pointer"
                  onClick={() => setSelectedDriver(d)}
                >
                  <Eye className="h-3.5 w-3.5 text-primary" /> View Profile
                </Button>

                <Button
                  variant="outline"
                  size="icon"
                  className="h-8 w-8 cursor-pointer"
                  asChild
                  title="Print driver profile dossier"
                >
                  <Link to={`/fleet/drivers/${d.id}/print`}>
                    <Printer className="h-3.5 w-3.5 text-slate-700" />
                  </Link>
                </Button>

                {canWrite && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 cursor-pointer"
                    onClick={() => { setEditing(d); setOpen(true); }}
                    title="Edit driver"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                )}

                {canDeleteDriver && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 text-destructive hover:text-destructive hover:bg-destructive/10 cursor-pointer"
                    onClick={() => setConfirm(d.id)}
                    title="Remove driver"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-border bg-card shadow-xs">
          <div className="border-b border-border px-5 py-3 text-sm font-medium flex items-center justify-between">
            <span>Drivers List ({filtered.length})</span>
            <span className="text-xs text-muted-foreground">Click any driver name to view complete profile dossier</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[750px] text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground bg-muted/20">
                <tr>
                  <th className="px-5 py-3.5 font-medium">Driver & ID</th>
                  <th className="px-5 py-3.5 font-medium">Contact</th>
                  <th className="px-5 py-3.5 font-medium">Licence</th>
                  <th className="px-5 py-3.5 font-medium">Status</th>
                  <th className="px-5 py-3.5 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((d) => (
                  <tr
                    key={d.id}
                    className="border-t border-border hover:bg-muted/30 transition-colors"
                  >
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => setSelectedDriver(d)}
                          className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-muted hover:ring-2 hover:ring-primary/40 transition-all cursor-pointer focus:outline-none"
                          title="Click to view driver profile"
                        >
                          <CoverImage
                            value={d.photo_url}
                            alt={d.full_name}
                            className="h-full w-full object-cover"
                            fallback={<User className="h-5 w-5 text-muted-foreground" />}
                          />
                        </button>
                        <div>
                          <button
                            type="button"
                            onClick={() => setSelectedDriver(d)}
                            className="text-left group cursor-pointer focus:outline-none block"
                            title="Click to view full driver details"
                          >
                            <div className="font-semibold text-foreground group-hover:text-primary transition-colors flex items-center gap-2 flex-wrap">
                              <span>{d.full_name}</span>
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-mono font-bold bg-muted/80 text-foreground border border-border/80">
                                <span className="text-[9px] uppercase font-sans text-muted-foreground">ID</span>
                                <span>{d.driver_code}</span>
                              </span>
                              {d.assigned_vehicle && (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-primary/10 text-primary border border-primary/20">
                                  <Truck className="h-3 w-3" /> {d.assigned_vehicle}
                                </span>
                              )}
                            </div>
                          </button>
                          {d.user_notes && !d.user_notes.toLowerCase().includes("trakzee") && (
                            <div className="text-xs text-muted-foreground line-clamp-1 italic mt-0.5">
                              {d.user_notes}
                            </div>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-5 py-3.5 text-muted-foreground">
                      <div className="font-medium text-foreground">{d.phone ?? "—"}</div>
                      {d.email && <div className="text-xs text-muted-foreground mt-0.5">{d.email}</div>}
                    </td>
                    <td className="px-5 py-3.5">
                      {d.licence_class ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-muted/70 text-foreground border border-border/70">
                          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                          <span>Class {d.licence_class}</span>
                        </span>
                      ) : d.licence_number ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-muted/70 text-muted-foreground border border-border/70">
                          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                          <span>Licensed</span>
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground italic">—</span>
                      )}
                    </td>
                    <td className="px-5 py-3.5">
                      <StatusBadge status={d.status === "active" ? worstExpiryStatus(d) === "overdue" ? "overdue" : "active" : "retired"} />
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-8 text-xs gap-1.5 cursor-pointer"
                          onClick={() => setSelectedDriver(d)}
                        >
                          <Eye className="h-3.5 w-3.5 text-primary" /> View Profile
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-8 text-xs gap-1.5 cursor-pointer"
                          asChild
                          title="Print driver profile dossier"
                        >
                          <Link to={`/fleet/drivers/${d.id}/print`}>
                            <Printer className="h-3.5 w-3.5" /> Print
                          </Link>
                        </Button>
                        {canWrite && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 cursor-pointer"
                            onClick={() => { setEditing(d); setOpen(true); }}
                            title="Edit driver"
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                        )}
                        {canDeleteDriver && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-destructive hover:text-destructive hover:bg-destructive/10 cursor-pointer"
                            onClick={() => setConfirm(d.id)}
                            title="Remove driver"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <DriverDialog open={open} onOpenChange={setOpen} driver={editing} onSaved={load} existingDrivers={drivers} />

      {selectedDriver && (
        <DriverDetailModal
          open={!!selectedDriver}
          onOpenChange={(v) => !v && setSelectedDriver(null)}
          driver={selectedDriver}
          onEdit={() => {
            const d = selectedDriver;
            setSelectedDriver(null);
            setEditing(d);
            setOpen(true);
          }}
          onViewNextOfKin={() => {
            const d = selectedDriver;
            setSelectedDriver(null);
            setNokDriver(d);
          }}
          onUpdated={load}
        />
      )}

      {nokDriver && (
        <NextOfKinModal
          open={!!nokDriver}
          onOpenChange={(v) => !v && setNokDriver(null)}
          driver={nokDriver}
          onEdit={() => {
            const d = nokDriver;
            setNokDriver(null);
            setEditing(d);
            setOpen(true);
          }}
        />
      )}

      <ConfirmDialog
        open={!!confirm}
        onOpenChange={(v) => !v && setConfirm(null)}
        title="Remove this driver?"
        description="This deletes the driver record permanently."
        onConfirm={async () => { await handleDelete(); }}
      />
    </div>
  );
}

function DriverDialog({ open, onOpenChange, driver, onSaved, existingDrivers = [] }: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  driver: Driver | null;
  onSaved: () => void;
  existingDrivers?: Driver[];
}) {
  const { profile, organisation } = useAuth();
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState<typeof EMPTY_FORM>(EMPTY_FORM);
  const [customLicenceClass, setCustomLicenceClass] = useState(false);
  const [driverPhotoFile, setDriverPhotoFile] = useState<File | null>(null);
  const [driverPhotoPreview, setDriverPhotoPreview] = useState<string | null>(null);
  const [nokPhotoFile, setNokPhotoFile] = useState<File | null>(null);
  const [nokPhotoPreview, setNokPhotoPreview] = useState<string | null>(null);
  const [nokPhotoFile2, setNokPhotoFile2] = useState<File | null>(null);
  const [nokPhotoPreview2, setNokPhotoPreview2] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      const existingCodes = (existingDrivers || []).map((d) => d.driver_code);
      if (driver) {
        const standardClass = TANZANIA_DRIVING_CLASSES.some(
          (c) => c.code.toLowerCase() === (driver.licence_class || "").trim().toLowerCase()
        );
        setCustomLicenceClass(!standardClass && Boolean(driver.licence_class));
        setForm({
          driver_code: driver.driver_code,
          full_name: driver.full_name,
          phone: driver.phone ?? "",
          email: driver.email ?? "",
          date_of_joining: driver.date_of_joining ?? new Date().toISOString().slice(0, 10),
          contract_type: (driver.contract_type as DriverContractType) || "1_year",
          login_pin: driver.login_pin ?? "",
          licence_number: driver.licence_number ?? "",
          licence_class: driver.licence_class ?? "",
          licence_expiry: driver.licence_expiry ?? "",
          medical_expiry: driver.medical_expiry ?? "",
          passport_number: driver.passport_number ?? "",
          nida_number: driver.nida_number ?? "",
          other_id_type: driver.other_id_type ?? "Voter ID",
          other_id_number: driver.other_id_number ?? "",
          photo_url: driver.photo_url ?? "",
          residential_address: driver.residential_address ?? driver.address ?? "",
          next_of_kin_name: driver.next_of_kin_name ?? "",
          next_of_kin_relation: driver.next_of_kin_relation ?? "Spouse",
          next_of_kin_phone: driver.next_of_kin_phone ?? "",
          next_of_kin_address: driver.next_of_kin_address ?? "",
          next_of_kin_nida: driver.next_of_kin_nida ?? "",
          next_of_kin_photo_url: driver.next_of_kin_photo_url ?? "",
          next_of_kin_2_name: driver.next_of_kin_2_name ?? "",
          next_of_kin_2_relation: driver.next_of_kin_2_relation ?? "Sibling",
          next_of_kin_2_phone: driver.next_of_kin_2_phone ?? "",
          next_of_kin_2_address: driver.next_of_kin_2_address ?? "",
          next_of_kin_2_nida: driver.next_of_kin_2_nida ?? "",
          next_of_kin_2_photo_url: driver.next_of_kin_2_photo_url ?? "",
          status: driver.status,
          notes: driver.user_notes ?? "",
        });
      } else {
        setCustomLicenceClass(false);
        const todayIso = new Date().toISOString().slice(0, 10);
        setForm({
          ...EMPTY_FORM,
          date_of_joining: todayIso,
          contract_type: "1_year",
          driver_code: getGuaranteedUniqueDriverCode(existingCodes, todayIso),
        });
      }
      setDriverPhotoFile(null);
      setDriverPhotoPreview(null);
      setNokPhotoFile(null);
      setNokPhotoPreview(null);
      setNokPhotoFile2(null);
      setNokPhotoPreview2(null);
    }
  }, [open, driver, existingDrivers]);

  const duplicateDriver = useMemo(() => {
    const raw = (form.driver_code || "").trim().toUpperCase();
    if (!raw) return null;
    return (existingDrivers || []).find(
      (d) => d.id !== driver?.id && (d.driver_code || "").trim().toUpperCase() === raw
    );
  }, [form.driver_code, existingDrivers, driver]);

  const selectedDrivingClass = useMemo(() => {
    const val = (form.licence_class || "").trim().toLowerCase();
    if (!val) return null;
    return TANZANIA_DRIVING_CLASSES.find((c) => c.code.toLowerCase() === val) ?? null;
  }, [form.licence_class]);

  const onDriverPhotoSelected = (file: File | null) => {
    if (!file) { setDriverPhotoFile(null); setDriverPhotoPreview(null); return; }
    if (file.size > 5 * 1024 * 1024) {
      toast.error("Photo too large. Keep under 5 MB.");
      return;
    }
    setDriverPhotoFile(file);
    setDriverPhotoPreview(URL.createObjectURL(file));
  };

  const onNokPhotoSelected = (file: File | null) => {
    if (!file) { setNokPhotoFile(null); setNokPhotoPreview(null); return; }
    if (file.size > 5 * 1024 * 1024) {
      toast.error("Photo too large. Keep under 5 MB.");
      return;
    }
    setNokPhotoFile(file);
    setNokPhotoPreview(URL.createObjectURL(file));
  };

  const onNokPhotoSelected2 = (file: File | null) => {
    if (!file) { setNokPhotoFile2(null); setNokPhotoPreview2(null); return; }
    if (file.size > 5 * 1024 * 1024) {
      toast.error("Photo too large. Keep under 5 MB.");
      return;
    }
    setNokPhotoFile2(file);
    setNokPhotoPreview2(URL.createObjectURL(file));
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    if (!form.full_name.trim()) return toast.error("Driver full name is required");
    const cleanCode = (form.driver_code || "").trim().toUpperCase();
    if (!cleanCode) return toast.error("Driver ID / Code is required");
    if (duplicateDriver) {
      toast.error(`Driver ID "${cleanCode}" is already assigned to ${duplicateDriver.full_name}. Driver ID must be unique.`);
      return;
    }
    setSubmitting(true);
    try {
      let driverPhotoUrl = driver?.photo_url ?? null;
      if (driverPhotoFile) {
        const ext = (driverPhotoFile.name.split(".").pop() || "jpg").toLowerCase();
        const path = `${profile.organisation_id}/drivers/${crypto.randomUUID()}.${ext}`;
        const { error: upErr } = await supabase.storage
          .from("machine-docs")
          .upload(path, driverPhotoFile, { contentType: driverPhotoFile.type, upsert: false });
        if (upErr) throw upErr;
        driverPhotoUrl = path;
      }

      let nokPhotoUrl = driver?.next_of_kin_photo_url ?? null;
      if (nokPhotoFile) {
        const ext = (nokPhotoFile.name.split(".").pop() || "jpg").toLowerCase();
        const path = `${profile.organisation_id}/drivers/nok_${crypto.randomUUID()}.${ext}`;
        const { error: upErr2 } = await supabase.storage
          .from("machine-docs")
          .upload(path, nokPhotoFile, { contentType: nokPhotoFile.type, upsert: false });
        if (upErr2) throw upErr2;
        nokPhotoUrl = path;
      }

      let nokPhotoUrl2 = driver?.next_of_kin_2_photo_url ?? null;
      if (nokPhotoFile2) {
        const ext = (nokPhotoFile2.name.split(".").pop() || "jpg").toLowerCase();
        const path = `${profile.organisation_id}/drivers/nok2_${crypto.randomUUID()}.${ext}`;
        const { error: upErr3 } = await supabase.storage
          .from("machine-docs")
          .upload(path, nokPhotoFile2, { contentType: nokPhotoFile2.type, upsert: false });
        if (upErr3) throw upErr3;
        nokPhotoUrl2 = path;
      }

      const orgId = profile.organisation_id;
      const isLogistixOrg = isLogistixwareAccount(organisation) || orgId === "df6b0c4b-e56b-4694-838a-0381eb480043";
      const preservedTrakzeeKey = driver
        ? driver.trakzee_driver_key ||
          (driver.source === "trakzee_telematics" || isLogistixOrg
            ? normalizeTrakzeeDriverKey(driver.full_name)
            : null)
        : null;

      if (!driver && orgId) {
        await unexcludeTrakzeeDriver(orgId, [form.full_name]);
      }

      const safePayload = serializeDriverPayload({
        driver_code: form.driver_code.trim(),
        full_name: form.full_name.trim(),
        phone: form.phone.trim() || null,
        email: form.email.trim() || null,
        date_of_joining: form.date_of_joining || null,
        contract_type: form.contract_type || "1_year",
        login_pin: form.login_pin.trim() || null,
        licence_number: form.licence_number.trim() || null,
        licence_class: form.licence_class.trim() || null,
        licence_expiry: form.licence_expiry || null,
        medical_expiry: form.medical_expiry || null,
        passport_number: form.passport_number.trim() || null,
        nida_number: form.nida_number.trim() || null,
        other_id_type: form.other_id_number.trim() ? form.other_id_type : null,
        other_id_number: form.other_id_number.trim() || null,
        residential_address: form.residential_address.trim() || null,
        address: form.residential_address.trim() || null,
        photo_url: driverPhotoUrl,
        next_of_kin_name: form.next_of_kin_name.trim() || null,
        next_of_kin_relation: form.next_of_kin_name.trim() ? form.next_of_kin_relation : null,
        next_of_kin_phone: form.next_of_kin_phone.trim() || null,
        next_of_kin_address: form.next_of_kin_address.trim() || null,
        next_of_kin_nida: form.next_of_kin_nida.trim() || null,
        next_of_kin_photo_url: nokPhotoUrl,
        next_of_kin_2_name: form.next_of_kin_2_name.trim() || null,
        next_of_kin_2_relation: form.next_of_kin_2_name.trim() ? form.next_of_kin_2_relation : null,
        next_of_kin_2_phone: form.next_of_kin_2_phone.trim() || null,
        next_of_kin_2_address: form.next_of_kin_2_address.trim() || null,
        next_of_kin_2_nida: form.next_of_kin_2_nida.trim() || null,
        next_of_kin_2_photo_url: nokPhotoUrl2,
        assigned_vehicle: driver?.assigned_vehicle ?? null,
        source: driver?.source ?? null,
        trakzee_driver_key: preservedTrakzeeKey,
        manually_edited: true,
        status: form.status,
        user_notes: form.notes.trim() || null,
      });

      const isTemporaryTelematics = Boolean(driver?.id && String(driver.id).startsWith("telematics-"));
      let targetDbId: string | null = driver && !isTemporaryTelematics ? driver.id : null;

      if ((isTemporaryTelematics || !driver) && orgId) {
        const matchKeys = new Set(
          [
            normalizeTrakzeeDriverKey(driver?.full_name),
            normalizeTrakzeeDriverKey(driver?.trakzee_driver_key),
            normalizeTrakzeeDriverKey(form.full_name),
          ].filter(Boolean),
        );
        const { data: existingRows } = await supabase
          .from("drivers")
          .select("id, full_name, status, notes")
          .eq("organisation_id", orgId);
        const found = (existingRows || []).find((row) => {
          const matchesKey = matchKeys.has(normalizeTrakzeeDriverKey(row.full_name));
          if (!matchesKey) return false;
          // If creating a new driver manually, only reuse a tombstoned row so we revive it cleanly
          return isTemporaryTelematics || isDeletedDriverRecord(row);
        });
        if (found) targetDbId = found.id;
      }

      const { error } = targetDbId
        ? await supabase.from("drivers").update(safePayload).eq("id", targetDbId)
        : await supabase.from("drivers").insert({
            ...safePayload,
            organisation_id: orgId,
          });

      if (error) throw error;
      toast.success(driver ? "Driver updated" : "Driver registered successfully");
      onOpenChange(false);
      onSaved();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to save driver";
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{driver ? "Edit Driver" : "Register New Driver"}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-5">
          {/* Driver Portrait Photo & Basic Contact */}
          <div className="flex items-center gap-4 p-3 rounded-xl border border-border bg-muted/20">
            <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-muted">
              {driverPhotoPreview ? (
                <img src={driverPhotoPreview} alt="Preview" className="h-full w-full object-cover" />
              ) : (
                <CoverImage
                  value={form.photo_url || driver?.photo_url}
                  alt={form.full_name || "Driver"}
                  className="h-full w-full object-cover"
                  fallback={<User className="h-8 w-8 text-muted-foreground" />}
                />
              )}
            </div>
            <div>
              <Label className="text-xs font-semibold">Driver Photo / Picture</Label>
              <div className="flex items-center gap-2 mt-1">
                <label className="flex cursor-pointer items-center gap-2 rounded-md border border-input bg-background px-3 py-1.5 text-xs font-medium hover:bg-accent">
                  <Upload className="h-3.5 w-3.5" />
                  <span>{driverPhotoFile ? driverPhotoFile.name : "Upload photo"}</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => onDriverPhotoSelected(e.target.files?.[0] ?? null)}
                  />
                </label>
              </div>
              <p className="text-[11px] text-muted-foreground mt-0.5">Passport photo format recommended</p>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5 sm:col-span-2">
              <Label>Driver Full Name *</Label>
              <Input
                value={form.full_name}
                onChange={(e) => setForm({ ...form, full_name: e.target.value })}
                placeholder="e.g. Juma Hamisi Bakari"
                maxLength={200}
                required
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label className="text-xs font-semibold">Driver ID / Code *</Label>
                <button
                  type="button"
                  onClick={() => {
                    const nextCode = getGuaranteedUniqueDriverCode(
                      existingDrivers.map((d) => d.driver_code),
                      form.date_of_joining
                    );
                    setForm((prev) => ({ ...prev, driver_code: nextCode }));
                  }}
                  className="text-[10px] text-primary hover:underline flex items-center gap-0.5 cursor-pointer font-medium"
                  title="Generate guaranteed unique Driver ID"
                >
                  <RefreshCw className="h-2.5 w-2.5" /> Auto-Gen Next
                </button>
              </div>
              <Input
                value={form.driver_code}
                onChange={(e) => setForm({ ...form, driver_code: e.target.value.toUpperCase() })}
                placeholder="LW/2026/00008"
                className={`font-mono font-bold text-foreground tracking-wider uppercase h-10 ${
                  duplicateDriver ? "border-destructive focus-visible:ring-destructive" : ""
                }`}
                required
              />
              {duplicateDriver ? (
                <div className="rounded-md border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive flex items-start gap-1.5 mt-1">
                  <Shield className="h-3.5 w-3.5 shrink-0 mt-0.5 text-destructive" />
                  <span>
                    Driver ID <strong>{form.driver_code}</strong> is already taken by <strong>{duplicateDriver.full_name}</strong>.
                    Every driver must have a unique Driver ID.
                  </span>
                </div>
              ) : (
                <p className="text-[10px] text-muted-foreground">Format: LW/YYYY/00001 (YYYY = year driver started working)</p>
              )}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Start Working Date *</Label>
              <Input
                type="date"
                value={form.date_of_joining}
                onChange={(e) => {
                  const newDate = e.target.value;
                  setForm((prev) => ({
                    ...prev,
                    date_of_joining: newDate,
                    driver_code: !driver
                      ? updateStaffNumberYear(prev.driver_code, newDate, "LW")
                      : prev.driver_code,
                  }));
                }}
              />
              <p className="text-[10px] text-muted-foreground">Sets the year in Driver ID (e.g. LW/2026/00008)</p>
            </div>

            <div className="space-y-1.5">
              <Label>Driver Contract Duration *</Label>
              <Select
                value={form.contract_type}
                onValueChange={(v) => setForm({ ...form, contract_type: v as DriverContractType })}
              >
                <SelectTrigger><SelectValue placeholder="Select contract..." /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="1_year">1 Year Contract</SelectItem>
                  <SelectItem value="2_year">2 Year Contract</SelectItem>
                  <SelectItem value="3_year">3 Year Contract</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-[10px] text-muted-foreground">Employment contract term (1 Year, 2 Year, or 3 Year)</p>
            </div>

            <div className="space-y-1.5">
              <Label>Phone number *</Label>
              <Input
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                placeholder="e.g. +255 712 345 678"
                required
              />
              <p className="text-[10px] text-muted-foreground">Used for Driver Portal login & QR scan fast check-in</p>
            </div>

            <div className="space-y-1.5">
              <Label>Email address</Label>
              <Input
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                placeholder="driver@company.com"
              />
            </div>

            <div className="space-y-1.5">
              <Label>Driver Status</Label>
              <Select value={form.status} onValueChange={(v) => setForm({ ...form, status: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="active">Active (Authorized)</SelectItem>
                  <SelectItem value="inactive">Inactive</SelectItem>
                  <SelectItem value="suspended">Suspended</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label>Driving Licence Number</Label>
              <Input
                value={form.licence_number}
                onChange={(e) => setForm({ ...form, licence_number: e.target.value })}
                placeholder="e.g. 1002345678"
              />
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <Label>Driver Residential / Physical Address</Label>
              <Input
                value={form.residential_address}
                onChange={(e) => setForm({ ...form, residential_address: e.target.value })}
                placeholder="e.g. Mbagala Kuu, Plot 42, Dar es Salaam / Dodoma Depot"
              />
              <p className="text-[10px] text-muted-foreground">Permanent residence, street, house number or home village for HR & emergency filing</p>
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <div className="flex items-center justify-between">
                <Label>Licence Class (Tanzania)</Label>
                {form.licence_class && (
                  <span className="text-[10px] font-mono text-primary font-medium">
                    {form.licence_class}
                  </span>
                )}
              </div>
              <Select
                value={
                  customLicenceClass
                    ? "Other"
                    : (TANZANIA_DRIVING_CLASSES.some(
                        (c) => c.code.toLowerCase() === (form.licence_class || "").trim().toLowerCase()
                      )
                        ? TANZANIA_DRIVING_CLASSES.find(
                            (c) => c.code.toLowerCase() === (form.licence_class || "").trim().toLowerCase()
                          )!.code
                        : (form.licence_class ? "Other" : ""))
                }
                onValueChange={(val) => {
                  if (val === "Other") {
                    setCustomLicenceClass(true);
                  } else {
                    setCustomLicenceClass(false);
                    setForm((prev) => ({ ...prev, licence_class: val }));
                  }
                }}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select Tanzania driving licence class..." />
                </SelectTrigger>
                <SelectContent className="max-h-72">
                  {TANZANIA_DRIVING_CLASSES.map((cls) => (
                    <SelectItem key={cls.code} value={cls.code}>
                      <div className="flex flex-col text-left py-0.5">
                        <span className="font-medium text-xs text-foreground">{cls.name}</span>
                        <span className="text-[10px] text-muted-foreground">{cls.description}</span>
                      </div>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {customLicenceClass && (
                <div className="space-y-1 mt-1.5">
                  <Input
                    value={form.licence_class}
                    onChange={(e) => setForm((prev) => ({ ...prev, licence_class: e.target.value }))}
                    placeholder="e.g. Class C, CE, E or international licence"
                    className="text-xs"
                    autoFocus
                  />
                  <p className="text-[10px] text-muted-foreground">Specify custom licence endorsement or foreign class</p>
                </div>
              )}
              {!customLicenceClass && selectedDrivingClass && (
                <p className="text-[11px] text-muted-foreground bg-muted/30 rounded px-2 py-1">
                  {selectedDrivingClass.description}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label>Licence Expiry Date</Label>
              <Input
                type="date"
                value={form.licence_expiry}
                onChange={(e) => setForm({ ...form, licence_expiry: e.target.value })}
              />
            </div>

            <div className="space-y-1.5">
              <Label>Medical Certificate Expiry</Label>
              <Input
                type="date"
                value={form.medical_expiry}
                onChange={(e) => setForm({ ...form, medical_expiry: e.target.value })}
              />
            </div>
          </div>

          {/* National & State ID Verification Section */}
          <div className="rounded-xl border border-border bg-muted/30 p-4 space-y-3">
            <h4 className="text-sm font-semibold text-foreground flex items-center gap-2">
              <Shield className="h-4 w-4 text-primary" /> Driver Legal Identification (KYC)
            </h4>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-xs">NIDA Number (National ID)</Label>
                <Input
                  value={form.nida_number}
                  onChange={(e) => setForm({ ...form, nida_number: e.target.value })}
                  placeholder="e.g. 19880415-14118-00001-24"
                  className="h-9 text-sm font-mono"
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs">Passport Number</Label>
                <Input
                  value={form.passport_number}
                  onChange={(e) => setForm({ ...form, passport_number: e.target.value })}
                  placeholder="e.g. AB123456"
                  className="h-9 text-sm font-mono"
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs">Other Secondary ID Type</Label>
                <Select value={form.other_id_type} onValueChange={(v) => setForm({ ...form, other_id_type: v })}>
                  <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {OTHER_ID_TYPES.map((t) => (
                      <SelectItem key={t} value={t}>{t}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs">Other ID Number</Label>
                <Input
                  value={form.other_id_number}
                  onChange={(e) => setForm({ ...form, other_id_number: e.target.value })}
                  placeholder="e.g. T-129-3891"
                  className="h-9 text-sm"
                />
              </div>
            </div>
          </div>

          {/* Next of Kin Information Section (Dual NOK with Physical Addresses) */}
          <div className="rounded-xl border border-rose-500/20 bg-rose-500/5 p-4 space-y-4">
            <div className="flex items-center justify-between border-b border-rose-500/10 pb-2">
              <h4 className="text-sm font-semibold text-foreground flex items-center gap-2">
                <HeartHandshake className="h-4 w-4 text-rose-500" /> Next of Kin Contacts (Two Emergency Contacts Required)
              </h4>
              <span className="text-[10px] text-muted-foreground uppercase font-semibold">Dual Emergency KYC</span>
            </div>

            {/* Next of Kin 1 (Primary) */}
            <div className="space-y-3 rounded-lg border border-rose-500/10 bg-background/60 p-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-rose-600 flex items-center gap-1.5">
                  <User className="h-3.5 w-3.5" /> Next of Kin 1 (Primary Emergency Contact) *
                </span>
                <span className="text-[10px] bg-rose-500/10 text-rose-600 px-2 py-0.5 rounded font-medium">Primary</span>
              </div>

              <div className="flex items-center gap-4 p-2 rounded-md border border-border bg-background">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-muted">
                  {nokPhotoPreview ? (
                    <img src={nokPhotoPreview} alt="Next of Kin Preview" className="h-full w-full object-cover" />
                  ) : (
                    <CoverImage
                      value={form.next_of_kin_photo_url || driver?.next_of_kin_photo_url}
                      alt={form.next_of_kin_name || "Next of Kin"}
                      className="h-full w-full object-cover"
                      fallback={<User className="h-5 w-5 text-muted-foreground" />}
                    />
                  )}
                </div>
                <div>
                  <Label className="text-[11px] font-semibold">Next of Kin 1 Photo</Label>
                  <div className="flex items-center gap-2 mt-0.5">
                    <label className="flex cursor-pointer items-center gap-1.5 rounded border border-input bg-muted/40 px-2 py-0.5 text-xs hover:bg-accent">
                      <Upload className="h-3 w-3" />
                      <span>{nokPhotoFile ? nokPhotoFile.name : "Attach photo"}</span>
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => onNokPhotoSelected(e.target.files?.[0] ?? null)}
                      />
                    </label>
                  </div>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label className="text-xs">Full Name *</Label>
                  <Input
                    value={form.next_of_kin_name}
                    onChange={(e) => setForm({ ...form, next_of_kin_name: e.target.value })}
                    placeholder="e.g. Rehema Said Bakari"
                    className="h-9 text-sm"
                  />
                </div>

                <div className="space-y-1">
                  <Label className="text-xs">Relationship</Label>
                  <Select value={form.next_of_kin_relation} onValueChange={(v) => setForm({ ...form, next_of_kin_relation: v })}>
                    <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {NOK_RELATIONS.map((r) => (
                        <SelectItem key={r} value={r}>{r}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1">
                  <Label className="text-xs">Phone Number *</Label>
                  <Input
                    value={form.next_of_kin_phone}
                    onChange={(e) => setForm({ ...form, next_of_kin_phone: e.target.value })}
                    placeholder="e.g. +255 754 112 233"
                    className="h-9 text-sm"
                  />
                </div>

                <div className="space-y-1">
                  <Label className="text-xs">NIDA Number</Label>
                  <Input
                    value={form.next_of_kin_nida}
                    onChange={(e) => setForm({ ...form, next_of_kin_nida: e.target.value })}
                    placeholder="e.g. 19900820-21345-00002-18"
                    className="h-9 text-sm font-mono"
                  />
                </div>

                <div className="space-y-1 sm:col-span-2">
                  <Label className="text-xs">Physical / Residential Address *</Label>
                  <Input
                    value={form.next_of_kin_address}
                    onChange={(e) => setForm({ ...form, next_of_kin_address: e.target.value })}
                    placeholder="e.g. House No. 12B, Mbezi Beach, Kinondoni, Dar es Salaam"
                    className="h-9 text-sm"
                  />
                </div>
              </div>
            </div>

            {/* Next of Kin 2 (Secondary) */}
            <div className="space-y-3 rounded-lg border border-border bg-background/60 p-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                  <User className="h-3.5 w-3.5 text-muted-foreground" /> Next of Kin 2 (Secondary Emergency Contact)
                </span>
                <span className="text-[10px] bg-muted text-muted-foreground px-2 py-0.5 rounded font-medium">Alternative</span>
              </div>

              <div className="flex items-center gap-4 p-2 rounded-md border border-border bg-background">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-muted">
                  {nokPhotoPreview2 ? (
                    <img src={nokPhotoPreview2} alt="Next of Kin 2 Preview" className="h-full w-full object-cover" />
                  ) : (
                    <CoverImage
                      value={form.next_of_kin_2_photo_url || driver?.next_of_kin_2_photo_url}
                      alt={form.next_of_kin_2_name || "Next of Kin 2"}
                      className="h-full w-full object-cover"
                      fallback={<User className="h-5 w-5 text-muted-foreground" />}
                    />
                  )}
                </div>
                <div>
                  <Label className="text-[11px] font-semibold">Next of Kin 2 Photo</Label>
                  <div className="flex items-center gap-2 mt-0.5">
                    <label className="flex cursor-pointer items-center gap-1.5 rounded border border-input bg-muted/40 px-2 py-0.5 text-xs hover:bg-accent">
                      <Upload className="h-3 w-3" />
                      <span>{nokPhotoFile2 ? nokPhotoFile2.name : "Attach photo"}</span>
                      <input
                        type="file"
                        accept="image/*"
                        className="sr-only"
                        onChange={(e) => onNokPhotoSelected2(e.target.files?.[0] ?? null)}
                      />
                    </label>
                    {(nokPhotoFile2 || form.next_of_kin_2_photo_url || driver?.next_of_kin_2_photo_url) && (
                      <button
                        type="button"
                        onClick={() => {
                          setNokPhotoFile2(null);
                          setNokPhotoPreview2(null);
                          setForm({ ...form, next_of_kin_2_photo_url: "" });
                        }}
                        className="text-xs text-muted-foreground hover:text-destructive"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label className="text-xs">Full Name</Label>
                  <Input
                    value={form.next_of_kin_2_name}
                    onChange={(e) => setForm({ ...form, next_of_kin_2_name: e.target.value })}
                    placeholder="e.g. Juma Said Bakari"
                    className="h-9 text-sm"
                  />
                </div>

                <div className="space-y-1">
                  <Label className="text-xs">Relationship</Label>
                  <Select value={form.next_of_kin_2_relation} onValueChange={(v) => setForm({ ...form, next_of_kin_2_relation: v })}>
                    <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {NOK_RELATIONS.map((r) => (
                        <SelectItem key={r} value={r}>{r}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1">
                  <Label className="text-xs">Phone Number</Label>
                  <Input
                    value={form.next_of_kin_2_phone}
                    onChange={(e) => setForm({ ...form, next_of_kin_2_phone: e.target.value })}
                    placeholder="e.g. +255 784 990 112"
                    className="h-9 text-sm"
                  />
                </div>

                <div className="space-y-1">
                  <Label className="text-xs">NIDA Number</Label>
                  <Input
                    value={form.next_of_kin_2_nida}
                    onChange={(e) => setForm({ ...form, next_of_kin_2_nida: e.target.value })}
                    placeholder="e.g. 19930412-32110-00003-22"
                    className="h-9 text-sm font-mono"
                  />
                </div>

                <div className="space-y-1 sm:col-span-2">
                  <Label className="text-xs">Physical / Residential Address</Label>
                  <Input
                    value={form.next_of_kin_2_address}
                    onChange={(e) => setForm({ ...form, next_of_kin_2_address: e.target.value })}
                    placeholder="e.g. Plot 88, Kijichi, Temeke, Dar es Salaam"
                    className="h-9 text-sm"
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label>Notes & Remarks</Label>
            <textarea
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              rows={2}
              className="flex min-h-[60px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              placeholder="Driver certifications, health conditions, or route preferences…"
              maxLength={2000}
            />
          </div>

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={submitting || Boolean(duplicateDriver)}>
              {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Save Driver
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function NextOfKinModal({
  open,
  onOpenChange,
  driver,
  onEdit,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  driver: Driver;
  onEdit: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <HeartHandshake className="h-5 w-5 text-rose-500" /> Next of Kin Emergency Profile
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4 pt-2">
          {/* Driver Residential Address Banner */}
          {(driver.residential_address || driver.address) && (
            <div className="rounded-lg border border-primary/20 bg-primary/5 p-2.5 text-xs flex items-start gap-2">
              <MapPin className="h-4 w-4 text-primary shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold text-foreground">Driver Permanent Residence:</span>
                <p className="text-muted-foreground">{driver.residential_address || driver.address}</p>
              </div>
            </div>
          )}

          {/* Next of Kin 1 (Primary) */}
          <div className="rounded-xl border border-rose-500/20 bg-rose-500/5 p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-rose-600 uppercase flex items-center gap-1.5">
                <User className="h-3.5 w-3.5" /> Next of Kin 1 (Primary)
              </span>
              <span className="text-[10px] bg-rose-500/10 text-rose-600 px-2 py-0.5 rounded font-semibold">
                {driver.next_of_kin_relation || "Next of Kin"}
              </span>
            </div>

            <div className="flex items-center gap-3">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-muted">
                <CoverImage
                  value={driver.next_of_kin_photo_url}
                  alt={driver.next_of_kin_name || "Next of Kin"}
                  className="h-full w-full object-cover"
                  fallback={<User className="h-6 w-6 text-muted-foreground" />}
                />
              </div>
              <div>
                <div className="text-sm font-bold text-foreground">{driver.next_of_kin_name || "—"}</div>
                {driver.next_of_kin_phone ? (
                  <a
                    href={`tel:${driver.next_of_kin_phone}`}
                    className="font-bold text-primary hover:underline flex items-center gap-1 text-xs"
                  >
                    <Phone className="h-3 w-3" /> {driver.next_of_kin_phone}
                  </a>
                ) : (
                  <span className="text-xs text-muted-foreground">No phone recorded</span>
                )}
              </div>
            </div>

            <div className="space-y-1 text-xs pt-1 border-t border-rose-500/10">
              <div className="flex justify-between">
                <span className="text-muted-foreground">NIDA Number:</span>
                <span className="font-mono font-medium">{driver.next_of_kin_nida || "Not recorded"}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Address:</span>
                <span className="font-medium text-right max-w-[200px]">{driver.next_of_kin_address || "Not recorded"}</span>
              </div>
            </div>
          </div>

          {/* Next of Kin 2 (Secondary) */}
          <div className="rounded-xl border border-border bg-card p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-foreground uppercase flex items-center gap-1.5">
                <User className="h-3.5 w-3.5 text-muted-foreground" /> Next of Kin 2 (Alternative)
              </span>
              <span className="text-[10px] bg-muted text-muted-foreground px-2 py-0.5 rounded font-semibold">
                {driver.next_of_kin_2_relation || "Alternative Contact"}
              </span>
            </div>

            {driver.next_of_kin_2_name ? (
              <div className="space-y-2">
                <div className="flex items-center gap-3">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-muted">
                    <CoverImage
                      value={driver.next_of_kin_2_photo_url}
                      alt={driver.next_of_kin_2_name || "Next of Kin 2"}
                      className="h-full w-full object-cover"
                      fallback={<User className="h-6 w-6 text-muted-foreground" />}
                    />
                  </div>
                  <div>
                    <div className="text-sm font-bold text-foreground">{driver.next_of_kin_2_name}</div>
                    {driver.next_of_kin_2_phone ? (
                      <a
                        href={`tel:${driver.next_of_kin_2_phone}`}
                        className="font-bold text-primary hover:underline flex items-center gap-1 text-xs"
                      >
                        <Phone className="h-3 w-3" /> {driver.next_of_kin_2_phone}
                      </a>
                    ) : (
                      <span className="text-xs text-muted-foreground">No phone recorded</span>
                    )}
                  </div>
                </div>
                <div className="space-y-1 text-xs pt-1 border-t border-border">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">NIDA Number:</span>
                    <span className="font-mono font-medium">{driver.next_of_kin_2_nida || "Not recorded"}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Address:</span>
                    <span className="font-medium text-right max-w-[200px]">{driver.next_of_kin_2_address || "Not recorded"}</span>
                  </div>
                </div>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground italic">No secondary next of kin registered.</p>
            )}
          </div>
        </div>

        <DialogFooter className="flex sm:justify-between items-center gap-2">
          <Button variant="outline" size="sm" onClick={onEdit}>
            <Pencil className="mr-1.5 h-3.5 w-3.5" /> Edit Details
          </Button>
          <Button size="sm" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DriverDetailModal({
  open,
  onOpenChange,
  driver,
  onEdit,
  onViewNextOfKin,
  onUpdated,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  driver: Driver;
  onEdit: () => void;
  onViewNextOfKin: () => void;
  onUpdated?: () => void;
}) {
  const [copied, setCopied] = useState(false);

  const copyCode = () => {
    if (!driver.driver_code) return;
    navigator.clipboard.writeText(driver.driver_code);
    setCopied(true);
    toast.success(`Driver ID ${driver.driver_code} copied!`);
    setTimeout(() => setCopied(false), 2000);
  };

  const licStatus = scheduleStatus(driver.licence_expiry);
  const medStatus = scheduleStatus(driver.medical_expiry);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center justify-between text-lg pr-4">
            <span className="flex items-center gap-2">
              <User className="h-5 w-5 text-primary" /> Driver Profile & KYC Dossier
            </span>
            <div className="flex items-center gap-2">
              <StatusBadge status={driver.status === "active" ? (licStatus === "overdue" || medStatus === "overdue") ? "overdue" : "active" : "retired"} />
            </div>
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-5 pt-1">
          {/* Top Profile Summary Card */}
          <div className="flex flex-col sm:flex-row items-center sm:items-start gap-4 p-4 rounded-xl border border-border bg-muted/20">
            <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 border-border bg-card shadow-sm">
              <CoverImage
                value={driver.photo_url}
                alt={driver.full_name}
                className="h-full w-full object-cover"
                fallback={<User className="h-10 w-10 text-muted-foreground" />}
              />
            </div>
            <div className="flex-1 text-center sm:text-left space-y-1.5">
              <div className="text-xl font-bold text-foreground">{driver.full_name}</div>
              
              <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-0.5">
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-muted text-foreground border border-border text-xs font-mono font-bold tracking-wider shadow-2xs">
                  <span className="text-[10px] font-sans uppercase font-bold text-muted-foreground">ID</span>
                  <span>{driver.driver_code}</span>
                </div>
                {driver.contract_type && (
                  <Badge className="bg-blue-500/15 text-blue-700 dark:text-blue-300 border border-blue-500/30 text-xs font-semibold">
                    {formatDriverContract(driver.contract_type)}
                  </Badge>
                )}
                {driver.date_of_joining && (
                  <Badge variant="outline" className="text-xs font-mono">
                    Started: {formatDate(driver.date_of_joining)}
                  </Badge>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 px-2 text-xs gap-1 cursor-pointer"
                  onClick={copyCode}
                  title="Copy Driver ID"
                >
                  {copied ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                  <span>{copied ? "Copied" : "Copy ID"}</span>
                </Button>
              </div>

              <p className="text-xs text-muted-foreground pt-1">
                Official personnel ID for Dispatch, Trips, and Equipment Inspection.
              </p>
            </div>
          </div>

          {/* Driver Portal Sign-In Credentials */}
          <div className="rounded-xl border border-primary/20 bg-primary/5 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-semibold text-foreground flex items-center gap-2">
                <Shield className="h-4 w-4 text-primary" /> Driver Portal Credentials
              </h4>
              <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-primary/10 text-primary border border-primary/20">
                /driver login
              </span>
            </div>

            <div className="grid gap-3 sm:grid-cols-3 text-sm">
              <div className="p-3 rounded-lg border border-border bg-card space-y-1">
                <span className="text-[11px] text-muted-foreground flex items-center gap-1">
                  <Phone className="h-3 w-3 text-primary" /> Login Phone
                </span>
                <div className="font-semibold text-foreground truncate">
                  {driver.phone || <span className="italic text-muted-foreground font-normal">Not set</span>}
                </div>
              </div>

              <div className="p-3 rounded-lg border border-border bg-card space-y-1">
                <span className="text-[11px] text-muted-foreground">Driver Code</span>
                <div className="font-mono font-bold text-foreground">
                  {driver.driver_code}
                </div>
              </div>

              <div className="p-3 rounded-lg border border-border bg-card space-y-1">
                <span className="text-[11px] text-muted-foreground">Portal Access</span>
                <div>
                  {driver.login_pin ? (
                    <Badge variant="outline" className="bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/20 text-xs font-semibold">
                      Secured with PIN
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/20 text-xs font-semibold">
                      Pending Activation
                    </Badge>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between text-[11px] text-muted-foreground flex-wrap gap-2 pt-0.5">
              <span>
                Drivers authenticate securely at <strong>/driver</strong> using Phone and PIN.
              </span>
              {driver.login_pin && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-xs text-rose-600 hover:text-rose-700 hover:bg-rose-50 dark:hover:bg-rose-950/30 gap-1"
                  onClick={async () => {
                    const ok = confirm(`Reset portal access for ${driver.full_name}? The driver will need to verify their ID and create a new PIN upon next login.`);
                    if (!ok) return;
                    const res = await saveDriverPin(driver.id, null);
                    if (res.success) {
                      toast.success(`Portal access reset for ${driver.full_name}. Next login will prompt to verify ID and set a new PIN.`);
                      onUpdated?.();
                      onOpenChange(false);
                    } else {
                      toast.error("Failed to reset portal access");
                    }
                  }}
                >
                  <RotateCcw className="h-3 w-3" />
                  Reset Access PIN
                </Button>
              )}
            </div>
          </div>

          {/* Quick Contact & Communications */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="p-3.5 rounded-xl border border-border bg-card space-y-1">
              <span className="text-xs text-muted-foreground flex items-center gap-1.5">
                <Phone className="h-3.5 w-3.5 text-primary" /> Phone Number
              </span>
              <div>
                {driver.phone ? (
                  <a
                    href={`tel:${driver.phone}`}
                    className="text-sm font-semibold text-primary hover:underline"
                  >
                    {driver.phone}
                  </a>
                ) : (
                  <span className="text-sm text-muted-foreground">—</span>
                )}
              </div>
            </div>

            <div className="p-3.5 rounded-xl border border-border bg-card space-y-1">
              <span className="text-xs text-muted-foreground flex items-center gap-1.5">
                <Mail className="h-3.5 w-3.5 text-primary" /> Email Address
              </span>
              <div>
                {driver.email ? (
                  <a
                    href={`mailto:${driver.email}`}
                    className="text-sm font-semibold text-primary hover:underline break-all"
                  >
                    {driver.email}
                  </a>
                ) : (
                  <span className="text-sm text-muted-foreground">—</span>
                )}
              </div>
            </div>
          </div>

          {/* Driving Licence & Medical Examination */}
          <div className="rounded-xl border border-border bg-card p-4 space-y-3">
            <h4 className="text-sm font-semibold text-foreground flex items-center gap-2">
              <CreditCard className="h-4 w-4 text-primary" /> Driving Licence & Medical Clearance
            </h4>

            <div className="grid gap-3 sm:grid-cols-2 text-sm">
              <div className="p-3 rounded-lg border border-border bg-muted/20 space-y-1">
                <span className="text-xs text-muted-foreground">Licence Number & Class</span>
                <div className="font-bold text-foreground">
                  {driver.licence_number ?? "Not registered"} {driver.licence_class ? `(${driver.licence_class})` : ""}
                </div>
              </div>

              <div className="p-3 rounded-lg border border-border bg-muted/20 space-y-1">
                <span className="text-xs text-muted-foreground flex items-center gap-1">
                  <Calendar className="h-3 w-3" /> Licence Expiry
                </span>
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-foreground">{formatDate(driver.licence_expiry)}</span>
                  <StatusBadge status={licStatus} />
                </div>
              </div>

              <div className="p-3 rounded-lg border border-border bg-muted/20 space-y-1 sm:col-span-2">
                <span className="text-xs text-muted-foreground flex items-center gap-1">
                  <Calendar className="h-3 w-3" /> Medical Certificate Expiry
                </span>
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-foreground">{formatDate(driver.medical_expiry)}</span>
                  {driver.medical_expiry && <StatusBadge status={medStatus} />}
                </div>
              </div>
            </div>
          </div>

          {/* National Legal Identification (KYC) */}
          <div className="rounded-xl border border-border bg-card p-4 space-y-3">
            <h4 className="text-sm font-semibold text-foreground flex items-center gap-2">
              <Shield className="h-4 w-4 text-primary" /> Legal Identification & KYC Documents
            </h4>

            <div className="grid gap-3 sm:grid-cols-3 text-sm">
              <div className="p-3 rounded-lg border border-border bg-muted/20 space-y-1">
                <span className="text-xs text-muted-foreground uppercase font-bold text-primary">NIDA Number</span>
                <div className="font-mono font-medium text-xs break-all text-foreground">
                  {driver.nida_number || "Not recorded"}
                </div>
              </div>

              <div className="p-3 rounded-lg border border-border bg-muted/20 space-y-1">
                <span className="text-xs text-muted-foreground uppercase font-bold text-foreground">Passport No.</span>
                <div className="font-mono font-medium text-xs text-foreground">
                  {driver.passport_number || "Not recorded"}
                </div>
              </div>

              <div className="p-3 rounded-lg border border-border bg-muted/20 space-y-1">
                <span className="text-xs text-muted-foreground uppercase font-bold text-foreground">
                  {driver.other_id_type || "Secondary ID"}
                </span>
                <div className="font-medium text-xs text-foreground">
                  {driver.other_id_number || "Not recorded"}
                </div>
              </div>

              {(driver.residential_address || driver.address) && (
                <div className="p-3 rounded-lg border border-primary/20 bg-primary/5 space-y-1 sm:col-span-2">
                  <span className="text-xs text-primary uppercase font-bold flex items-center gap-1">
                    <MapPin className="h-3.5 w-3.5" /> Driver Permanent Residence / Address
                  </span>
                  <div className="font-medium text-xs text-foreground">
                    {driver.residential_address || driver.address}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Next of Kin Emergency Profile (Dual NOK) */}
          <div className="rounded-xl border border-rose-500/20 bg-rose-500/5 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-semibold text-foreground flex items-center gap-2">
                <HeartHandshake className="h-4 w-4 text-rose-500" /> Next of Kin Contacts (Emergency KYC)
              </h4>
              <span className="text-[10px] uppercase font-bold text-rose-600 bg-rose-500/10 px-2 py-0.5 rounded">
                Dual Contacts
              </span>
            </div>

            {/* NOK 1 */}
            {driver.next_of_kin_name ? (
              <div className="flex items-start gap-4 p-3 rounded-lg border border-border bg-background">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-muted">
                  <CoverImage
                    value={driver.next_of_kin_photo_url}
                    alt={driver.next_of_kin_name}
                    className="h-full w-full object-cover"
                    fallback={<User className="h-6 w-6 text-muted-foreground" />}
                  />
                </div>
                <div className="space-y-1.5 flex-1">
                  <div className="flex items-center justify-between">
                    <div className="font-bold text-foreground text-sm">{driver.next_of_kin_name}</div>
                    <span className="text-[10px] bg-rose-500/10 text-rose-600 px-1.5 py-0.5 rounded font-semibold">
                      Primary ({driver.next_of_kin_relation || "Next of Kin"})
                    </span>
                  </div>
                  <div className="grid gap-1 sm:grid-cols-2 text-xs text-muted-foreground">
                    {driver.next_of_kin_phone && (
                      <span className="flex items-center gap-1">
                        <Phone className="h-3 w-3 text-primary" />
                        <a href={`tel:${driver.next_of_kin_phone}`} className="font-semibold text-primary hover:underline">
                          {driver.next_of_kin_phone}
                        </a>
                      </span>
                    )}
                    {driver.next_of_kin_nida && (
                      <span className="font-mono text-[11px]">
                        NIDA: {driver.next_of_kin_nida}
                      </span>
                    )}
                    {driver.next_of_kin_address && (
                      <span className="sm:col-span-2 flex items-center gap-1 text-[11px]">
                        <MapPin className="h-3 w-3 text-muted-foreground shrink-0" />
                        Address: {driver.next_of_kin_address}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="text-xs text-muted-foreground italic p-2">
                No primary next of kin recorded.
              </div>
            )}

            {/* NOK 2 */}
            {driver.next_of_kin_2_name && (
              <div className="flex items-start gap-4 p-3 rounded-lg border border-border bg-background">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-muted">
                  <CoverImage
                    value={driver.next_of_kin_2_photo_url}
                    alt={driver.next_of_kin_2_name}
                    className="h-full w-full object-cover"
                    fallback={<User className="h-6 w-6 text-muted-foreground" />}
                  />
                </div>
                <div className="space-y-1.5 flex-1">
                  <div className="flex items-center justify-between">
                    <div className="font-bold text-foreground text-sm">{driver.next_of_kin_2_name}</div>
                    <span className="text-[10px] bg-muted text-muted-foreground px-1.5 py-0.5 rounded font-semibold">
                      Alternative ({driver.next_of_kin_2_relation || "Secondary"})
                    </span>
                  </div>
                  <div className="grid gap-1 sm:grid-cols-2 text-xs text-muted-foreground">
                    {driver.next_of_kin_2_phone && (
                      <span className="flex items-center gap-1">
                        <Phone className="h-3 w-3 text-primary" />
                        <a href={`tel:${driver.next_of_kin_2_phone}`} className="font-semibold text-primary hover:underline">
                          {driver.next_of_kin_2_phone}
                        </a>
                      </span>
                    )}
                    {driver.next_of_kin_2_nida && (
                      <span className="font-mono text-[11px]">
                        NIDA: {driver.next_of_kin_2_nida}
                      </span>
                    )}
                    {driver.next_of_kin_2_address && (
                      <span className="sm:col-span-2 flex items-center gap-1 text-[11px]">
                        <MapPin className="h-3 w-3 text-muted-foreground shrink-0" />
                        Address: {driver.next_of_kin_2_address}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* User Notes */}
          {driver.user_notes && (
            <div className="rounded-xl border border-border bg-muted/20 p-3.5 space-y-1">
              <span className="text-xs font-semibold text-foreground">Operational Notes & Remarks</span>
              <p className="text-xs text-muted-foreground whitespace-pre-wrap">{driver.user_notes}</p>
            </div>
          )}
        </div>

        <DialogFooter className="flex sm:justify-between items-center gap-2 pt-2">
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={onEdit} className="gap-1.5 cursor-pointer">
              <Pencil className="h-3.5 w-3.5" /> Edit Driver Profile
            </Button>
            <Button variant="outline" size="sm" className="gap-1.5 cursor-pointer" asChild>
              <Link to={`/fleet/drivers/${driver.id}/print`}>
                <Printer className="h-3.5 w-3.5" /> Print Driver Dossier
              </Link>
            </Button>
          </div>
          <Button size="sm" onClick={() => onOpenChange(false)} className="cursor-pointer">
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
