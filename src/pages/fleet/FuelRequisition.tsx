import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useUserRole } from "@/hooks/useUserRole";
import { isEnterpriseFleet } from "@/lib/fleetTiers";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageLoader, EmptyState } from "@/components/PageLoader";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { SearchableVehicleSelect } from "@/components/fleet/SearchableVehicleSelect";
import { SearchableDriverSelect } from "@/components/fleet/SearchableDriverSelect";
import { FuelStationSelect } from "@/components/fleet/FuelStationSelect";
import { FuelOrderPdfDialog } from "@/components/fleet/FuelOrderPdfDialog";
import {
  SAFE_MACHINE_COLUMNS,
  SAFE_DRIVER_COLUMNS,
  parseMachine,
  parseDriver,
  type FleetVehicle,
  type FleetDriver,
} from "@/lib/fleet-metadata";
import { convertToTzs } from "@/services/crossBorderCorridors";
import { getOrganisationFuelLedger } from "@/services/financeService";
import {
  FUEL_TYPES,
  FUEL_CURRENCIES,
  listFuelRequisitions,
  createFuelRequisition,
  updateFuelRequisition,
  submitFuelRequisition,
  approveFuelRequisition,
  rejectOrReturnFuelRequisition,
  markAuthorizedPdfDistribution,
  confirmFuelIssued,
  allocateRequisitionToTrip,
  closeFuelRequisition,
  deleteFuelRequisition,
  calculateRequisitionTotal,
  canGenerateAuthorizedPdf,
  canEditRequisition,
  canSubmitRequisition,
  canApproveOrReject,
  canConfirmFuelIssued,
  canAllocateToTrip,
  canCloseRequisition,
  isTripEligibleForAllocation,
  formatTripDisplayRef,
  buildUnifiedFuelAccountViews,
  type FuelRequisitionRecord,
  type FuelRequisitionStatus,
  type FuelRequisitionActor,
} from "@/services/fuelRequisitionService";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import {
  Fuel,
  Plus,
  Search,
  ShieldCheck,
  FileText,
  Printer,
  CheckCircle2,
  XCircle,
  RotateCcw,
  Clock,
  Truck,
  Route,
  Receipt,
  Lock,
  ArrowRight,
  BarChart3,
  History,
  Send,
  Pencil,
  Trash2,
  Eye,
  RefreshCw,
  AlertTriangle,
  Building2,
  User,
  CheckCheck,
  Sparkles,
} from "lucide-react";

const STATUS_META: Record<
  FuelRequisitionStatus,
  { label: string; badgeClass: string; stepIndex: number }
> = {
  draft: {
    label: "Draft",
    badgeClass: "bg-muted text-muted-foreground border-border",
    stepIndex: 0,
  },
  pending_approval: {
    label: "Pending Approval",
    badgeClass: "bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30",
    stepIndex: 1,
  },
  returned: {
    label: "Returned for Correction",
    badgeClass: "bg-orange-500/10 text-orange-700 dark:text-orange-400 border-orange-500/30",
    stepIndex: 0,
  },
  rejected: {
    label: "Rejected",
    badgeClass: "bg-rose-500/10 text-rose-700 dark:text-rose-400 border-rose-500/30",
    stepIndex: 1,
  },
  approved: {
    label: "Approved (Order Ready)",
    badgeClass: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30",
    stepIndex: 2,
  },
  pending_allocation: {
    label: "Pending Trip Allocation",
    badgeClass: "bg-sky-500/10 text-sky-700 dark:text-sky-400 border-sky-500/30",
    stepIndex: 4,
  },
  allocated: {
    label: "Allocated to Trip",
    badgeClass: "bg-indigo-500/10 text-indigo-700 dark:text-indigo-400 border-indigo-500/30",
    stepIndex: 5,
  },
  closed: {
    label: "Closed",
    badgeClass: "bg-emerald-600/15 text-emerald-800 dark:text-emerald-300 border-emerald-600/30",
    stepIndex: 6,
  },
};

const WORKFLOW_STEPS = [
  "Create Requisition",
  "Management Approval",
  "Approved Fuel Order PDF",
  "Fuel Issued & Confirmed",
  "Truck Account Posted (1x)",
  "Trip Fuel Account Updated",
  "Closed",
];

type ReqFormState = {
  machine_id: string;
  driver_id: string;
  driver_code: string;
  driver_name: string;
  driver_phone: string;
  fuel_type: string;
  filling_station: string;
  requested_litres: string;
  pump_price: string;
  currency: string;
  requested_trip_id: string;
  requested_trip_ref: string;
  odometer_km: string;
  remarks: string;
};

const EMPTY_FORM: ReqFormState = {
  machine_id: "",
  driver_id: "",
  driver_code: "",
  driver_name: "",
  driver_phone: "",
  fuel_type: "Diesel",
  filling_station: "",
  requested_litres: "",
  pump_price: "",
  currency: "TZS",
  requested_trip_id: "none",
  requested_trip_ref: "",
  odometer_km: "",
  remarks: "",
};

export default function FuelRequisition() {
  const { organisation, profile, user } = useAuth();
  const { isManager, isOwner, isAdmin, role } = useUserRole();
  const [searchParams, setSearchParams] = useSearchParams();

  const activeOrgId = organisation?.id || profile?.organisation_id || "";
  const isEnterprise = isEnterpriseFleet(organisation);
  const canApprove = Boolean(isManager || isOwner || isAdmin);

  const actor: FuelRequisitionActor = useMemo(
    () => ({
      userId: user?.id ?? null,
      name: profile?.full_name || user?.email?.split("@")[0] || "Operations User",
      role: role || "member",
    }),
    [user?.id, user?.email, profile?.full_name, role]
  );

  const validTabs = ["requisitions", "approvals", "issue", "pending-allocation", "accounts", "audit"];
  const initialTab = searchParams.get("tab") || "requisitions";
  const [activeTab, setActiveTab] = useState<string>(
    validTabs.includes(initialTab) ? initialTab : "requisitions"
  );

  useEffect(() => {
    const qTab = searchParams.get("tab") || "requisitions";
    if (validTabs.includes(qTab) && qTab !== activeTab) {
      setActiveTab(qTab);
    }
  }, [searchParams]);

  const handleTabChange = (next: string) => {
    setActiveTab(next);
    const params = new URLSearchParams(searchParams);
    if (next === "requisitions") params.delete("tab");
    else params.set("tab", next);
    setSearchParams(params, { replace: true });
  };

  // Core data state
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [requisitions, setRequisitions] = useState<FuelRequisitionRecord[]>([]);
  const [machines, setMachines] = useState<FleetVehicle[]>([]);
  const [drivers, setDrivers] = useState<FleetDriver[]>([]);
  const [trips, setTrips] = useState<any[]>([]);
  const [fuelLogs, setFuelLogs] = useState<any[]>([]);

  // Filters
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [accountViewMode, setAccountViewMode] = useState<"truck" | "trip">("truck");

  // Modals
  const [formOpen, setFormOpen] = useState(false);
  const [editingReq, setEditingReq] = useState<FuelRequisitionRecord | null>(null);
  const [form, setForm] = useState<ReqFormState>(EMPTY_FORM);
  const [savingForm, setSavingForm] = useState(false);

  const [reviewReq, setReviewReq] = useState<FuelRequisitionRecord | null>(null);
  const [reviewMode, setReviewMode] = useState<"approve" | "returned" | "rejected">("approve");
  const [reviewNote, setReviewNote] = useState("");
  const [reviewBusy, setReviewBusy] = useState(false);

  const [pdfReq, setPdfReq] = useState<FuelRequisitionRecord | null>(null);

  const [issueReq, setIssueReq] = useState<FuelRequisitionRecord | null>(null);
  const [issueForm, setIssueForm] = useState({
    actual_litres: "",
    actual_pump_price: "",
    actual_amount: "",
    receipt_number: "",
    actual_odometer_km: "",
    issued_at: new Date().toISOString().slice(0, 10),
    trip_id: "none",
    close_immediately: false,
    note: "",
  });
  const [issueBusy, setIssueBusy] = useState(false);

  const [allocateReq, setAllocateReq] = useState<FuelRequisitionRecord | null>(null);
  const [allocateTripId, setAllocateTripId] = useState<string>("");
  const [allocateShowAllTrucks, setAllocateShowAllTrucks] = useState(false);
  const [allocateCloseImmediately, setAllocateCloseImmediately] = useState(true);
  const [allocateNote, setAllocateNote] = useState("");
  const [allocateBusy, setAllocateBusy] = useState(false);

  const [detailReq, setDetailReq] = useState<FuelRequisitionRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<FuelRequisitionRecord | null>(null);

  const loadData = async (silent = false) => {
    if (!activeOrgId) return;
    if (!silent) setLoading(true);
    else setRefreshing(true);

    try {
      const [reqs, { data: machRows }, { data: drvRows }, { data: tripRows }, ledger] =
        await Promise.all([
          listFuelRequisitions(activeOrgId),
          supabase
            .from("machines")
            .select(SAFE_MACHINE_COLUMNS)
            .eq("organisation_id", activeOrgId)
            .order("name"),
          supabase
            .from("drivers")
            .select(SAFE_DRIVER_COLUMNS)
            .eq("organisation_id", activeOrgId)
            .order("full_name"),
          (supabase as any)
            .from("trips")
            .select("id, machine_id, driver_id, origin, destination, status, client_name, client_order_no, cargo_description, fuel_used_l, cost, start_at, created_at")
            .eq("organisation_id", activeOrgId)
            .order("created_at", { ascending: false })
            .limit(400),
          getOrganisationFuelLedger(activeOrgId),
        ]);

      setRequisitions(reqs);
      setMachines((machRows || []).map(parseMachine));
      setDrivers((drvRows || []).map(parseDriver));
      setTrips(tripRows || []);
      setFuelLogs(ledger.logs || []);
    } catch (err: any) {
      console.error("Fuel Requisition load error:", err);
      toast.error(err?.message || "Failed to load Fuel Requisition records");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    if (!activeOrgId || !isEnterprise) {
      setLoading(false);
      return;
    }
    void loadData(false);

    const onSync = () => void loadData(true);
    window.addEventListener("mc_fuel_updated", onSync);

    let channel: any = null;
    try {
      channel = supabase
        .channel(`fuel-requisitions-dept-${activeOrgId}`)
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "fuel_requisitions",
            filter: `organisation_id=eq.${activeOrgId}`,
          },
          () => void loadData(true)
        )
        .subscribe();
    } catch {
      // non-fatal if realtime unavailable
    }

    return () => {
      window.removeEventListener("mc_fuel_updated", onSync);
      if (channel) supabase.removeChannel(channel);
    };
  }, [activeOrgId, isEnterprise]);

  // Derived maps & KPIs
  const tripById = useMemo(() => new Map(trips.map((t) => [t.id, t])), [trips]);

  const kpis = useMemo(() => {
    let pendingApproval = 0;
    let approvedReady = 0;
    let pendingAllocation = 0;
    let allocatedOpen = 0;
    let closedCount = 0;
    let confirmedLitres = 0;
    let confirmedCostTzs = 0;

    requisitions.forEach((r) => {
      if (r.status === "pending_approval") pendingApproval++;
      else if (r.status === "approved") approvedReady++;
      else if (r.status === "pending_allocation") pendingAllocation++;
      else if (r.status === "allocated") allocatedOpen++;
      else if (r.status === "closed") closedCount++;

      if (r.fuel_log_id) {
        confirmedLitres += Number(r.actual_litres || 0);
        confirmedCostTzs +=
          Number(r.actual_amount_tzs) ||
          convertToTzs(Number(r.actual_amount || 0), r.currency);
      }
    });

    return {
      total: requisitions.length,
      pendingApproval,
      approvedReady,
      pendingAllocation,
      allocatedOpen,
      closedCount,
      confirmedLitres: Math.round(confirmedLitres * 100) / 100,
      confirmedCostTzs: Math.round(confirmedCostTzs),
    };
  }, [requisitions]);

  const filteredRequisitions = useMemo(() => {
    return requisitions.filter((r) => {
      if (statusFilter !== "all" && r.status !== statusFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        const hay = [
          r.requisition_number,
          r.transaction_id,
          r.truck_registration,
          r.driver_name,
          r.driver_code,
          r.driver_phone,
          r.filling_station,
          r.receipt_number,
          r.requested_trip_ref,
          r.approval_code,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [requisitions, statusFilter, search]);

  const pendingApprovalList = useMemo(
    () => requisitions.filter((r) => r.status === "pending_approval"),
    [requisitions]
  );

  const returnedOrRejectedList = useMemo(
    () => requisitions.filter((r) => r.status === "returned" || r.status === "rejected"),
    [requisitions]
  );

  const approvedReadyList = useMemo(
    () => requisitions.filter((r) => r.status === "approved"),
    [requisitions]
  );

  const pendingAllocationList = useMemo(
    () => requisitions.filter((r) => r.status === "pending_allocation"),
    [requisitions]
  );

  const { truckAccounts, tripAccounts } = useMemo(
    () =>
      buildUnifiedFuelAccountViews({
        machines,
        trips,
        fuelLogs,
        requisitions,
      }),
    [machines, trips, fuelLogs, requisitions]
  );

  const allAuditEvents = useMemo(() => {
    const items: Array<{
      id: string;
      requisition_number: string;
      truck_registration: string;
      transaction_id: string | null;
      action: string;
      label: string;
      actor_name: string;
      actor_role?: string | null;
      to_status: FuelRequisitionStatus;
      note?: string | null;
      timestamp: string;
    }> = [];
    requisitions.forEach((r) => {
      (r.audit_trail || []).forEach((ev) => {
        items.push({
          id: `${r.id}_${ev.id}`,
          requisition_number: r.requisition_number,
          truck_registration: r.truck_registration,
          transaction_id: r.transaction_id,
          action: ev.action,
          label: ev.label,
          actor_name: ev.actor_name,
          actor_role: ev.actor_role,
          to_status: ev.to_status,
          note: ev.note,
          timestamp: ev.timestamp,
        });
      });
    });
    return items.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  }, [requisitions]);

  // Trips available for the selected truck in the Create/Edit form
  const formTruckTrips = useMemo(() => {
    if (!form.machine_id) return [];
    return trips.filter(
      (t) => t.machine_id === form.machine_id && isTripEligibleForAllocation(t)
    );
  }, [trips, form.machine_id]);

  // Live auto-calculated total = litres x pump price
  const computedFormTotal = useMemo(
    () =>
      calculateRequisitionTotal(
        Number(form.requested_litres) || 0,
        Number(form.pump_price) || 0,
        form.currency
      ),
    [form.requested_litres, form.pump_price, form.currency]
  );

  const computedFormTotalTzs = useMemo(
    () => convertToTzs(computedFormTotal, form.currency),
    [computedFormTotal, form.currency]
  );

  // Handlers
  const openCreateForm = () => {
    setEditingReq(null);
    setForm(EMPTY_FORM);
    setFormOpen(true);
  };

  const openEditForm = (req: FuelRequisitionRecord) => {
    setEditingReq(req);
    setForm({
      machine_id: req.machine_id,
      driver_id: req.driver_id || "",
      driver_code: req.driver_code || "",
      driver_name: req.driver_name || "",
      driver_phone: req.driver_phone || "",
      fuel_type: req.fuel_type || "Diesel",
      filling_station: req.filling_station || "",
      requested_litres: String(req.requested_litres || ""),
      pump_price: String(req.pump_price || ""),
      currency: req.currency || "TZS",
      requested_trip_id: req.requested_trip_id || "none",
      requested_trip_ref: req.requested_trip_ref || "",
      odometer_km: req.odometer_km != null ? String(req.odometer_km) : "",
      remarks: req.remarks || "",
    });
    setFormOpen(true);
  };

  const handleVehicleSelect = (vehicleId: string) => {
    const v = machines.find((m) => m.id === vehicleId);
    const odo = v?.current_odometer_km ?? v?.current_hours;
    setForm((prev) => ({
      ...prev,
      machine_id: vehicleId,
      odometer_km: odo != null ? String(odo) : prev.odometer_km,
      requested_trip_id: "none",
      requested_trip_ref: "",
    }));
  };

  const handleDriverSelect = (driverId: string) => {
    if (!driverId) {
      setForm((prev) => ({
        ...prev,
        driver_id: "",
        driver_code: "",
        driver_name: "",
        driver_phone: "",
      }));
      return;
    }
    const d = drivers.find((x) => x.id === driverId);
    setForm((prev) => ({
      ...prev,
      driver_id: driverId,
      driver_code: (d as any)?.driver_code || (d as any)?.license_number || d?.id.slice(0, 8).toUpperCase() || "",
      driver_name: d?.full_name || prev.driver_name,
      driver_phone: d?.phone || prev.driver_phone,
    }));
  };

  const handleFormTripSelect = (tripId: string) => {
    if (tripId === "none") {
      setForm((prev) => ({ ...prev, requested_trip_id: "none", requested_trip_ref: "" }));
      return;
    }
    const chosen = trips.find((t) => t.id === tripId);
    setForm((prev) => ({
      ...prev,
      requested_trip_id: tripId,
      requested_trip_ref: chosen ? formatTripDisplayRef(chosen) : "",
    }));
  };

  const handleSaveRequisition = async (submitImmediately: boolean) => {
    if (!activeOrgId) return;
    if (!form.machine_id) return toast.error("Please select a truck registration.");
    if (!form.driver_name.trim()) return toast.error("Please select or enter the driver name.");
    if (!form.filling_station.trim()) return toast.error("Please select a filling station.");
    if (!(Number(form.requested_litres) > 0)) return toast.error("Please enter valid fuel litres.");
    if (Number(form.pump_price) < 0 || form.pump_price === "") {
      return toast.error("Please enter the pump price per litre.");
    }

    const vehicle = machines.find((m) => m.id === form.machine_id);
    const truckReg = vehicle?.plate_number || vehicle?.name || "Fleet Truck";

    setSavingForm(true);
    try {
      const payload = {
        machine_id: form.machine_id,
        truck_registration: truckReg,
        driver_id: form.driver_id || null,
        driver_code: form.driver_code || null,
        driver_name: form.driver_name.trim(),
        driver_phone: form.driver_phone || null,
        fuel_type: form.fuel_type,
        filling_station: form.filling_station.trim(),
        requested_litres: Number(form.requested_litres),
        pump_price: Number(form.pump_price),
        currency: form.currency,
        odometer_km: form.odometer_km !== "" ? Number(form.odometer_km) : null,
        remarks: form.remarks || null,
        requested_trip_id: form.requested_trip_id !== "none" ? form.requested_trip_id : null,
        requested_trip_ref: form.requested_trip_ref || null,
        submitForApproval: submitImmediately,
      };

      const saved = editingReq
        ? await updateFuelRequisition(editingReq, payload, actor)
        : await createFuelRequisition(activeOrgId, payload, actor);

      toast.success(
        submitImmediately
          ? `Requisition ${saved.requisition_number} submitted for Management Approval!`
          : `Requisition ${saved.requisition_number} saved as draft.`
      );
      setFormOpen(false);
      setEditingReq(null);
      await loadData(true);
    } catch (err: any) {
      toast.error(err?.message || "Failed to save fuel requisition");
    } finally {
      setSavingForm(false);
    }
  };

  const handleQuickSubmit = async (req: FuelRequisitionRecord) => {
    try {
      await submitFuelRequisition(req, actor);
      toast.success(`${req.requisition_number} submitted for Management Approval`);
      await loadData(true);
    } catch (err: any) {
      toast.error(err?.message || "Failed to submit requisition");
    }
  };

  const openReviewModal = (req: FuelRequisitionRecord, mode: "approve" | "returned" | "rejected") => {
    setReviewReq(req);
    setReviewMode(mode);
    setReviewNote("");
  };

  const handleConfirmReview = async () => {
    if (!reviewReq) return;
    if ((reviewMode === "returned" || reviewMode === "rejected") && !reviewNote.trim()) {
      return toast.error("Please enter a reason before returning or rejecting.");
    }
    setReviewBusy(true);
    try {
      if (reviewMode === "approve") {
        const updated = await approveFuelRequisition(reviewReq, actor, reviewNote);
        toast.success(`Approved! Authorized Fuel Order PDF unlocked for ${updated.requisition_number}.`);
        setReviewReq(null);
        await loadData(true);
        // Automatically open the authorized Fuel Order PDF so management/operations can print or distribute right away
        setPdfReq(updated);
      } else {
        const updated = await rejectOrReturnFuelRequisition(reviewReq, reviewMode, reviewNote, actor);
        toast.info(
          reviewMode === "returned"
            ? `${updated.requisition_number} returned to Operations for correction.`
            : `${updated.requisition_number} rejected.`
        );
        setReviewReq(null);
        await loadData(true);
      }
    } catch (err: any) {
      toast.error(err?.message || "Review action failed");
    } finally {
      setReviewBusy(false);
    }
  };

  const openIssueModal = (req: FuelRequisitionRecord) => {
    setIssueReq(req);
    const hasValidReqTrip =
      req.requested_trip_id && isTripEligibleForAllocation(tripById.get(req.requested_trip_id));
    setIssueForm({
      actual_litres: String(req.requested_litres),
      actual_pump_price: String(req.pump_price),
      actual_amount: String(req.requested_amount),
      receipt_number: "",
      actual_odometer_km: req.odometer_km != null ? String(req.odometer_km) : "",
      issued_at: new Date().toISOString().slice(0, 10),
      trip_id: hasValidReqTrip ? req.requested_trip_id! : "none",
      close_immediately: false,
      note: "",
    });
  };

  const handleConfirmIssueSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!issueReq) return;
    setIssueBusy(true);
    try {
      const updated = await confirmFuelIssued(
        issueReq,
        {
          actual_litres: Number(issueForm.actual_litres),
          actual_pump_price: Number(issueForm.actual_pump_price),
          actual_amount: Number(issueForm.actual_amount),
          receipt_number: issueForm.receipt_number.trim(),
          actual_odometer_km: issueForm.actual_odometer_km !== "" ? Number(issueForm.actual_odometer_km) : null,
          issued_at: issueForm.issued_at,
          trip_id: issueForm.trip_id !== "none" ? issueForm.trip_id : null,
          close_immediately: issueForm.close_immediately,
          note: issueForm.note,
        },
        actor
      );
      if (updated.status === "pending_allocation") {
        toast.success(
          `Fuel confirmed (${updated.transaction_id}) & posted once to Truck ${updated.truck_registration}. Held in Pending Trip Allocation.`
        );
      } else {
        toast.success(
          `Fuel confirmed (${updated.transaction_id}), posted once to Truck & allocated to Trip Fuel Account!`
        );
      }
      setIssueReq(null);
      await loadData(true);
    } catch (err: any) {
      toast.error(err?.message || "Failed to confirm fuel issuance");
    } finally {
      setIssueBusy(false);
    }
  };

  const openAllocateModal = (req: FuelRequisitionRecord) => {
    setAllocateReq(req);
    setAllocateShowAllTrucks(false);
    setAllocateCloseImmediately(true);
    setAllocateNote("");
    const truckTrips = trips.filter(
      (t) => t.machine_id === req.machine_id && isTripEligibleForAllocation(t)
    );
    setAllocateTripId(truckTrips[0]?.id || "");
  };

  const handleConfirmAllocate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!allocateReq) return;
    if (!allocateTripId) return toast.error("Please select a confirmed trip to allocate this fuel transaction to.");
    setAllocateBusy(true);
    try {
      const updated = await allocateRequisitionToTrip(allocateReq, allocateTripId, actor, {
        closeImmediately: allocateCloseImmediately,
        note: allocateNote,
      });
      toast.success(
        updated.status === "closed"
          ? `${updated.transaction_id} allocated to Trip Fuel Account & requisition closed!`
          : `${updated.transaction_id} allocated to Trip Fuel Account (same fuel transaction — no duplicate posting)!`
      );
      setAllocateReq(null);
      await loadData(true);
    } catch (err: any) {
      toast.error(err?.message || "Trip allocation failed");
    } finally {
      setAllocateBusy(false);
    }
  };

  const handleCloseReq = async (req: FuelRequisitionRecord) => {
    try {
      const updated = await closeFuelRequisition(req, actor);
      toast.success(`Requisition ${updated.requisition_number} closed cleanly.`);
      if (detailReq?.id === updated.id) setDetailReq(updated);
      await loadData(true);
    } catch (err: any) {
      toast.error(err?.message || "Failed to close requisition");
    }
  };

  const handleDeleteReq = async () => {
    if (!deleteTarget) return;
    try {
      await deleteFuelRequisition(deleteTarget);
      toast.success(`Deleted ${deleteTarget.requisition_number}`);
      setDeleteTarget(null);
      await loadData(true);
    } catch (err: any) {
      toast.error(err?.message || "Cannot delete requisition");
    }
  };

  // Enterprise Tier Guard — Standard Fleet remains untouched
  if (!isEnterprise) {
    return (
      <div className="p-6 max-w-3xl mx-auto">
        <div className="rounded-xl border border-border bg-card p-8 text-center space-y-4 shadow-sm">
          <div className="h-12 w-12 rounded-xl bg-primary/10 text-primary flex items-center justify-center mx-auto">
            <Sparkles className="h-6 w-6" />
          </div>
          <div className="space-y-1.5">
            <Badge variant="outline" className="text-primary border-primary/30 bg-primary/5">
              Enterprise Fleet Department
            </Badge>
            <h1 className="text-xl font-bold text-foreground">
              Independent Fuel Requisition &amp; Trip Allocation
            </h1>
            <p className="text-sm text-muted-foreground max-w-xl mx-auto">
              The independent <strong>Fuel Requisition</strong> department (with Management Approvals, Authorized Fuel Order PDFs, Pending Trip Allocation holding queue, and unified Truck &amp; Trip Fuel Accounts) is available on the <strong>Enterprise Fleet</strong> plan. Your Standard Fleet Fuel Logs continue working normally.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
            <Button asChild>
              <Link to="/fuel">
                <Fuel className="h-4 w-4 mr-1.5" />
                Go to Standard Fuel Logs
              </Link>
            </Button>
            <Button variant="outline" asChild>
              <Link to="/finance/fuel">Fuel Finance Reconciliation</Link>
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (loading) return <PageLoader />;

  const renderStatusBadge = (status: FuelRequisitionStatus) => {
    const meta = STATUS_META[status] || STATUS_META.draft;
    return (
      <span
        className={cn(
          "inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border whitespace-nowrap",
          meta.badgeClass
        )}
      >
        {meta.label}
      </span>
    );
  };

  const issueModalTrips = issueReq
    ? trips.filter((t) => t.machine_id === issueReq.machine_id && isTripEligibleForAllocation(t))
    : [];

  const allocateModalTrips = allocateReq
    ? trips.filter((t) => {
        if (!isTripEligibleForAllocation(t)) return false;
        return allocateShowAllTrucks ? true : t.machine_id === allocateReq.machine_id;
      })
    : [];

  return (
    <div className="space-y-6 p-4 sm:p-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
              <Fuel className="h-6 w-6 text-primary" />
              Fuel Requisition
            </h1>
            <Badge variant="outline" className="text-[11px] border-primary/30 bg-primary/5 text-primary font-semibold">
              Enterprise Fuel Department
            </Badge>
          </div>
          <p className="text-sm text-muted-foreground">
            Controlled fuel requisition approval, authorized Fuel Order PDFs, single-posted Truck Fuel Accounts, and Trip Allocation with full audit trail.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void loadData(true)}
            disabled={refreshing}
            className="gap-1.5"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} />
            Refresh
          </Button>
          <Button variant="outline" size="sm" asChild className="gap-1.5">
            <Link to="/fuel">
              <Fuel className="h-3.5 w-3.5 text-primary" />
              Fuel &amp; Bowser Logs
            </Link>
          </Button>
          <Button size="sm" onClick={openCreateForm} className="gap-1.5 shadow-xs font-semibold">
            <Plus className="h-4 w-4" />
            New Fuel Requisition
          </Button>
        </div>
      </div>

      {/* KPI Cards matching platform design language */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <button
          type="button"
          onClick={() => handleTabChange("approvals")}
          className="text-left rounded-xl border border-border bg-card p-4 shadow-sm hover:border-amber-500/50 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span className="uppercase tracking-wider">Pending Approval</span>
            <span className="rounded-md bg-amber-500/10 p-1.5 text-amber-600">
              <Clock className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 text-2xl font-bold text-foreground">{kpis.pendingApproval}</p>
          <p className="text-[11px] text-muted-foreground mt-0.5">Awaiting management sign-off</p>
        </button>

        <button
          type="button"
          onClick={() => handleTabChange("issue")}
          className="text-left rounded-xl border border-border bg-card p-4 shadow-sm hover:border-emerald-500/50 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span className="uppercase tracking-wider">Approved Orders</span>
            <span className="rounded-md bg-emerald-500/10 p-1.5 text-emerald-600">
              <ShieldCheck className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 text-2xl font-bold text-foreground">{kpis.approvedReady}</p>
          <p className="text-[11px] text-muted-foreground mt-0.5">PDF unlocked · ready to issue</p>
        </button>

        <button
          type="button"
          onClick={() => handleTabChange("pending-allocation")}
          className="text-left rounded-xl border border-border bg-card p-4 shadow-sm hover:border-sky-500/50 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span className="uppercase tracking-wider">Pending Allocation</span>
            <span className="rounded-md bg-sky-500/10 p-1.5 text-sky-600">
              <Route className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 text-2xl font-bold text-foreground">{kpis.pendingAllocation}</p>
          <p className="text-[11px] text-muted-foreground mt-0.5">Held on Truck ID · awaiting trip</p>
        </button>

        <button
          type="button"
          onClick={() => handleTabChange("accounts")}
          className="text-left rounded-xl border border-border bg-card p-4 shadow-sm hover:border-primary/50 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span className="uppercase tracking-wider">Confirmed Fuel</span>
            <span className="rounded-md bg-primary/10 p-1.5 text-primary">
              <Fuel className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 text-2xl font-bold text-foreground">{formatNumber(kpis.confirmedLitres)} L</p>
          <p className="text-[11px] text-muted-foreground mt-0.5 font-mono">{formatMoney(kpis.confirmedCostTzs)}</p>
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusFilter("closed");
            handleTabChange("requisitions");
          }}
          className="text-left rounded-xl border border-border bg-card p-4 shadow-sm hover:border-emerald-500/50 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span className="uppercase tracking-wider">Closed &amp; Audited</span>
            <span className="rounded-md bg-emerald-500/10 p-1.5 text-emerald-600">
              <CheckCheck className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 text-2xl font-bold text-foreground">{kpis.closedCount}</p>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            {kpis.allocatedOpen > 0 ? `${kpis.allocatedOpen} allocated ready to close` : "All allocated orders closed"}
          </p>
        </button>
      </div>

      {/* Controls Governance Strip (mirrors PDF Controls footer) */}
      <div className="rounded-xl border border-primary/20 bg-primary/5 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-foreground">
          <span className="font-semibold text-primary flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5" /> Active Department Controls:
          </span>
          <span>1. Approved PDF Only</span>
          <span>·</span>
          <span>2. Unique Transaction ID (`FTX-...`)</span>
          <span>·</span>
          <span>3. Single Posting (Truck &amp; Trip share 1 fuel transaction — zero duplicate expense)</span>
          <span>·</span>
          <span>4. Full Audit Trail</span>
        </div>
        <Link
          to="/finance/fuel"
          className="text-primary font-semibold hover:underline inline-flex items-center gap-1 shrink-0"
        >
          Fuel Reconciliation <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      {/* Department Tabs */}
      <Tabs value={activeTab} onValueChange={handleTabChange} className="space-y-4">
        <TabsList className="flex flex-wrap h-auto gap-1 bg-muted/60 p-1">
          <TabsTrigger value="requisitions" className="text-xs gap-1.5">
            <FileText className="h-3.5 w-3.5" />
            All Requisitions ({kpis.total})
          </TabsTrigger>
          <TabsTrigger value="approvals" className="text-xs gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5" />
            Management Approvals
            {kpis.pendingApproval > 0 && (
              <Badge className="h-4 px-1.5 text-[10px] bg-amber-600 text-white">{kpis.pendingApproval}</Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="issue" className="text-xs gap-1.5">
            <Printer className="h-3.5 w-3.5" />
            Authorized Orders &amp; Issue
            {kpis.approvedReady > 0 && (
              <Badge className="h-4 px-1.5 text-[10px] bg-emerald-600 text-white">{kpis.approvedReady}</Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="pending-allocation" className="text-xs gap-1.5">
            <Route className="h-3.5 w-3.5" />
            Pending Trip Allocation
            {kpis.pendingAllocation > 0 && (
              <Badge className="h-4 px-1.5 text-[10px] bg-sky-600 text-white">{kpis.pendingAllocation}</Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="accounts" className="text-xs gap-1.5">
            <BarChart3 className="h-3.5 w-3.5" />
            Truck &amp; Trip Accounts
          </TabsTrigger>
          <TabsTrigger value="audit" className="text-xs gap-1.5">
            <History className="h-3.5 w-3.5" />
            Audit Trail ({allAuditEvents.length})
          </TabsTrigger>
        </TabsList>

        {/* ================================================================
            TAB 1: ALL REQUISITIONS MASTER REGISTER
           ================================================================ */}
        <TabsContent value="requisitions" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-3.5 shadow-sm">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search order #, tx ID, truck plate, driver, station, receipt #..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-9 h-9 text-xs"
              />
            </div>

            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-[210px] h-9 text-xs">
                <SelectValue placeholder="Filter by status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Workflow Stages</SelectItem>
                <SelectItem value="draft">Draft</SelectItem>
                <SelectItem value="pending_approval">Pending Approval</SelectItem>
                <SelectItem value="returned">Returned for Correction</SelectItem>
                <SelectItem value="rejected">Rejected</SelectItem>
                <SelectItem value="approved">Approved (Ready to Issue)</SelectItem>
                <SelectItem value="pending_allocation">Pending Trip Allocation</SelectItem>
                <SelectItem value="allocated">Allocated to Trip</SelectItem>
                <SelectItem value="closed">Closed</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {filteredRequisitions.length === 0 ? (
            <EmptyState
              icon={<Fuel className="h-6 w-6 text-muted-foreground" />}
              title="No fuel requisitions found"
              description={
                search || statusFilter !== "all"
                  ? "Try clearing your search or status filter."
                  : "Create your first controlled fuel requisition to start the approval, order PDF, and trip allocation workflow."
              }
              action={
                <Button size="sm" onClick={openCreateForm}>
                  <Plus className="h-4 w-4 mr-1.5" />
                  Create Fuel Requisition
                </Button>
              }
            />
          ) : (
            <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="py-3 px-4 font-semibold">Order / Tx ID</th>
                      <th className="py-3 px-4 font-semibold">Truck &amp; Driver</th>
                      <th className="py-3 px-4 font-semibold">Station &amp; Fuel</th>
                      <th className="py-3 px-4 font-semibold text-right">Litres &amp; Amount</th>
                      <th className="py-3 px-4 font-semibold">Trip Reference</th>
                      <th className="py-3 px-4 font-semibold text-center">Status</th>
                      <th className="py-3 px-4 font-semibold text-right">Workflow Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {filteredRequisitions.map((r) => {
                      const linkedTrip = r.allocated_trip_id
                        ? tripById.get(r.allocated_trip_id)
                        : r.requested_trip_id
                        ? tripById.get(r.requested_trip_id)
                        : null;
                      const displayLitres = r.actual_litres ?? r.requested_litres;
                      const displayAmt = r.actual_amount ?? r.requested_amount;

                      return (
                        <tr key={r.id} className="hover:bg-muted/25 transition-colors">
                          <td className="py-3 px-4 whitespace-nowrap">
                            <div className="font-mono font-bold text-primary">{r.requisition_number}</div>
                            {r.transaction_id ? (
                              <div className="font-mono text-[10px] text-emerald-700 dark:text-emerald-400">
                                {r.transaction_id} {r.receipt_number ? `· Rcpt #${r.receipt_number}` : ""}
                              </div>
                            ) : (
                              <div className="text-[10px] text-muted-foreground">{formatDate(r.created_at)}</div>
                            )}
                          </td>

                          <td className="py-3 px-4">
                            <div className="font-mono font-bold text-foreground flex items-center gap-1">
                              <Truck className="h-3 w-3 text-primary shrink-0" />
                              {r.truck_registration}
                            </div>
                            <div className="text-[11px] text-muted-foreground truncate max-w-[190px]">
                              {r.driver_name}
                              {r.driver_code ? ` (${r.driver_code})` : ""}
                            </div>
                          </td>

                          <td className="py-3 px-4">
                            <div className="font-semibold text-foreground">{r.filling_station}</div>
                            <div className="text-[11px] text-muted-foreground">
                              {r.fuel_type}
                              {r.odometer_km != null ? ` · ${formatNumber(r.odometer_km)} km` : ""}
                            </div>
                          </td>

                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="font-mono font-bold text-foreground">
                              {formatNumber(displayLitres)} L
                            </div>
                            <div className="font-mono text-[11px] text-muted-foreground">
                              {r.currency} {formatNumber(displayAmt)}
                              {r.actual_litres != null && (
                                <span className="ml-1 text-emerald-600 font-semibold">(Actual)</span>
                              )}
                            </div>
                          </td>

                          <td className="py-3 px-4 max-w-[200px]">
                            {linkedTrip ? (
                              <div className="space-y-0.5">
                                <div className="font-medium text-foreground truncate">
                                  {linkedTrip.origin} → {linkedTrip.destination}
                                </div>
                                <div className="text-[10px] text-muted-foreground">
                                  {r.allocated_trip_id ? "Allocated to Trip Account" : "Requested Ref"}
                                </div>
                              </div>
                            ) : r.requested_trip_ref ? (
                              <span className="text-foreground">{r.requested_trip_ref}</span>
                            ) : (
                              <span className="text-muted-foreground italic">
                                {r.status === "pending_allocation" ? "Held on Truck ID" : "None yet"}
                              </span>
                            )}
                          </td>

                          <td className="py-3 px-4 text-center whitespace-nowrap">
                            {renderStatusBadge(r.status)}
                            {r.rejection_reason && (r.status === "returned" || r.status === "rejected") && (
                              <div
                                className="text-[10px] text-rose-600 max-w-[160px] truncate mt-0.5 mx-auto"
                                title={r.rejection_reason}
                              >
                                {r.rejection_reason}
                              </div>
                            )}
                          </td>

                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="flex items-center justify-end gap-1.5">
                              {canEditRequisition(r.status) && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-7 px-2 text-[11px] gap-1"
                                  onClick={() => openEditForm(r)}
                                >
                                  <Pencil className="h-3 w-3" /> Edit
                                </Button>
                              )}
                              {canSubmitRequisition(r.status) && (
                                <Button
                                  size="sm"
                                  className="h-7 px-2 text-[11px] gap-1"
                                  onClick={() => void handleQuickSubmit(r)}
                                >
                                  <Send className="h-3 w-3" /> Submit
                                </Button>
                              )}
                              {canApproveOrReject(r.status) && canApprove && (
                                <Button
                                  size="sm"
                                  className="h-7 px-2.5 text-[11px] gap-1 bg-emerald-600 hover:bg-emerald-700 text-white"
                                  onClick={() => openReviewModal(r, "approve")}
                                >
                                  <ShieldCheck className="h-3 w-3" /> Review
                                </Button>
                              )}
                              {canGenerateAuthorizedPdf(r.status) && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-7 px-2 text-[11px] gap-1 border-primary/30 text-primary hover:bg-primary/10"
                                  onClick={() => setPdfReq(r)}
                                  title="Generate & Print Authorized Fuel Order PDF"
                                >
                                  <Printer className="h-3 w-3" /> PDF
                                </Button>
                              )}
                              {canConfirmFuelIssued(r) && (
                                <Button
                                  size="sm"
                                  className="h-7 px-2.5 text-[11px] gap-1"
                                  onClick={() => openIssueModal(r)}
                                >
                                  <Receipt className="h-3 w-3" /> Confirm Issue
                                </Button>
                              )}
                              {canAllocateToTrip(r) && (
                                <Button
                                  size="sm"
                                  className="h-7 px-2.5 text-[11px] gap-1 bg-sky-600 hover:bg-sky-700 text-white"
                                  onClick={() => openAllocateModal(r)}
                                >
                                  <Route className="h-3 w-3" /> Allocate Trip
                                </Button>
                              )}
                              {canCloseRequisition(r) && (
                                <Button
                                  size="sm"
                                  className="h-7 px-2.5 text-[11px] gap-1 bg-emerald-600 hover:bg-emerald-700 text-white"
                                  onClick={() => void handleCloseReq(r)}
                                >
                                  <CheckCheck className="h-3 w-3" /> Close
                                </Button>
                              )}
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-7 w-7 p-0"
                                title="View Details & Audit Trail"
                                onClick={() => setDetailReq(r)}
                              >
                                <Eye className="h-3.5 w-3.5" />
                              </Button>
                              {!r.fuel_log_id && canApprove && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
                                  title="Delete Unposted Requisition"
                                  onClick={() => setDeleteTarget(r)}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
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
          )}
        </TabsContent>

        {/* ================================================================
            TAB 2: MANAGEMENT APPROVALS QUEUE
           ================================================================ */}
        <TabsContent value="approvals" className="space-y-4">
          {pendingApprovalList.length === 0 ? (
            <EmptyState
              icon={<ShieldCheck className="h-6 w-6 text-emerald-600" />}
              title="No fuel requisitions awaiting approval"
              description="All submitted fuel requests have been reviewed by Management."
            />
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {pendingApprovalList.map((r) => (
                <div
                  key={r.id}
                  className="rounded-xl border border-amber-500/30 bg-card p-4 shadow-sm space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-sm text-primary">
                          {r.requisition_number}
                        </span>
                        {renderStatusBadge(r.status)}
                      </div>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        Requested by <strong>{r.created_by_name || "Operations"}</strong> · {formatDate(r.submitted_at || r.created_at)}
                      </p>
                    </div>
                    <div className="text-right">
                      <div className="font-mono font-black text-base text-foreground">
                        {r.currency} {formatNumber(r.requested_amount)}
                      </div>
                      <div className="text-[11px] font-mono text-muted-foreground">
                        {formatNumber(r.requested_litres)} L @ {formatNumber(r.pump_price)}/{r.currency}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 rounded-lg bg-muted/30 border border-border/70 p-2.5 text-xs">
                    <div>
                      <span className="text-[10px] uppercase text-muted-foreground block">Truck &amp; Odometer</span>
                      <span className="font-mono font-bold text-foreground">{r.truck_registration}</span>
                      {r.odometer_km != null && (
                        <span className="text-muted-foreground ml-1">({formatNumber(r.odometer_km)} km)</span>
                      )}
                    </div>
                    <div>
                      <span className="text-[10px] uppercase text-muted-foreground block">Driver</span>
                      <span className="font-semibold text-foreground">{r.driver_name}</span>
                      {r.driver_phone && <span className="text-muted-foreground block text-[10px]">{r.driver_phone}</span>}
                    </div>
                    <div>
                      <span className="text-[10px] uppercase text-muted-foreground block">Filling Station</span>
                      <span className="font-semibold text-foreground">{r.filling_station} ({r.fuel_type})</span>
                    </div>
                    <div>
                      <span className="text-[10px] uppercase text-muted-foreground block">Trip Reference</span>
                      <span className="text-foreground">{r.requested_trip_ref || "Pending Trip Allocation"}</span>
                    </div>
                  </div>

                  {r.remarks && (
                    <p className="text-xs text-muted-foreground italic bg-muted/20 rounded px-2.5 py-1.5 border border-border/50">
                      &ldquo;{r.remarks}&rdquo;
                    </p>
                  )}

                  {canApprove ? (
                    <div className="flex flex-wrap items-center justify-end gap-2 pt-1 border-t border-border">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 text-xs gap-1 border-orange-500/40 text-orange-700 hover:bg-orange-500/10"
                        onClick={() => openReviewModal(r, "returned")}
                      >
                        <RotateCcw className="h-3.5 w-3.5" /> Return for Correction
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 text-xs gap-1 border-rose-500/40 text-rose-700 hover:bg-rose-500/10"
                        onClick={() => openReviewModal(r, "rejected")}
                      >
                        <XCircle className="h-3.5 w-3.5" /> Reject
                      </Button>
                      <Button
                        size="sm"
                        className="h-8 text-xs gap-1 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                        onClick={() => openReviewModal(r, "approve")}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" /> Approve &amp; Unlock PDF
                      </Button>
                    </div>
                  ) : (
                    <div className="text-[11px] text-amber-700 dark:text-amber-400 flex items-center gap-1.5 pt-1 border-t border-border">
                      <Lock className="h-3.5 w-3.5" /> Awaiting Management (Manager / GM / Owner) approval to unlock Fuel Order PDF.
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {returnedOrRejectedList.length > 0 && (
            <div className="rounded-xl border border-border bg-card p-4 space-y-2.5">
              <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Returned / Rejected Requisitions ({returnedOrRejectedList.length})
              </h3>
              <div className="divide-y divide-border text-xs">
                {returnedOrRejectedList.map((r) => (
                  <div key={r.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-foreground">{r.requisition_number}</span>
                        <span className="font-mono text-muted-foreground">{r.truck_registration}</span>
                        {renderStatusBadge(r.status)}
                      </div>
                      <p className="text-rose-600 dark:text-rose-400 text-[11px]">
                        Reason: <strong>{r.rejection_reason || "No reason recorded"}</strong> ({r.reviewed_by_name || "Management"})
                      </p>
                    </div>
                    {r.status === "returned" && (
                      <Button size="sm" variant="outline" className="h-7 text-xs gap-1" onClick={() => openEditForm(r)}>
                        <Pencil className="h-3 w-3" /> Edit &amp; Resubmit
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </TabsContent>

        {/* ================================================================
            TAB 3: APPROVED ORDERS (PDF DISTRIBUTION & FUEL ISSUED CONFIRMATION)
           ================================================================ */}
        <TabsContent value="issue" className="space-y-4">
          {approvedReadyList.length === 0 ? (
            <EmptyState
              icon={<Printer className="h-6 w-6 text-muted-foreground" />}
              title="No approved fuel orders awaiting confirmation"
              description="Once Management approves a fuel requisition, its Authorized Fuel Order PDF appears here for Driver & Filling Station issuance and actual fuel confirmation."
            />
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {approvedReadyList.map((r) => (
                <div
                  key={r.id}
                  className="rounded-xl border border-emerald-500/30 bg-card p-4 shadow-sm space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-sm text-primary">
                          {r.requisition_number}
                        </span>
                        <Badge variant="outline" className="font-mono text-[10px] text-emerald-700 border-emerald-500/30 bg-emerald-500/10">
                          {r.approval_code || "APPROVED"}
                        </Badge>
                      </div>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        Approved by <strong>{r.reviewed_by_name || "Management"}</strong> · {formatDate(r.reviewed_at || r.created_at)}
                      </p>
                    </div>
                    <div className="text-right font-mono">
                      <div className="font-bold text-foreground">{formatNumber(r.requested_litres)} L</div>
                      <div className="text-[11px] text-muted-foreground">
                        {r.currency} {formatNumber(r.requested_amount)}
                      </div>
                    </div>
                  </div>

                  <div className="text-xs grid grid-cols-2 gap-2 rounded-lg bg-muted/25 p-2.5 border border-border/60">
                    <div>
                      <span className="text-[10px] text-muted-foreground block">Truck</span>
                      <span className="font-mono font-bold">{r.truck_registration}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-muted-foreground block">Filling Station</span>
                      <span className="font-semibold">{r.filling_station}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-muted-foreground block">Driver</span>
                      <span className="font-medium">{r.driver_name}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-muted-foreground block">Trip Ref</span>
                      <span className="truncate block">{r.requested_trip_ref || "Will hold for Trip Allocation"}</span>
                    </div>
                  </div>

                  {/* Driver & Station PDF Receipt Tracking */}
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <span
                      className={cn(
                        "inline-flex items-center gap-1 px-2 py-0.5 rounded-md border",
                        r.driver_pdf_sent_at
                          ? "bg-emerald-500/10 text-emerald-700 border-emerald-500/30 font-semibold"
                          : "bg-muted text-muted-foreground border-border"
                      )}
                    >
                      <User className="h-3 w-3" />
                      {r.driver_pdf_sent_at ? "Driver Received PDF" : "Driver PDF Pending"}
                    </span>
                    <span
                      className={cn(
                        "inline-flex items-center gap-1 px-2 py-0.5 rounded-md border",
                        r.station_pdf_sent_at
                          ? "bg-emerald-500/10 text-emerald-700 border-emerald-500/30 font-semibold"
                          : "bg-muted text-muted-foreground border-border"
                      )}
                    >
                      <Building2 className="h-3 w-3" />
                      {r.station_pdf_sent_at ? "Station Received PDF" : "Station PDF Pending"}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 text-xs gap-1.5 border-primary/30 text-primary hover:bg-primary/10"
                      onClick={() => setPdfReq(r)}
                    >
                      <Printer className="h-3.5 w-3.5" />
                      Authorized Fuel Order PDF
                    </Button>
                    <Button
                      size="sm"
                      className="h-8 text-xs gap-1.5 font-semibold"
                      onClick={() => openIssueModal(r)}
                    >
                      <Receipt className="h-3.5 w-3.5" />
                      Confirm Fuel Issued
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </TabsContent>

        {/* ================================================================
            TAB 4: PENDING TRIP ALLOCATION (HELD AGAINST TRUCK ID)
           ================================================================ */}
        <TabsContent value="pending-allocation" className="space-y-4">
          <div className="rounded-xl border border-sky-500/30 bg-sky-500/5 p-3.5 text-xs flex items-start gap-2.5">
            <AlertTriangle className="h-4 w-4 text-sky-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-foreground">
                Confirmed Fuel Held Against Truck ID (Zero Duplicate Posting)
              </p>
              <p className="text-muted-foreground mt-0.5">
                These fuel issues are already posted <strong>once</strong> to the Truck Fuel Account and visible in Fuel Logs &amp; Fuel Reconciliation. Assign each transaction to the truck&apos;s next confirmed trip to update the Trip Fuel Account using the exact same fuel transaction ID.
              </p>
            </div>
          </div>

          {pendingAllocationList.length === 0 ? (
            <EmptyState
              icon={<Route className="h-6 w-6 text-emerald-600" />}
              title="No fuel transactions pending trip allocation"
              description="Every confirmed fuel transaction has already been allocated to a confirmed trip."
            />
          ) : (
            <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="py-3 px-4 font-semibold">Transaction / Order</th>
                      <th className="py-3 px-4 font-semibold">Truck ID &amp; Driver</th>
                      <th className="py-3 px-4 font-semibold">Station &amp; Receipt #</th>
                      <th className="py-3 px-4 font-semibold text-right">Confirmed Litres</th>
                      <th className="py-3 px-4 font-semibold text-right">Confirmed Cost</th>
                      <th className="py-3 px-4 font-semibold">Issued Date</th>
                      <th className="py-3 px-4 font-semibold text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {pendingAllocationList.map((r) => (
                      <tr key={r.id} className="hover:bg-muted/25">
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
                            {r.transaction_id}
                          </div>
                          <div className="font-mono text-[10px] text-muted-foreground">
                            {r.requisition_number}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-mono font-bold text-foreground">{r.truck_registration}</div>
                          <div className="text-[11px] text-muted-foreground">{r.driver_name}</div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-foreground">{r.filling_station}</div>
                          <div className="font-mono text-[10px] text-muted-foreground">
                            Receipt #{r.receipt_number || "—"}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-bold">
                          {formatNumber(r.actual_litres || 0)} L
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-bold text-foreground">
                          {formatMoney(
                            Number(r.actual_amount_tzs) ||
                              convertToTzs(Number(r.actual_amount || 0), r.currency)
                          )}
                        </td>
                        <td className="py-3 px-4 text-muted-foreground whitespace-nowrap">
                          {formatDate(r.issued_at || r.created_at)}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <Button
                            size="sm"
                            className="h-7 text-xs gap-1 bg-sky-600 hover:bg-sky-700 text-white"
                            onClick={() => openAllocateModal(r)}
                          >
                            <Route className="h-3.5 w-3.5" /> Assign to Confirmed Trip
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

        {/* ================================================================
            TAB 5: UNIFIED TRUCK FUEL ACCOUNT & TRIP FUEL ACCOUNT VIEWS
           ================================================================ */}
        <TabsContent value="accounts" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-lg border border-border bg-muted/40 p-1">
              <button
                type="button"
                onClick={() => setAccountViewMode("truck")}
                className={cn(
                  "px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors",
                  accountViewMode === "truck"
                    ? "bg-primary text-primary-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <Truck className="h-3.5 w-3.5" />
                Truck Fuel Accounts ({truckAccounts.length})
              </button>
              <button
                type="button"
                onClick={() => setAccountViewMode("trip")}
                className={cn(
                  "px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors",
                  accountViewMode === "trip"
                    ? "bg-primary text-primary-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <Route className="h-3.5 w-3.5" />
                Trip Fuel Accounts ({tripAccounts.length})
              </button>
            </div>
            <p className="text-xs text-muted-foreground">
              Both views read the <strong>same canonical fuel transaction ID</strong> — zero double counting.
            </p>
          </div>

          {accountViewMode === "truck" ? (
            truckAccounts.length === 0 ? (
              <EmptyState
                icon={<Truck className="h-6 w-6 text-muted-foreground" />}
                title="No truck fuel transactions yet"
                description="Confirmed fuel requisitions and direct fuel logs appear here automatically."
              />
            ) : (
              <div className="space-y-3">
                {truckAccounts.map((acc) => (
                  <div key={acc.machine_id} className="rounded-xl border border-border bg-card p-4 shadow-sm space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border">
                      <div className="flex items-center gap-2.5">
                        <div className="p-2 rounded-lg bg-primary/10 text-primary">
                          <Truck className="h-4 w-4" />
                        </div>
                        <div>
                          <div className="font-mono font-bold text-sm text-foreground">
                            {acc.truck_registration}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {acc.transaction_count} fuel transaction(s) · {acc.requisition_count} via Fuel Requisition
                            {acc.pending_allocation_count > 0 && (
                              <span className="ml-1.5 text-sky-600 font-semibold">
                                ({acc.pending_allocation_count} pending trip allocation)
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="text-right font-mono">
                        <div className="font-bold text-sm text-primary">{formatMoney(acc.total_cost_tzs)}</div>
                        <div className="text-xs text-muted-foreground">{formatNumber(acc.total_litres)} L total</div>
                      </div>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="text-[10px] uppercase text-muted-foreground border-b border-border/60">
                          <tr>
                            <th className="py-1.5 pr-3">Unique Tx ID</th>
                            <th className="py-1.5 pr-3">Date</th>
                            <th className="py-1.5 pr-3">Station &amp; Receipt</th>
                            <th className="py-1.5 pr-3">Linked Trip</th>
                            <th className="py-1.5 pr-3 text-right">Litres</th>
                            <th className="py-1.5 text-right">Cost (TZS)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border/40">
                          {acc.transactions.slice(0, 8).map((tx) => (
                            <tr key={tx.fuel_log_id}>
                              <td className="py-2 pr-3 font-mono font-semibold text-primary whitespace-nowrap">
                                {tx.transaction_id}
                                {tx.requisition_number && (
                                  <span className="text-[10px] text-muted-foreground ml-1">({tx.requisition_number})</span>
                                )}
                              </td>
                              <td className="py-2 pr-3 text-muted-foreground whitespace-nowrap">
                                {formatDate(tx.recorded_at)}
                              </td>
                              <td className="py-2 pr-3">
                                <span className="font-medium text-foreground">{tx.station}</span>
                                {tx.receipt_number && (
                                  <span className="text-[10px] font-mono text-muted-foreground ml-1.5">
                                    #{tx.receipt_number}
                                  </span>
                                )}
                              </td>
                              <td className="py-2 pr-3">
                                {tx.trip_label ? (
                                  <span className="text-foreground">{tx.trip_label}</span>
                                ) : (
                                  <Badge variant="outline" className="text-[10px] text-sky-700 border-sky-500/30 bg-sky-500/10">
                                    Pending Trip Allocation
                                  </Badge>
                                )}
                              </td>
                              <td className="py-2 pr-3 text-right font-mono">{formatNumber(tx.litres)} L</td>
                              <td className="py-2 text-right font-mono font-semibold">{formatMoney(tx.cost_tzs)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : tripAccounts.length === 0 ? (
            <EmptyState
              icon={<Route className="h-6 w-6 text-muted-foreground" />}
              title="No trip fuel accounts accumulated yet"
              description="Once confirmed fuel orders are linked to trips, accumulated litres and actual fuel cost per trip appear here."
            />
          ) : (
            <div className="space-y-3">
              {tripAccounts.map((acc) => (
                <div key={acc.trip_id} className="rounded-xl border border-border bg-card p-4 shadow-sm space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border">
                    <div className="flex items-center gap-2.5">
                      <div className="p-2 rounded-lg bg-emerald-500/10 text-emerald-600">
                        <Route className="h-4 w-4" />
                      </div>
                      <div>
                        <div className="font-bold text-sm text-foreground flex items-center gap-2 flex-wrap">
                          <span>{acc.origin} → {acc.destination}</span>
                          <Badge variant="outline" className="font-mono text-[10px]">
                            {acc.truck_registration}
                          </Badge>
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {acc.client_name ? `Client: ${acc.client_name} · ` : ""}
                          {acc.issue_count} fuel issue(s) accumulated · Status: <span className="capitalize">{acc.status.replace(/_/g, " ")}</span>
                        </div>
                      </div>
                    </div>
                    <div className="text-right font-mono">
                      <div className="font-bold text-sm text-emerald-700 dark:text-emerald-400">
                        {formatMoney(acc.total_cost_tzs)}
                      </div>
                      <div className="text-xs text-muted-foreground">{formatNumber(acc.total_litres)} L accumulated</div>
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="text-[10px] uppercase text-muted-foreground border-b border-border/60">
                        <tr>
                          <th className="py-1.5 pr-3">Shared Transaction ID</th>
                          <th className="py-1.5 pr-3">Date</th>
                          <th className="py-1.5 pr-3">Station &amp; Receipt</th>
                          <th className="py-1.5 pr-3 text-right">Litres</th>
                          <th className="py-1.5 text-right">Actual Cost (TZS)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/40">
                        {acc.transactions.map((tx) => (
                          <tr key={tx.fuel_log_id}>
                            <td className="py-2 pr-3 font-mono font-semibold text-primary whitespace-nowrap">
                              {tx.transaction_id}
                              {tx.requisition_number && (
                                <span className="text-[10px] text-muted-foreground ml-1">({tx.requisition_number})</span>
                              )}
                            </td>
                            <td className="py-2 pr-3 text-muted-foreground whitespace-nowrap">
                              {formatDate(tx.recorded_at)}
                            </td>
                            <td className="py-2 pr-3">
                              <span className="font-medium text-foreground">{tx.station}</span>
                              {tx.receipt_number && (
                                <span className="text-[10px] font-mono text-muted-foreground ml-1.5">
                                  #{tx.receipt_number}
                                </span>
                              )}
                            </td>
                            <td className="py-2 pr-3 text-right font-mono">{formatNumber(tx.litres)} L</td>
                            <td className="py-2 text-right font-mono font-semibold">{formatMoney(tx.cost_tzs)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
            </div>
          )}
        </TabsContent>

        {/* ================================================================
            TAB 6: FULL AUDIT TRAIL
           ================================================================ */}
        <TabsContent value="audit" className="space-y-4">
          {allAuditEvents.length === 0 ? (
            <EmptyState
              icon={<History className="h-6 w-6 text-muted-foreground" />}
              title="No audit events logged yet"
              description="Every creation, submission, approval, PDF issuance, station confirmation, truck posting, trip allocation, and closure is permanently recorded here."
            />
          ) : (
            <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="py-2.5 px-4 font-semibold">Timestamp</th>
                      <th className="py-2.5 px-4 font-semibold">Order / Truck</th>
                      <th className="py-2.5 px-4 font-semibold">Workflow Event</th>
                      <th className="py-2.5 px-4 font-semibold">Actor</th>
                      <th className="py-2.5 px-4 font-semibold">Details / Control Reference</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {allAuditEvents.slice(0, 100).map((ev) => (
                      <tr key={ev.id} className="hover:bg-muted/20">
                        <td className="py-2.5 px-4 font-mono text-[11px] text-muted-foreground whitespace-nowrap">
                          {new Date(ev.timestamp).toLocaleString()}
                        </td>
                        <td className="py-2.5 px-4 whitespace-nowrap">
                          <span className="font-mono font-bold text-primary">{ev.requisition_number}</span>
                          <span className="text-muted-foreground ml-1.5 font-mono">{ev.truck_registration}</span>
                        </td>
                        <td className="py-2.5 px-4 font-semibold text-foreground">{ev.label}</td>
                        <td className="py-2.5 px-4 whitespace-nowrap">
                          <span className="font-medium text-foreground">{ev.actor_name}</span>
                          {ev.actor_role && (
                            <span className="text-[10px] text-muted-foreground ml-1 capitalize">({ev.actor_role})</span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-muted-foreground">{ev.note || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* ====================================================================
          MODAL 1: CREATE / EDIT FUEL REQUISITION FORM
         ==================================================================== */}
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="sm:max-w-2xl max-h-[92vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-lg">
              <Fuel className="h-5 w-5 text-primary" />
              {editingReq
                ? `Edit Fuel Requisition · ${editingReq.requisition_number}`
                : "Operations: Create Fuel Requisition"}
            </DialogTitle>
            <DialogDescription className="text-xs">
              Complete truck, driver, filling station, and fuel details. Total amount calculates automatically (`litres × pump price`).
            </DialogDescription>
          </DialogHeader>

          {editingReq?.status === "returned" && editingReq.rejection_reason && (
            <div className="rounded-lg border border-orange-500/30 bg-orange-500/10 p-3 text-xs text-orange-800 dark:text-orange-300">
              <strong>Returned by Management:</strong> {editingReq.rejection_reason}
            </div>
          )}

          <div className="space-y-4 py-1">
            {/* Truck & Odometer */}
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2 space-y-1">
                <Label className="text-xs font-semibold">Truck Registration *</Label>
                <SearchableVehicleSelect
                  vehicles={machines}
                  value={form.machine_id}
                  onChange={handleVehicleSelect}
                  placeholder="Select truck registration..."
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Odometer (km)</Label>
                <Input
                  type="number"
                  min={0}
                  step="any"
                  value={form.odometer_km}
                  onChange={(e) => setForm({ ...form, odometer_km: e.target.value })}
                  placeholder="Current km"
                  className="h-9 text-xs font-mono"
                />
              </div>
            </div>

            {/* Driver ID, Name & Phone */}
            <div className="rounded-xl border border-border bg-muted/20 p-3 space-y-2.5">
              <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Driver Particulars (Auto-filled from Roster)
              </Label>
              <SearchableDriverSelect
                drivers={drivers}
                value={form.driver_id}
                onChange={handleDriverSelect}
                placeholder="Select driver from fleet roster..."
              />
              <div className="grid gap-2.5 sm:grid-cols-3">
                <div className="space-y-1">
                  <Label className="text-[11px]">Driver ID / Code</Label>
                  <Input
                    value={form.driver_code}
                    onChange={(e) => setForm({ ...form, driver_code: e.target.value })}
                    placeholder="e.g. LW/2026/00008"
                    className="h-8 text-xs font-mono bg-background"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px]">Driver Name *</Label>
                  <Input
                    value={form.driver_name}
                    onChange={(e) => setForm({ ...form, driver_name: e.target.value })}
                    placeholder="Driver full name"
                    className="h-8 text-xs bg-background"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px]">Driver Phone</Label>
                  <Input
                    value={form.driver_phone}
                    onChange={(e) => setForm({ ...form, driver_phone: e.target.value })}
                    placeholder="+255 7..."
                    className="h-8 text-xs font-mono bg-background"
                  />
                </div>
              </div>
            </div>

            {/* Fuel Type & Filling Station */}
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Fuel Type *</Label>
                <Select value={form.fuel_type} onValueChange={(v) => setForm({ ...form, fuel_type: v })}>
                  <SelectTrigger className="h-9 text-xs font-semibold">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {FUEL_TYPES.map((ft) => (
                      <SelectItem key={ft} value={ft} className="text-xs">
                        {ft}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="sm:col-span-2 space-y-1">
                <Label className="text-xs font-semibold">Filling Station *</Label>
                <FuelStationSelect
                  value={form.filling_station}
                  onChange={(station) => setForm({ ...form, filling_station: station })}
                />
              </div>
            </div>

            {/* Litres, Pump Price, Currency & Live Total */}
            <div className="rounded-xl border border-primary/20 bg-primary/5 p-3.5 space-y-3">
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1">
                  <Label className="text-xs font-semibold">Requested Litres (L) *</Label>
                  <Input
                    type="number"
                    min={1}
                    step="any"
                    value={form.requested_litres}
                    onChange={(e) => setForm({ ...form, requested_litres: e.target.value })}
                    placeholder="e.g. 400"
                    className="h-9 text-xs font-mono font-bold bg-background"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs font-semibold">Pump Price / Litre *</Label>
                  <Input
                    type="number"
                    min={0}
                    step="any"
                    value={form.pump_price}
                    onChange={(e) => setForm({ ...form, pump_price: e.target.value })}
                    placeholder="e.g. 3150"
                    className="h-9 text-xs font-mono font-bold bg-background"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs font-semibold">Currency *</Label>
                  <Select value={form.currency} onValueChange={(v) => setForm({ ...form, currency: v })}>
                    <SelectTrigger className="h-9 text-xs font-mono font-bold bg-background">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {FUEL_CURRENCIES.map((cur) => (
                        <SelectItem key={cur} value={cur} className="text-xs font-mono">
                          {cur}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-primary/20 text-xs">
                <span className="font-semibold text-foreground">
                  Total Amount (`Litres × Pump Price`):
                </span>
                <div className="text-right font-mono">
                  <span className="text-base font-black text-primary">
                    {form.currency} {formatNumber(computedFormTotal)}
                  </span>
                  {form.currency !== "TZS" && computedFormTotal > 0 && (
                    <span className="text-[11px] text-muted-foreground ml-2">
                      (≈ {formatMoney(computedFormTotalTzs)})
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Optional Trip Reference & Remarks */}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Trip Reference (Optional — if available)</Label>
                <Select value={form.requested_trip_id} onValueChange={handleFormTripSelect}>
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue placeholder="Select active/planned trip..." />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none" className="text-xs">
                      — No Trip Reference Yet (Hold for Pending Trip Allocation) —
                    </SelectItem>
                    {formTruckTrips.map((t) => (
                      <SelectItem key={t.id} value={t.id} className="text-xs">
                        {formatTripDisplayRef(t)} ({t.status.replace(/_/g, " ")})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-[10.5px] text-muted-foreground">
                  If no trip is selected now, confirmed fuel posts to the truck and queues cleanly in Pending Trip Allocation.
                </p>
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Remarks / Operational Notes</Label>
                <Textarea
                  rows={2}
                  value={form.remarks}
                  onChange={(e) => setForm({ ...form, remarks: e.target.value })}
                  placeholder="e.g. Outbound dispatch to Lubumbashi, top-up at ASAS Depot..."
                  className="text-xs resize-none"
                />
              </div>
            </div>
          </div>

          <DialogFooter className="gap-2 pt-2 border-t border-border">
            <Button type="button" variant="outline" onClick={() => setFormOpen(false)} disabled={savingForm}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={savingForm}
              onClick={() => void handleSaveRequisition(false)}
            >
              Save Draft
            </Button>
            <Button
              type="button"
              disabled={savingForm}
              onClick={() => void handleSaveRequisition(true)}
              className="gap-1.5 font-semibold"
            >
              <Send className="h-3.5 w-3.5" />
              Submit for Management Approval
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ====================================================================
          MODAL 2: MANAGEMENT APPROVE / RETURN / REJECT
         ==================================================================== */}
      <Dialog open={!!reviewReq} onOpenChange={(v) => !v && setReviewReq(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-primary" />
              Management Review · {reviewReq?.requisition_number}
            </DialogTitle>
            <DialogDescription className="text-xs">
              Approve to unlock the Authorized Fuel Order PDF, or Return/Reject with a recorded reason.
            </DialogDescription>
          </DialogHeader>

          {reviewReq && (
            <div className="space-y-4 py-1">
              <div className="rounded-lg border border-border bg-muted/30 p-3 text-xs space-y-1">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Truck &amp; Driver:</span>
                  <strong className="font-mono">{reviewReq.truck_registration} · {reviewReq.driver_name}</strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Station &amp; Fuel:</span>
                  <strong>{reviewReq.filling_station} ({reviewReq.fuel_type})</strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Requested Quantity &amp; Total:</span>
                  <strong className="font-mono text-primary">
                    {formatNumber(reviewReq.requested_litres)} L · {reviewReq.currency} {formatNumber(reviewReq.requested_amount)}
                  </strong>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => setReviewMode("approve")}
                  className={cn(
                    "p-2.5 rounded-lg border text-xs font-semibold text-center cursor-pointer transition-all",
                    reviewMode === "approve"
                      ? "border-emerald-600 bg-emerald-500/10 text-emerald-700"
                      : "border-border hover:bg-muted/40"
                  )}
                >
                  <CheckCircle2 className="h-4 w-4 mx-auto mb-1" />
                  Approve
                </button>
                <button
                  type="button"
                  onClick={() => setReviewMode("returned")}
                  className={cn(
                    "p-2.5 rounded-lg border text-xs font-semibold text-center cursor-pointer transition-all",
                    reviewMode === "returned"
                      ? "border-orange-600 bg-orange-500/10 text-orange-700"
                      : "border-border hover:bg-muted/40"
                  )}
                >
                  <RotateCcw className="h-4 w-4 mx-auto mb-1" />
                  Return
                </button>
                <button
                  type="button"
                  onClick={() => setReviewMode("rejected")}
                  className={cn(
                    "p-2.5 rounded-lg border text-xs font-semibold text-center cursor-pointer transition-all",
                    reviewMode === "rejected"
                      ? "border-rose-600 bg-rose-500/10 text-rose-700"
                      : "border-border hover:bg-muted/40"
                  )}
                >
                  <XCircle className="h-4 w-4 mx-auto mb-1" />
                  Reject
                </button>
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold">
                  {reviewMode === "approve"
                    ? "Approval Note (Optional)"
                    : "Reason for Return / Rejection *"}
                </Label>
                <Textarea
                  rows={3}
                  value={reviewNote}
                  onChange={(e) => setReviewNote(e.target.value)}
                  placeholder={
                    reviewMode === "approve"
                      ? "Optional management authorization note..."
                      : "Record exact reason so Operations can correct and resubmit..."
                  }
                  className="text-xs"
                />
              </div>
            </div>
          )}

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setReviewReq(null)} disabled={reviewBusy}>
              Cancel
            </Button>
            <Button
              type="button"
              disabled={reviewBusy}
              onClick={() => void handleConfirmReview()}
              className={cn(
                "font-semibold",
                reviewMode === "approve"
                  ? "bg-emerald-600 hover:bg-emerald-700 text-white"
                  : reviewMode === "returned"
                  ? "bg-orange-600 hover:bg-orange-700 text-white"
                  : "bg-rose-600 hover:bg-rose-700 text-white"
              )}
            >
              {reviewBusy
                ? "Processing..."
                : reviewMode === "approve"
                ? "Confirm Approval & Generate PDF"
                : reviewMode === "returned"
                ? "Return for Correction"
                : "Reject Requisition"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ====================================================================
          MODAL 3: FUEL ISSUED & CONFIRMED (POST ONCE TO TRUCK ACCOUNT)
         ==================================================================== */}
      <Dialog open={!!issueReq} onOpenChange={(v) => !v && setIssueReq(null)}>
        <DialogContent className="sm:max-w-lg max-h-[92vh] overflow-y-auto">
          <form onSubmit={handleConfirmIssueSubmit} className="space-y-4">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Receipt className="h-5 w-5 text-primary" />
                Fuel Issued &amp; Confirmed · {issueReq?.requisition_number}
              </DialogTitle>
              <DialogDescription className="text-xs">
                Record actual litres dispensed, actual cost, and station receipt number. Posts <strong>once</strong> to the Truck Fuel Account and routes automatically to Trip Allocation.
              </DialogDescription>
            </DialogHeader>

            {issueReq && (
              <div className="space-y-3">
                <div className="rounded-lg border border-border bg-muted/30 p-3 text-xs flex flex-wrap justify-between gap-2">
                  <div>
                    <span className="font-mono font-bold text-foreground">{issueReq.truck_registration}</span>
                    <span className="text-muted-foreground ml-1.5">· {issueReq.filling_station}</span>
                  </div>
                  <div className="font-mono text-muted-foreground">
                    Authorized: <strong>{formatNumber(issueReq.requested_litres)} L</strong> ({issueReq.currency}{" "}
                    {formatNumber(issueReq.requested_amount)})
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label className="text-xs font-semibold">Actual Litres Dispensed *</Label>
                    <Input
                      type="number"
                      required
                      min={0.1}
                      step="any"
                      value={issueForm.actual_litres}
                      onChange={(e) => {
                        const l = Number(e.target.value) || 0;
                        const p = Number(issueForm.actual_pump_price) || 0;
                        const amt = calculateRequisitionTotal(l, p, issueReq.currency);
                        setIssueForm({ ...issueForm, actual_litres: e.target.value, actual_amount: String(amt) });
                      }}
                      className="h-9 text-xs font-mono font-bold"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs font-semibold">Actual Pump Price ({issueReq.currency})</Label>
                    <Input
                      type="number"
                      min={0}
                      step="any"
                      value={issueForm.actual_pump_price}
                      onChange={(e) => {
                        const p = Number(e.target.value) || 0;
                        const l = Number(issueForm.actual_litres) || 0;
                        const amt = calculateRequisitionTotal(l, p, issueReq.currency);
                        setIssueForm({ ...issueForm, actual_pump_price: e.target.value, actual_amount: String(amt) });
                      }}
                      className="h-9 text-xs font-mono"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs font-semibold">Actual Total Cost ({issueReq.currency}) *</Label>
                    <Input
                      type="number"
                      required
                      min={0}
                      step="any"
                      value={issueForm.actual_amount}
                      onChange={(e) => setIssueForm({ ...issueForm, actual_amount: e.target.value })}
                      className="h-9 text-xs font-mono font-bold"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs font-semibold">Station Receipt Number *</Label>
                    <Input
                      required
                      value={issueForm.receipt_number}
                      onChange={(e) => setIssueForm({ ...issueForm, receipt_number: e.target.value })}
                      placeholder="e.g. EFD-882941"
                      className="h-9 text-xs font-mono font-bold"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs font-semibold">Issue Date *</Label>
                    <Input
                      type="date"
                      required
                      value={issueForm.issued_at}
                      onChange={(e) => setIssueForm({ ...issueForm, issued_at: e.target.value })}
                      className="h-9 text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs font-semibold">Actual Odometer (km)</Label>
                    <Input
                      type="number"
                      min={0}
                      step="any"
                      value={issueForm.actual_odometer_km}
                      onChange={(e) => setIssueForm({ ...issueForm, actual_odometer_km: e.target.value })}
                      className="h-9 text-xs font-mono"
                    />
                  </div>
                </div>

                {/* Valid Trip Reference Decision Branch */}
                <div className="rounded-xl border border-primary/25 bg-primary/5 p-3 space-y-2">
                  <Label className="text-xs font-bold text-foreground flex items-center gap-1.5">
                    <Route className="h-3.5 w-3.5 text-primary" />
                    Valid Trip Reference Available?
                  </Label>
                  <Select
                    value={issueForm.trip_id}
                    onValueChange={(v) => setIssueForm({ ...issueForm, trip_id: v })}
                  >
                    <SelectTrigger className="h-9 text-xs bg-background">
                      <SelectValue placeholder="Select valid trip or hold..." />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none" className="text-xs">
                        NO — Hold in Pending Trip Allocation (Truck ID: {issueReq.truck_registration})
                      </SelectItem>
                      {issueModalTrips.map((t) => (
                        <SelectItem key={t.id} value={t.id} className="text-xs">
                          YES — {formatTripDisplayRef(t)} ({t.status.replace(/_/g, " ")})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  {issueForm.trip_id !== "none" ? (
                    <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer pt-1">
                      <input
                        type="checkbox"
                        checked={issueForm.close_immediately}
                        onChange={(e) => setIssueForm({ ...issueForm, close_immediately: e.target.checked })}
                        className="rounded border-input text-primary h-4 w-4"
                      />
                      <span>Update Trip Fuel Account &amp; <strong>Close Requisition</strong> immediately</span>
                    </label>
                  ) : (
                    <p className="text-[11px] text-sky-700 dark:text-sky-400">
                      Fuel will post once to Truck {issueReq.truck_registration} and wait in <strong>Pending Trip Allocation</strong> until assigned to the next confirmed trip.
                    </p>
                  )}
                </div>

                <div className="space-y-1">
                  <Label className="text-xs">Confirmation Remarks (Optional)</Label>
                  <Input
                    value={issueForm.note}
                    onChange={(e) => setIssueForm({ ...issueForm, note: e.target.value })}
                    placeholder="Any variance or station attendant note..."
                    className="h-8 text-xs"
                  />
                </div>
              </div>
            )}

            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" onClick={() => setIssueReq(null)} disabled={issueBusy}>
                Cancel
              </Button>
              <Button type="submit" disabled={issueBusy} className="font-semibold gap-1.5">
                <CheckCircle2 className="h-4 w-4" />
                {issueBusy ? "Posting Transaction..." : "Confirm Fuel & Post Once"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* ====================================================================
          MODAL 4: ALLOCATE PENDING FUEL TRANSACTION TO CONFIRMED TRIP
         ==================================================================== */}
      <Dialog open={!!allocateReq} onOpenChange={(v) => !v && setAllocateReq(null)}>
        <DialogContent className="sm:max-w-lg">
          <form onSubmit={handleConfirmAllocate} className="space-y-4">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Route className="h-5 w-5 text-sky-600" />
                Allocate to Confirmed Trip · {allocateReq?.transaction_id}
              </DialogTitle>
              <DialogDescription className="text-xs">
                Links the already-posted Truck Fuel transaction to a confirmed trip and accumulates the Trip Fuel Account with <strong>zero duplicate posting</strong>.
              </DialogDescription>
            </DialogHeader>

            {allocateReq && (
              <div className="space-y-3">
                <div className="rounded-lg border border-sky-500/30 bg-sky-500/5 p-3 text-xs space-y-1">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Shared Transaction ID:</span>
                    <strong className="font-mono text-primary">{allocateReq.transaction_id}</strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Truck &amp; Station:</span>
                    <strong>{allocateReq.truck_registration} · {allocateReq.filling_station}</strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Confirmed Fuel (Posted Once):</span>
                    <strong className="font-mono">
                      {formatNumber(allocateReq.actual_litres || 0)} L ·{" "}
                      {formatMoney(
                        Number(allocateReq.actual_amount_tzs) ||
                          convertToTzs(Number(allocateReq.actual_amount || 0), allocateReq.currency)
                      )}
                    </strong>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs font-semibold">Select Confirmed Trip *</Label>
                    <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground cursor-pointer">
                      <input
                        type="checkbox"
                        checked={allocateShowAllTrucks}
                        onChange={(e) => setAllocateShowAllTrucks(e.target.checked)}
                        className="rounded h-3.5 w-3.5"
                      />
                      Show all org trips
                    </label>
                  </div>
                  <Select value={allocateTripId} onValueChange={setAllocateTripId}>
                    <SelectTrigger className="h-9 text-xs">
                      <SelectValue placeholder="Choose confirmed trip..." />
                    </SelectTrigger>
                    <SelectContent>
                      {allocateModalTrips.map((t) => (
                        <SelectItem key={t.id} value={t.id} className="text-xs">
                          {formatTripDisplayRef(t)} ({t.status.replace(/_/g, " ")})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {allocateModalTrips.length === 0 && (
                    <p className="text-[11px] text-amber-700">
                      No active or planned trips found for {allocateReq.truck_registration} yet. Create a trip first or toggle &ldquo;Show all org trips&rdquo;.
                    </p>
                  )}
                </div>

                <div className="space-y-1">
                  <Label className="text-xs">Allocation Note (Optional)</Label>
                  <Input
                    value={allocateNote}
                    onChange={(e) => setAllocateNote(e.target.value)}
                    placeholder="e.g. Assigned to outbound dispatch trip"
                    className="h-8 text-xs"
                  />
                </div>

                <label className="flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allocateCloseImmediately}
                    onChange={(e) => setAllocateCloseImmediately(e.target.checked)}
                    className="rounded border-input text-primary h-4 w-4"
                  />
                  <span>Close requisition automatically after updating Trip Fuel Account</span>
                </label>
              </div>
            )}

            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" onClick={() => setAllocateReq(null)} disabled={allocateBusy}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={allocateBusy || !allocateTripId}
                className="bg-sky-600 hover:bg-sky-700 text-white font-semibold gap-1.5"
              >
                <CheckCircle2 className="h-4 w-4" />
                {allocateBusy ? "Allocating..." : "Allocate & Update Trip Account"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* ====================================================================
          MODAL 5: AUTHORIZED FUEL ORDER PDF (APPROVED ONLY)
         ==================================================================== */}
      <FuelOrderPdfDialog
        open={!!pdfReq}
        onOpenChange={(v) => !v && setPdfReq(null)}
        requisition={pdfReq}
        organisation={organisation}
        onMarkDistribution={async (target) => {
          if (!pdfReq) return;
          const updated = await markAuthorizedPdfDistribution(pdfReq, target, actor);
          setPdfReq(updated);
          await loadData(true);
        }}
      />

      {/* ====================================================================
          MODAL 6: REQUISITION DOSSIER & FULL AUDIT TRAIL
         ==================================================================== */}
      <Dialog open={!!detailReq} onOpenChange={(v) => !v && setDetailReq(null)}>
        <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
          {detailReq && (
            <>
              <DialogHeader>
                <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
                  <DialogTitle className="flex items-center gap-2 text-base">
                    <FileText className="h-4 w-4 text-primary" />
                    Requisition Dossier · {detailReq.requisition_number}
                  </DialogTitle>
                  {renderStatusBadge(detailReq.status)}
                </div>
                <DialogDescription className="text-xs">
                  Unique Transaction ID:{" "}
                  <span className="font-mono font-semibold text-foreground">
                    {detailReq.transaction_id || "Assigned upon station confirmation"}
                  </span>
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4 py-1">
                {/* Workflow Progress Stepper */}
                <div className="rounded-xl border border-border bg-muted/20 p-3">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-2">
                    Workflow Progression
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {WORKFLOW_STEPS.map((step, idx) => {
                      const currentIdx = STATUS_META[detailReq.status]?.stepIndex ?? 0;
                      const done = idx <= currentIdx && detailReq.status !== "rejected" && detailReq.status !== "returned";
                      return (
                        <span
                          key={step}
                          className={cn(
                            "text-[10px] px-2 py-0.5 rounded-full border font-medium",
                            done
                              ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30"
                              : "bg-background text-muted-foreground border-border"
                          )}
                        >
                          {idx + 1}. {step}
                        </span>
                      );
                    })}
                  </div>
                </div>

                {/* Particulars */}
                <div className="grid grid-cols-2 gap-3 text-xs rounded-xl border border-border bg-card p-3.5">
                  <div>
                    <span className="text-muted-foreground block">Truck Registration</span>
                    <strong className="font-mono">{detailReq.truck_registration}</strong>
                  </div>
                  <div>
                    <span className="text-muted-foreground block">Driver</span>
                    <strong>{detailReq.driver_name}</strong>
                    {detailReq.driver_code ? ` (${detailReq.driver_code})` : ""}
                  </div>
                  <div>
                    <span className="text-muted-foreground block">Station &amp; Fuel</span>
                    <strong>{detailReq.filling_station} · {detailReq.fuel_type}</strong>
                  </div>
                  <div>
                    <span className="text-muted-foreground block">Requested / Authorized</span>
                    <strong className="font-mono">
                      {formatNumber(detailReq.requested_litres)} L · {detailReq.currency} {formatNumber(detailReq.requested_amount)}
                    </strong>
                  </div>
                  {detailReq.actual_litres != null && (
                    <>
                      <div>
                        <span className="text-muted-foreground block">Actual Dispensed &amp; Cost</span>
                        <strong className="font-mono text-emerald-700 dark:text-emerald-400">
                          {formatNumber(detailReq.actual_litres)} L · {detailReq.currency} {formatNumber(detailReq.actual_amount || 0)}
                        </strong>
                      </div>
                      <div>
                        <span className="text-muted-foreground block">Station Receipt #</span>
                        <strong className="font-mono">{detailReq.receipt_number || "—"}</strong>
                      </div>
                    </>
                  )}
                </div>

                {/* Audit Trail Timeline */}
                <div className="space-y-2">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                    <History className="h-3.5 w-3.5 text-primary" />
                    Immutable Audit Trail ({detailReq.audit_trail.length})
                  </h4>
                  <div className="rounded-xl border border-border divide-y divide-border text-xs max-h-60 overflow-y-auto">
                    {detailReq.audit_trail.map((ev) => (
                      <div key={ev.id} className="p-2.5 flex items-start justify-between gap-3">
                        <div className="space-y-0.5">
                          <div className="font-semibold text-foreground">{ev.label}</div>
                          {ev.note && <div className="text-[11px] text-muted-foreground">{ev.note}</div>}
                          <div className="text-[10px] text-muted-foreground">
                            By <strong>{ev.actor_name}</strong>
                            {ev.actor_role ? ` (${ev.actor_role})` : ""}
                          </div>
                        </div>
                        <span className="font-mono text-[10px] text-muted-foreground whitespace-nowrap">
                          {new Date(ev.timestamp).toLocaleString()}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <DialogFooter className="gap-2">
                {canGenerateAuthorizedPdf(detailReq.status) && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      const target = detailReq;
                      setDetailReq(null);
                      setPdfReq(target);
                    }}
                    className="gap-1.5"
                  >
                    <Printer className="h-4 w-4" /> Authorized Fuel Order PDF
                  </Button>
                )}
                {canCloseRequisition(detailReq) && (
                  <Button
                    type="button"
                    onClick={() => void handleCloseReq(detailReq)}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5"
                  >
                    <CheckCheck className="h-4 w-4" /> Close Requisition
                  </Button>
                )}
                <Button type="button" variant="secondary" onClick={() => setDetailReq(null)}>
                  Done
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(v) => !v && setDeleteTarget(null)}
        title="Delete unposted fuel requisition?"
        description={`Are you sure you want to delete ${deleteTarget?.requisition_number}? Requisitions already posted to the Truck Fuel Account cannot be deleted.`}
        confirmLabel="Delete"
        confirmVariant="destructive"
        onConfirm={handleDeleteReq}
      />
    </div>
  );
}
