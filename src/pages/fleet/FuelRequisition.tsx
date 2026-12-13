import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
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
import { PageLoader, EmptyState } from "@/components/PageLoader";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { SearchableVehicleSelect } from "@/components/fleet/SearchableVehicleSelect";
import { SearchableDriverSelect } from "@/components/fleet/SearchableDriverSelect";
import { FuelStationSelect } from "@/components/fleet/FuelStationSelect";
import { FuelOrderPdfDialog } from "@/components/fleet/FuelOrderPdfDialog";
import { DataPaginationBar, usePagination } from "@/components/ui/data-pagination";
import { FuelCostReportDialog } from "@/components/fleet/FuelCostReportDialog";
import { getOrganisationFuelLedger } from "@/services/financeService";
import {
  SAFE_MACHINE_COLUMNS,
  SAFE_DRIVER_COLUMNS,
  parseMachine,
  parseDriver,
  type FleetVehicle,
  type FleetDriver,
} from "@/lib/fleet-metadata";
import { convertToTzs } from "@/services/crossBorderCorridors";
import {
  FUEL_TYPES,
  FUEL_CURRENCIES,
  FUEL_PAYMENT_MODES,
  getFuelPaymentModeMeta,
  listFuelRequisitions,
  createFuelRequisition,
  updateFuelRequisition,
  submitFuelRequisition,
  approveFuelRequisition,
  rejectOrReturnFuelRequisition,
  markAuthorizedPdfDistribution,
  confirmFuelIssued,
  allocateRequisitionToTrip,
  adjustConfirmedFuelRequisition,
  reallocateRequisitionTrip,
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
  canAdjustConfirmedRequisition,
  canReallocateRequisitionTrip,
  hasValidFillingStation,
  evaluateOdometerVariance,
  fetchLatestGpsOdometerForMachine,
  isTripEligibleForAllocation,
  formatTripDisplayRef,
  type FuelRequisitionRecord,
  type FuelRequisitionStatus,
  type FuelRequisitionActor,
  type FuelPaymentMode,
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
  FileDown,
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
  CheckCheck,
  Sparkles,
  Wallet,
  ArrowLeftRight,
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
  payment_mode: FuelPaymentMode;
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
  payment_mode: "station_credit",
  requested_trip_id: "none",
  requested_trip_ref: "",
  odometer_km: "",
  remarks: "",
};

type FuelPageMode = "requisitions" | "approvals" | "issue" | "pending-allocation";

export default function FuelRequisition() {
  const { organisation, profile, user } = useAuth();
  const { canApproveFuel: canApprove, role } = useUserRole();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();

  const activeOrgId = organisation?.id || profile?.organisation_id || "";
  const isEnterprise = isEnterpriseFleet(organisation);

  const rawTab = searchParams.get("tab") || "";
  const pageMode: FuelPageMode =
    rawTab === "approvals" && canApprove
      ? "approvals"
      : rawTab === "issue"
      ? "issue"
      : rawTab === "pending-allocation"
      ? "pending-allocation"
      : "requisitions";

  // Redirect legacy accounts/audit tab links and block non-approvers (e.g. Fleet Operations Manager) from Approvals tab
  useEffect(() => {
    if (rawTab === "accounts") {
      navigate("/fleet/fuel-accounts", { replace: true });
    } else if (rawTab === "audit") {
      navigate("/fleet/fuel-accounts?tab=audit", { replace: true });
    } else if (rawTab === "approvals" && !canApprove) {
      navigate("/fleet/fuel-requisition", { replace: true });
    }
  }, [rawTab, canApprove, navigate]);

  const actor: FuelRequisitionActor = useMemo(
    () => ({
      userId: user?.id ?? null,
      name: profile?.full_name || user?.email?.split("@")[0] || "Operations User",
      role: role || "member",
    }),
    [user?.id, user?.email, profile?.full_name, role]
  );

  // Core data state
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [requisitions, setRequisitions] = useState<FuelRequisitionRecord[]>([]);
  const [fuelLogs, setFuelLogs] = useState<any[]>([]);
  const [machines, setMachines] = useState<FleetVehicle[]>([]);
  const [drivers, setDrivers] = useState<FleetDriver[]>([]);
  const [trips, setTrips] = useState<any[]>([]);
  const [reportOpen, setReportOpen] = useState(false);

  // Filters (for the Fuel Requisitions overview page + search across each dedicated page)
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>(
    () => searchParams.get("stage") || "all"
  );

  useEffect(() => {
    const stageParam = searchParams.get("stage");
    setStatusFilter(stageParam || "all");
  }, [searchParams]);

  const handleStageSelect = (nextStage: string) => {
    const resolved = statusFilter === nextStage && nextStage !== "all" ? "all" : nextStage;
    setStatusFilter(resolved);
    const params = new URLSearchParams(searchParams);
    params.delete("tab");
    if (resolved === "all") params.delete("stage");
    else params.set("stage", resolved);
    setSearchParams(params, { replace: true });
  };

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
  const [issueGpsOdoKm, setIssueGpsOdoKm] = useState<number | null>(null);
  const [issueForm, setIssueForm] = useState({
    actual_litres: "",
    actual_pump_price: "",
    actual_amount: "",
    receipt_number: "",
    actual_odometer_km: "",
    payment_mode: "station_credit" as FuelPaymentMode,
    post_to_daily_budget: false,
    issued_at: new Date().toISOString().slice(0, 10),
    trip_id: "none",
    close_immediately: false,
    note: "",
  });
  const [issueBusy, setIssueBusy] = useState(false);

  // Audited Adjustment & Trip Reallocation modal states
  const [adjustReq, setAdjustReq] = useState<FuelRequisitionRecord | null>(null);
  const [adjustForm, setAdjustForm] = useState({
    actual_litres: "",
    actual_pump_price: "",
    actual_amount: "",
    receipt_number: "",
    actual_odometer_km: "",
    payment_mode: "station_credit" as FuelPaymentMode,
    reason: "",
  });
  const [adjustBusy, setAdjustBusy] = useState(false);

  const [reallocateReq, setReallocateReq] = useState<FuelRequisitionRecord | null>(null);
  const [reallocateTripId, setReallocateTripId] = useState("");
  const [reallocateReason, setReallocateReason] = useState("");
  const [reallocateShowAll, setReallocateShowAll] = useState(false);
  const [reallocateBusy, setReallocateBusy] = useState(false);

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
          getOrganisationFuelLedger(activeOrgId).catch(() => ({ logs: [], machines: [], stats: null })),
        ]);

      setRequisitions(reqs);
      setFuelLogs(ledger.logs || []);
      setMachines((machRows || []).map(parseMachine));
      setDrivers((drvRows || []).map(parseDriver));
      setTrips(tripRows || []);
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

  const matchesSearch = (r: FuelRequisitionRecord) => {
    if (!search.trim()) return true;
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
      r.created_by_name,
      r.reviewed_by_name,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return hay.includes(q);
  };

  const filteredRequisitions = useMemo(() => {
    return requisitions.filter((r) => {
      if (statusFilter === "confirmed") {
        if (!r.fuel_log_id) return false;
      } else if (statusFilter === "draft_returned") {
        if (r.status !== "draft" && r.status !== "returned") return false;
      } else if (statusFilter !== "all" && r.status !== statusFilter) {
        return false;
      }
      return matchesSearch(r);
    });
  }, [requisitions, statusFilter, search]);

  const reqPagination = usePagination(filteredRequisitions, 25);

  // Dedicated queues for each focused sidebar page (zero repeated chrome across views)
  const approvalPendingQueue = useMemo(
    () => requisitions.filter((r) => r.status === "pending_approval" && matchesSearch(r)),
    [requisitions, search]
  );

  const approvalRecentDecisions = useMemo(
    () =>
      requisitions
        .filter(
          (r) =>
            (r.status === "approved" ||
              r.status === "returned" ||
              r.status === "rejected" ||
              Boolean(r.reviewed_at)) &&
            matchesSearch(r)
        )
        .slice(0, 20),
    [requisitions, search]
  );

  const approvalSummary = useMemo(() => {
    const pendingAll = requisitions.filter((r) => r.status === "pending_approval");
    const pendingValueTzs = pendingAll.reduce(
      (sum, r) => sum + convertToTzs(Number(r.requested_amount || 0), r.currency),
      0
    );
    const approvedCount = requisitions.filter((r) =>
      ["approved", "pending_allocation", "allocated", "closed"].includes(r.status)
    ).length;
    const returnedOrRejected = requisitions.filter(
      (r) => r.status === "returned" || r.status === "rejected"
    ).length;
    return {
      pendingCount: pendingAll.length,
      pendingValueTzs: Math.round(pendingValueTzs),
      approvedCount,
      returnedOrRejected,
    };
  }, [requisitions]);

  const authorizedOrdersReady = useMemo(
    () => requisitions.filter((r) => r.status === "approved" && matchesSearch(r)),
    [requisitions, search]
  );

  const issuedOrdersHistory = useMemo(
    () =>
      requisitions
        .filter(
          (r) => Boolean(r.fuel_log_id) && canGenerateAuthorizedPdf(r.status) && matchesSearch(r)
        )
        .slice(0, 20),
    [requisitions, search]
  );

  const issueSummary = useMemo(() => {
    const ready = requisitions.filter((r) => r.status === "approved");
    return {
      readyCount: ready.length,
      driverSent: ready.filter((r) => Boolean(r.driver_pdf_sent_at)).length,
      stationSent: ready.filter((r) => Boolean(r.station_pdf_sent_at)).length,
      totalConfirmed: requisitions.filter((r) => Boolean(r.fuel_log_id)).length,
    };
  }, [requisitions]);

  const pendingAllocationQueue = useMemo(
    () => requisitions.filter((r) => r.status === "pending_allocation" && matchesSearch(r)),
    [requisitions, search]
  );

  const pendingAllocationSummary = useMemo(() => {
    const allPending = requisitions.filter((r) => r.status === "pending_allocation");
    const heldLitres = allPending.reduce(
      (sum, r) => sum + Number(r.actual_litres ?? r.requested_litres ?? 0),
      0
    );
    const heldTzs = allPending.reduce(
      (sum, r) =>
        sum +
        (Number(r.actual_amount_tzs) ||
          convertToTzs(Number(r.actual_amount ?? r.requested_amount ?? 0), r.currency)),
      0
    );
    return {
      count: allPending.length,
      heldLitres: Math.round(heldLitres * 100) / 100,
      heldTzs: Math.round(heldTzs),
    };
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

  const formHasValidStation = hasValidFillingStation(form.filling_station);

  // Handlers
  const openCreateForm = () => {
    setEditingReq(null);
    setForm(EMPTY_FORM);
    setFormOpen(true);
  };

  const openEditForm = (req: FuelRequisitionRecord) => {
    if (!canEditRequisition(req.status)) {
      toast.error("Approved fuel requisitions are locked and cannot be edited.");
      return;
    }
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
      payment_mode: (req.payment_mode || "station_credit") as FuelPaymentMode,
      requested_trip_id: req.requested_trip_id || "none",
      requested_trip_ref: req.requested_trip_ref || "",
      odometer_km: req.odometer_km != null ? String(req.odometer_km) : "",
      remarks: req.remarks || "",
    });
    setFormOpen(true);
  };

  // Support deep-link ?edit=<requisition_id> (only opens when requisition is still before approval)
  const editParamId = searchParams.get("edit");
  useEffect(() => {
    if (!editParamId || loading || requisitions.length === 0) return;
    const match = requisitions.find((r) => r.id === editParamId);
    if (match) {
      if (canEditRequisition(match.status)) {
        openEditForm(match);
      } else {
        toast.info(`Fuel Order ${match.requisition_number} is already approved and locked from editing.`);
      }
      const next = new URLSearchParams(searchParams);
      next.delete("edit");
      setSearchParams(next, { replace: true });
    }
  }, [editParamId, loading, requisitions]);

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
    if (submitImmediately && !hasValidFillingStation(form.filling_station)) {
      return toast.error(
        "Please select or add a Fuel Station before submitting for Management Approval."
      );
    }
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
        payment_mode: form.payment_mode,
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
        editingReq?.status === "pending_approval" && submitImmediately
          ? `Requisition ${saved.requisition_number} updated and remains Pending Management Approval.`
          : submitImmediately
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
    if (!hasValidFillingStation(req.filling_station)) {
      toast.error("Please select or add a Fuel Station before submitting for Management Approval.");
      openEditForm(req);
      return;
    }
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
    setIssueGpsOdoKm(null);
    const hasValidReqTrip =
      req.requested_trip_id && isTripEligibleForAllocation(tripById.get(req.requested_trip_id));
    const initialMode = (req.payment_mode || "station_credit") as FuelPaymentMode;
    setIssueForm({
      actual_litres: String(req.requested_litres),
      actual_pump_price: String(req.pump_price),
      actual_amount: String(req.requested_amount),
      receipt_number: "",
      actual_odometer_km: req.odometer_km != null ? String(req.odometer_km) : "",
      payment_mode: initialMode,
      post_to_daily_budget: getFuelPaymentModeMeta(initialMode).defaultPostToDailyBudget,
      issued_at: new Date().toISOString().slice(0, 10),
      trip_id: hasValidReqTrip ? req.requested_trip_id! : "none",
      close_immediately: false,
      note: "",
    });
    void fetchLatestGpsOdometerForMachine(req.machine_id).then((res) => {
      setIssueGpsOdoKm(res.odometer_km);
    });
  };

  const issueOdometerAudit = useMemo(() => {
    if (!issueReq) return null;
    const veh = machines.find((m) => m.id === issueReq.machine_id);
    const vehOdo = veh?.current_odometer_km ?? veh?.current_hours ?? null;
    const entered = issueForm.actual_odometer_km !== "" ? Number(issueForm.actual_odometer_km) : null;
    return evaluateOdometerVariance(entered, vehOdo, issueGpsOdoKm);
  }, [issueReq, issueForm.actual_odometer_km, issueGpsOdoKm, machines]);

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
          gps_odometer_km: issueGpsOdoKm,
          payment_mode: issueForm.payment_mode,
          post_to_daily_budget: issueForm.post_to_daily_budget,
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

  const openAdjustModal = (req: FuelRequisitionRecord) => {
    setAdjustReq(req);
    setAdjustForm({
      actual_litres: String(req.actual_litres ?? req.requested_litres),
      actual_pump_price: String(req.actual_pump_price ?? req.pump_price),
      actual_amount: String(req.actual_amount ?? req.requested_amount),
      receipt_number: req.receipt_number || "",
      actual_odometer_km: req.actual_odometer_km != null ? String(req.actual_odometer_km) : "",
      payment_mode: (req.payment_mode || "station_credit") as FuelPaymentMode,
      reason: "",
    });
  };

  const handleConfirmAdjustSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustReq) return;
    setAdjustBusy(true);
    try {
      const updated = await adjustConfirmedFuelRequisition(
        adjustReq,
        {
          actual_litres: Number(adjustForm.actual_litres),
          actual_pump_price: Number(adjustForm.actual_pump_price),
          actual_amount: Number(adjustForm.actual_amount),
          receipt_number: adjustForm.receipt_number.trim(),
          actual_odometer_km: adjustForm.actual_odometer_km !== "" ? Number(adjustForm.actual_odometer_km) : null,
          payment_mode: adjustForm.payment_mode,
          reason: adjustForm.reason,
        },
        actor
      );
      toast.success(`Audited adjustment saved for ${updated.transaction_id} across Fuel Logs, Trip Account & Finance.`);
      setAdjustReq(null);
      setDetailReq(updated);
      await loadData(true);
    } catch (err: any) {
      toast.error(err?.message || "Adjustment failed");
    } finally {
      setAdjustBusy(false);
    }
  };

  const openReallocateModal = (req: FuelRequisitionRecord) => {
    setReallocateReq(req);
    setReallocateShowAll(false);
    setReallocateReason("");
    const otherTrips = trips.filter(
      (t) => t.machine_id === req.machine_id && t.id !== req.allocated_trip_id && isTripEligibleForAllocation(t)
    );
    setReallocateTripId(otherTrips[0]?.id || "");
  };

  const reallocateModalTrips = useMemo(() => {
    if (!reallocateReq) return [];
    return trips.filter(
      (t) =>
        t.id !== reallocateReq.allocated_trip_id &&
        isTripEligibleForAllocation(t) &&
        (reallocateShowAll || t.machine_id === reallocateReq.machine_id)
    );
  }, [trips, reallocateReq, reallocateShowAll]);

  const handleConfirmReallocateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reallocateReq || !reallocateTripId) return;
    setReallocateBusy(true);
    try {
      const updated = await reallocateRequisitionTrip(
        reallocateReq,
        reallocateTripId,
        actor,
        reallocateReason
      );
      toast.success(`${updated.transaction_id} reallocated cleanly — both old & new Trip Fuel Accounts recalculated.`);
      setReallocateReq(null);
      setDetailReq(updated);
      await loadData(true);
    } catch (err: any) {
      toast.error(err?.message || "Trip reallocation failed");
    } finally {
      setReallocateBusy(false);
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
      {/* ====================================================================
          VIEW 1: FUEL REQUISITIONS OVERVIEW & MASTER PIPELINE (DEFAULT PAGE)
          Holds the 5 overview KPI stage cards in ONE place (not repeated elsewhere)
         ==================================================================== */}
      {pageMode === "requisitions" && (
        <>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
                  <Fuel className="h-6 w-6 text-primary" />
                  Fuel Requisitions
                </h1>
                <Badge variant="outline" className="text-[11px] border-primary/30 bg-primary/5 text-primary font-semibold">
                  Enterprise Fuel Department
                </Badge>
              </div>
              <p className="text-sm text-muted-foreground">
                Create, submit, and track every fuel requisition from draft to closure. Click any stage card below to filter the table.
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
              <Button
                variant="outline"
                size="sm"
                onClick={() => setReportOpen(true)}
                className="gap-1.5 border-primary/40 text-primary hover:bg-primary/5 font-semibold"
              >
                <FileDown className="h-3.5 w-3.5" />
                Fuel Report by Company (PDF)
              </Button>
              <Button variant="outline" size="sm" asChild className="gap-1.5">
                <Link to="/fuel">
                  <Fuel className="h-3.5 w-3.5 text-muted-foreground" />
                  Fuel &amp; Bowser Logs
                </Link>
              </Button>
              <Button size="sm" onClick={openCreateForm} className="gap-1.5 shadow-xs font-semibold">
                <Plus className="h-4 w-4" />
                New Fuel Requisition
              </Button>
            </div>
          </div>

          {/* 5 Overview Stage KPI Cards — ONLY on Fuel Requisitions (not repeated on Approvals/Orders/Allocation) */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <button
              type="button"
              onClick={() => handleStageSelect("pending_approval")}
              className={cn(
                "text-left rounded-xl border bg-card p-4 shadow-sm transition-all cursor-pointer",
                statusFilter === "pending_approval"
                  ? "border-amber-500 ring-2 ring-amber-500/20 bg-amber-500/[0.04]"
                  : "border-border hover:border-amber-500/50"
              )}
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
              onClick={() => handleStageSelect("approved")}
              className={cn(
                "text-left rounded-xl border bg-card p-4 shadow-sm transition-all cursor-pointer",
                statusFilter === "approved"
                  ? "border-emerald-500 ring-2 ring-emerald-500/20 bg-emerald-500/[0.04]"
                  : "border-border hover:border-emerald-500/50"
              )}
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
              onClick={() => handleStageSelect("pending_allocation")}
              className={cn(
                "text-left rounded-xl border bg-card p-4 shadow-sm transition-all cursor-pointer",
                statusFilter === "pending_allocation"
                  ? "border-sky-500 ring-2 ring-sky-500/20 bg-sky-500/[0.04]"
                  : "border-border hover:border-sky-500/50"
              )}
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
              onClick={() => handleStageSelect("confirmed")}
              className={cn(
                "text-left rounded-xl border bg-card p-4 shadow-sm transition-all cursor-pointer",
                statusFilter === "confirmed"
                  ? "border-primary ring-2 ring-primary/20 bg-primary/[0.04]"
                  : "border-border hover:border-primary/50"
              )}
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
              onClick={() => handleStageSelect("closed")}
              className={cn(
                "text-left rounded-xl border bg-card p-4 shadow-sm transition-all cursor-pointer",
                statusFilter === "closed"
                  ? "border-emerald-600 ring-2 ring-emerald-600/20 bg-emerald-600/[0.04]"
                  : "border-border hover:border-emerald-500/50"
              )}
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

          {/* Controls Governance Strip */}
          <div className="rounded-xl border border-primary/20 bg-primary/5 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-foreground">
              <span className="font-semibold text-primary flex items-center gap-1.5">
                <Lock className="h-3.5 w-3.5" /> Controls:
              </span>
              <span>Approved PDF Only</span>
              <span>·</span>
              <span>Unique Transaction ID (`FTX-...`)</span>
              <span>·</span>
              <span>Single Posting (Truck &amp; Trip share 1 fuel transaction)</span>
              <span>·</span>
              <span>Full Audit Trail</span>
            </div>
            <Link
              to="/fleet/fuel-accounts"
              className="text-primary font-semibold hover:underline inline-flex items-center gap-1 shrink-0"
            >
              Truck &amp; Trip Accounts <ArrowRight className="h-3 w-3" />
            </Link>
          </div>

          {/* Master Requisitions Filter Bar + Table */}
          <div className="space-y-3">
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

              <div className="flex flex-wrap items-center gap-2">
                {statusFilter !== "all" && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => handleStageSelect("all")}
                    className="h-8 text-xs text-primary"
                  >
                    Show All ({kpis.total})
                  </Button>
                )}
                <Select value={statusFilter} onValueChange={handleStageSelect}>
                  <SelectTrigger className="w-[220px] h-9 text-xs">
                    <SelectValue placeholder="Filter by workflow stage" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Workflow Stages ({kpis.total})</SelectItem>
                    <SelectItem value="draft_returned">Drafts &amp; Returned</SelectItem>
                    <SelectItem value="pending_approval">Pending Approval ({kpis.pendingApproval})</SelectItem>
                    <SelectItem value="approved">Approved — Ready to Issue ({kpis.approvedReady})</SelectItem>
                    <SelectItem value="pending_allocation">Pending Trip Allocation ({kpis.pendingAllocation})</SelectItem>
                    <SelectItem value="allocated">Allocated — Ready to Close ({kpis.allocatedOpen})</SelectItem>
                    <SelectItem value="confirmed">All Confirmed Fuel Transactions</SelectItem>
                    <SelectItem value="closed">Closed &amp; Audited ({kpis.closedCount})</SelectItem>
                    <SelectItem value="rejected">Rejected</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            {filteredRequisitions.length === 0 ? (
              <EmptyState
                icon={<Fuel className="h-6 w-6 text-muted-foreground" />}
                title="No fuel requisitions in this stage"
                description={
                  search || statusFilter !== "all"
                    ? "Click 'Show All' or clear your search to view all fuel requisitions across the workflow."
                    : "Create your first controlled fuel requisition to start the approval, order PDF, truck posting, and trip allocation workflow."
                }
                action={
                  statusFilter !== "all" || search ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setSearch("");
                        handleStageSelect("all");
                      }}
                    >
                      Show All Requisitions
                    </Button>
                  ) : (
                    <Button size="sm" onClick={openCreateForm}>
                      <Plus className="h-4 w-4 mr-1.5" />
                      Create Fuel Requisition
                    </Button>
                  )
                }
              />
            ) : (
              <div className="space-y-3">
              <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
                <div className="overflow-auto max-h-[68vh]">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 z-10 border-b border-border bg-muted text-[11px] uppercase tracking-wider text-muted-foreground shadow-2xs">
                      <tr>
                        <th className="py-3 px-4 font-semibold">Order / Tx ID</th>
                        <th className="py-3 px-4 font-semibold">Truck &amp; Driver</th>
                        <th className="py-3 px-4 font-semibold">Station &amp; Fuel</th>
                        <th className="py-3 px-4 font-semibold text-right">Litres &amp; Amount</th>
                        <th className="py-3 px-4 font-semibold">Trip Reference</th>
                        <th className="py-3 px-4 font-semibold text-center">Stage &amp; Controls</th>
                        <th className="py-3 px-4 font-semibold text-right">Next Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {reqPagination.pageItems.map((r) => {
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
                              {hasValidFillingStation(r.filling_station) ? (
                                <div className="font-semibold text-foreground">{r.filling_station}</div>
                              ) : (
                                <Badge
                                  variant="outline"
                                  className="text-[10px] border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 font-semibold"
                                >
                                  Station Required
                                </Badge>
                              )}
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
                              {r.status === "approved" && (
                                <div className="flex items-center justify-center gap-1 mt-1 text-[9.5px] text-muted-foreground">
                                  <span className={r.driver_pdf_sent_at ? "text-emerald-600 font-semibold" : ""}>
                                    {r.driver_pdf_sent_at ? "✓ Driver" : "Driver"}
                                  </span>
                                  <span>·</span>
                                  <span className={r.station_pdf_sent_at ? "text-emerald-600 font-semibold" : ""}>
                                    {r.station_pdf_sent_at ? "✓ Station" : "Station"}
                                  </span>
                                </div>
                              )}
                              {r.rejection_reason && (r.status === "returned" || r.status === "rejected") && (
                                <div
                                  className="text-[10px] text-rose-600 max-w-[170px] truncate mt-0.5 mx-auto"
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
                                    disabled={!hasValidFillingStation(r.filling_station)}
                                    title={
                                      hasValidFillingStation(r.filling_station)
                                        ? "Submit for Management Approval"
                                        : "Add or select a Fuel Station first (click Edit)"
                                    }
                                    onClick={() => void handleQuickSubmit(r)}
                                  >
                                    <Send className="h-3 w-3" /> Submit
                                  </Button>
                                )}
                                {canApproveOrReject(r.status) && canApprove && (
                                  <>
                                    <Button
                                      size="sm"
                                      className="h-7 px-2.5 text-[11px] gap-1 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                                      onClick={() => openReviewModal(r, "approve")}
                                    >
                                      <ShieldCheck className="h-3 w-3" /> Approve
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      className="h-7 px-2 text-[11px] gap-1 border-rose-500/40 text-rose-700 dark:text-rose-300 hover:bg-rose-500/10"
                                      onClick={() => openReviewModal(r, "rejected")}
                                    >
                                      <XCircle className="h-3 w-3" /> Reject
                                    </Button>
                                  </>
                                )}
                                {canGenerateAuthorizedPdf(r.status) && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-7 px-2.5 text-[11px] gap-1 border-primary/40 text-primary hover:bg-primary/10 font-semibold"
                                    onClick={() => setPdfReq(r)}
                                    title="Print or Download Authorized Fuel Order PDF"
                                  >
                                    <Printer className="h-3 w-3" /> Print PDF
                                  </Button>
                                )}
                                {canConfirmFuelIssued(r) && (
                                  <Button
                                    size="sm"
                                    className="h-7 px-2.5 text-[11px] gap-1 font-semibold"
                                    onClick={() => openIssueModal(r)}
                                  >
                                    <Receipt className="h-3 w-3" /> Confirm Issue
                                  </Button>
                                )}
                                {canAllocateToTrip(r) && (
                                  <Button
                                    size="sm"
                                    className="h-7 px-2.5 text-[11px] gap-1 bg-sky-600 hover:bg-sky-700 text-white font-semibold"
                                    onClick={() => openAllocateModal(r)}
                                  >
                                    <Route className="h-3 w-3" /> Allocate Trip
                                  </Button>
                                )}
                                {canCloseRequisition(r) && (
                                  <Button
                                    size="sm"
                                    className="h-7 px-2.5 text-[11px] gap-1 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                                    onClick={() => void handleCloseReq(r)}
                                  >
                                    <CheckCheck className="h-3 w-3" /> Close
                                  </Button>
                                )}
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-7 w-7 p-0"
                                  title="View Full Details & Audit Trail"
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
              <DataPaginationBar
                page={reqPagination.page}
                totalPages={reqPagination.totalPages}
                pageSize={reqPagination.pageSize}
                totalItems={reqPagination.totalItems}
                startIndex={reqPagination.startIndex}
                endIndex={reqPagination.endIndex}
                onPageChange={reqPagination.setPage}
                onPageSizeChange={reqPagination.setPageSize}
                itemLabel="fuel requisitions"
              />
              </div>
            )}
          </div>
        </>
      )}

      {/* ====================================================================
          VIEW 2: FUEL APPROVALS (DEDICATED MANAGEMENT AUTHORIZATION QUEUE)
          Distinct header & approval-focused UI — does NOT repeat the 5 overview KPI cards
         ==================================================================== */}
      {pageMode === "approvals" && (
        <>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
                  <ShieldCheck className="h-6 w-6 text-amber-600" />
                  Fuel Approvals
                </h1>
                <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 text-[11px] font-semibold">
                  Management Authorization
                </Badge>
              </div>
              <p className="text-sm text-muted-foreground">
                Review pending fuel requests. Approving unlocks the official Authorized Fuel Order PDF; returning or rejecting requires a mandatory audit reason.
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
              {canApprove && (
                <Button variant="outline" size="sm" asChild className="gap-1.5">
                  <Link to="/fleet/approvals?tab=fuel">
                    <ShieldCheck className="h-3.5 w-3.5 text-amber-600" />
                    Executive Approvals Hub
                  </Link>
                </Button>
              )}
            </div>
          </div>

          {/* Focused Approval Strip (Approval-specific only — no repeated overview cards) */}
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/[0.04] p-4 shadow-sm">
              <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                <span className="uppercase tracking-wider">Awaiting Authorization</span>
                <Clock className="h-4 w-4 text-amber-600" />
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-2xl font-bold text-foreground">{approvalSummary.pendingCount}</span>
                <span className="text-xs font-mono text-amber-700 dark:text-amber-400">
                  {formatMoney(approvalSummary.pendingValueTzs)}
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
              <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                <span className="uppercase tracking-wider">Authorized &amp; PDF Unlocked</span>
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              </div>
              <p className="mt-2 text-2xl font-bold text-foreground">{approvalSummary.approvedCount}</p>
            </div>

            <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
              <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                <span className="uppercase tracking-wider">Returned / Rejected</span>
                <RotateCcw className="h-4 w-4 text-rose-600" />
              </div>
              <p className="mt-2 text-2xl font-bold text-foreground">{approvalSummary.returnedOrRejected}</p>
            </div>
          </div>

          {!canApprove && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-xs flex items-center gap-2.5 text-amber-900 dark:text-amber-200">
              <Lock className="h-4 w-4 text-amber-600 shrink-0" />
              <span>
                You are viewing the Approval Queue in read-only tracking mode. Only <strong>General Managers, Fleet Managers, Owners, or Admins</strong> can authorize, return, or reject fuel requisitions.
              </span>
            </div>
          )}

          {/* Search Bar */}
          <div className="relative max-w-md">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search pending approvals by order #, truck, driver, station..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9 h-9 text-xs bg-card"
            />
          </div>

          {/* Pending Approval Action Cards */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-foreground uppercase tracking-wider flex items-center gap-2">
                <Clock className="h-4 w-4 text-amber-600" />
                Awaiting Management Sign-off ({approvalPendingQueue.length})
              </h2>
            </div>

            {approvalPendingQueue.length === 0 ? (
              <EmptyState
                icon={<CheckCircle2 className="h-6 w-6 text-emerald-600" />}
                title="All fuel requests are reviewed"
                description="There are no fuel requisitions currently awaiting Management authorization."
                action={
                  <Button size="sm" variant="outline" asChild>
                    <Link to="/fleet/fuel-requisition">
                      Go to Fuel Requisitions <ArrowRight className="h-3.5 w-3.5 ml-1.5" />
                    </Link>
                  </Button>
                }
              />
            ) : (
              <div className="space-y-3">
                {approvalPendingQueue.map((r) => {
                  const linkedTrip = r.requested_trip_id ? tripById.get(r.requested_trip_id) : null;
                  return (
                    <div
                      key={r.id}
                      className="rounded-xl border border-amber-500/30 bg-card p-4 shadow-sm hover:border-amber-500/60 transition-colors"
                    >
                      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                        <div className="space-y-2 min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-sm font-bold text-primary">
                              {r.requisition_number}
                            </span>
                            {renderStatusBadge(r.status)}
                            <span className="text-xs text-muted-foreground">
                              Submitted {formatDate(r.submitted_at || r.created_at)}
                              {r.created_by_name ? ` by ${r.created_by_name}` : ""}
                            </span>
                          </div>

                          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4 text-xs pt-0.5">
                            <div>
                              <span className="text-[10px] uppercase tracking-wider text-muted-foreground block">
                                Truck &amp; Odometer
                              </span>
                              <span className="font-mono font-bold text-foreground">
                                {r.truck_registration}
                              </span>
                              {r.odometer_km != null && (
                                <span className="text-muted-foreground ml-1.5">
                                  ({formatNumber(r.odometer_km)} km)
                                </span>
                              )}
                            </div>
                            <div>
                              <span className="text-[10px] uppercase tracking-wider text-muted-foreground block">
                                Driver
                              </span>
                              <span className="font-semibold text-foreground">{r.driver_name}</span>
                              {r.driver_code && (
                                <span className="text-muted-foreground ml-1">({r.driver_code})</span>
                              )}
                            </div>
                            <div>
                              <span className="text-[10px] uppercase tracking-wider text-muted-foreground block">
                                Filling Station &amp; Fuel
                              </span>
                              <span className="font-semibold text-foreground">{r.filling_station}</span>
                              <span className="text-muted-foreground"> · {r.fuel_type}</span>
                            </div>
                            <div>
                              <span className="text-[10px] uppercase tracking-wider text-muted-foreground block">
                                Requested Quantity &amp; Cost
                              </span>
                              <span className="font-mono font-bold text-foreground">
                                {formatNumber(r.requested_litres)} L
                              </span>
                              <span className="text-muted-foreground">
                                {" "}× {r.currency} {formatNumber(r.pump_price)} ={" "}
                              </span>
                              <span className="font-mono font-bold text-primary">
                                {r.currency} {formatNumber(r.requested_amount)}
                              </span>
                            </div>
                          </div>

                          {(linkedTrip || r.requested_trip_ref || r.remarks) && (
                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground pt-1 border-t border-border/60">
                              {linkedTrip ? (
                                <span>
                                  <strong className="text-foreground">Trip:</strong> {linkedTrip.origin} → {linkedTrip.destination}
                                </span>
                              ) : r.requested_trip_ref ? (
                                <span>
                                  <strong className="text-foreground">Trip Ref:</strong> {r.requested_trip_ref}
                                </span>
                              ) : (
                                <span>
                                  <strong className="text-foreground">Trip:</strong> None yet (will hold in Pending Allocation after issue)
                                </span>
                              )}
                              {r.remarks && (
                                <span>
                                  <strong className="text-foreground">Remarks:</strong> {r.remarks}
                                </span>
                              )}
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {canEditRequisition(r.status) && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="gap-1 text-xs"
                              onClick={() => openEditForm(r)}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                              Edit
                            </Button>
                          )}
                          {canApprove && (
                            <>
                              <Button
                                size="sm"
                                className="bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5 text-xs font-semibold"
                                onClick={() => openReviewModal(r, "approve")}
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Approve &amp; Unlock PDF
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                className="border-orange-500/40 text-orange-700 dark:text-orange-300 hover:bg-orange-500/10 gap-1 text-xs"
                                onClick={() => openReviewModal(r, "returned")}
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                                Return
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                className="border-rose-500/40 text-rose-700 dark:text-rose-300 hover:bg-rose-500/10 gap-1 text-xs"
                                onClick={() => openReviewModal(r, "rejected")}
                              >
                                <XCircle className="h-3.5 w-3.5" />
                                Reject
                              </Button>
                            </>
                          )}
                          <Button
                            size="sm"
                            variant="ghost"
                            className="gap-1 text-xs"
                            onClick={() => setDetailReq(r)}
                          >
                            <Eye className="h-3.5 w-3.5" /> Dossier
                          </Button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Recent Approval Decisions Log */}
          {approvalRecentDecisions.length > 0 && (
            <div className="space-y-2.5 pt-2">
              <h2 className="text-sm font-bold text-foreground uppercase tracking-wider flex items-center gap-2">
                <History className="h-4 w-4 text-muted-foreground" />
                Recent Approval Decisions
              </h2>
              <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th className="py-2.5 px-4 font-semibold">Order #</th>
                        <th className="py-2.5 px-4 font-semibold">Truck &amp; Station</th>
                        <th className="py-2.5 px-4 font-semibold text-right">Amount</th>
                        <th className="py-2.5 px-4 font-semibold">Decision</th>
                        <th className="py-2.5 px-4 font-semibold">Reviewed By / Reason</th>
                        <th className="py-2.5 px-4 font-semibold text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {approvalRecentDecisions.map((r) => (
                        <tr key={r.id} className="hover:bg-muted/20">
                          <td className="py-2.5 px-4 font-mono font-bold text-primary whitespace-nowrap">
                            {r.requisition_number}
                          </td>
                          <td className="py-2.5 px-4">
                            <span className="font-mono font-semibold text-foreground">{r.truck_registration}</span>
                            <span className="text-muted-foreground"> · {r.filling_station}</span>
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono whitespace-nowrap">
                            {formatNumber(r.actual_litres ?? r.requested_litres)} L · {r.currency}{" "}
                            {formatNumber(r.actual_amount ?? r.requested_amount)}
                          </td>
                          <td className="py-2.5 px-4 whitespace-nowrap">{renderStatusBadge(r.status)}</td>
                          <td className="py-2.5 px-4 text-[11px] text-muted-foreground max-w-[260px] truncate">
                            {r.reviewed_by_name ? (
                              <span className="text-foreground font-medium">
                                {r.reviewed_by_name}
                                {r.reviewed_at ? ` · ${formatDate(r.reviewed_at)}` : ""}
                              </span>
                            ) : r.rejection_reason ? (
                              <span className="text-rose-600">{r.rejection_reason}</span>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-right whitespace-nowrap">
                            <div className="flex items-center justify-end gap-1">
                              {canGenerateAuthorizedPdf(r.status) && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-7 px-2.5 text-[11px] gap-1 border-primary/40 text-primary hover:bg-primary/10 font-semibold"
                                  onClick={() => setPdfReq(r)}
                                >
                                  <Printer className="h-3 w-3" /> Print PDF
                                </Button>
                              )}
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-7 w-7 p-0"
                                onClick={() => setDetailReq(r)}
                              >
                                <Eye className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {/* ====================================================================
          VIEW 3: AUTHORIZED FUEL ORDERS (APPROVED-PDF-ONLY & ISSUE CONFIRMATION)
          Distinct header & issuance workflow — does NOT repeat the 5 overview KPI cards
         ==================================================================== */}
      {pageMode === "issue" && (
        <>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
                  <FileText className="h-6 w-6 text-emerald-600" />
                  Authorized Fuel Orders
                </h1>
                <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 text-[11px] font-semibold">
                  Approved-PDF-Only Control
                </Badge>
              </div>
              <p className="text-sm text-muted-foreground">
                Print and dispatch official Management-approved Fuel Order PDFs to drivers and filling stations, then confirm actual issued litres and receipt number.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setReportOpen(true)}
                className="gap-1.5 border-primary/40 text-primary hover:bg-primary/5 font-semibold"
              >
                <FileDown className="h-3.5 w-3.5" />
                Fuel Report by Company (PDF)
              </Button>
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
            </div>
          </div>

          {/* Issuance-Specific Summary Strip (no repeated overview KPIs) */}
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/[0.04] p-4 shadow-sm">
              <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                <span className="uppercase tracking-wider">Ready to Issue</span>
                <Printer className="h-4 w-4 text-emerald-600" />
              </div>
              <p className="mt-2 text-2xl font-bold text-foreground">{issueSummary.readyCount}</p>
              <p className="text-[11px] text-muted-foreground mt-0.5">Approved &amp; awaiting station receipt</p>
            </div>

            <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
              <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                <span className="uppercase tracking-wider">PDF Dispatch Progress</span>
                <Send className="h-4 w-4 text-primary" />
              </div>
              <p className="mt-2 text-lg font-bold text-foreground">
                {issueSummary.driverSent}/{issueSummary.readyCount} Driver · {issueSummary.stationSent}/{issueSummary.readyCount} Station
              </p>
              <p className="text-[11px] text-muted-foreground mt-0.5">Tracked on official Fuel Order PDF</p>
            </div>

            <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
              <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                <span className="uppercase tracking-wider">Issued &amp; Posted</span>
                <Receipt className="h-4 w-4 text-emerald-600" />
              </div>
              <p className="mt-2 text-2xl font-bold text-foreground">{issueSummary.totalConfirmed}</p>
              <p className="text-[11px] text-muted-foreground mt-0.5">Receipts confirmed &amp; posted once</p>
            </div>
          </div>

          {/* Search Bar */}
          <div className="relative max-w-md">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search authorized orders by order #, approval code, truck, station..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9 h-9 text-xs bg-card"
            />
          </div>

          {/* Ready for Issuance List */}
          <div className="space-y-3">
            <h2 className="text-sm font-bold text-foreground uppercase tracking-wider flex items-center gap-2">
              <Printer className="h-4 w-4 text-emerald-600" />
              Approved Orders Ready for PDF &amp; Issuance ({authorizedOrdersReady.length})
            </h2>

            {authorizedOrdersReady.length === 0 ? (
              <EmptyState
                icon={<FileText className="h-6 w-6 text-muted-foreground" />}
                title="No approved fuel orders awaiting issuance"
                description="Once Management approves a fuel requisition, it automatically appears here with its official Fuel Order PDF unlocked."
                action={
                  canApprove ? (
                    <Button size="sm" variant="outline" asChild>
                      <Link to="/fleet/fuel-requisition?tab=approvals">
                        Check Fuel Approvals <ArrowRight className="h-3.5 w-3.5 ml-1.5" />
                      </Link>
                    </Button>
                  ) : (
                    <Button size="sm" variant="outline" asChild>
                      <Link to="/fleet/fuel-requisition">
                        View Fuel Requisitions <ArrowRight className="h-3.5 w-3.5 ml-1.5" />
                      </Link>
                    </Button>
                  )
                }
              />
            ) : (
              <div className="space-y-3">
                {authorizedOrdersReady.map((r) => (
                  <div
                    key={r.id}
                    className="rounded-xl border border-emerald-500/30 bg-card p-4 shadow-sm hover:border-emerald-500/60 transition-colors"
                  >
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                      <div className="space-y-2 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-bold text-primary">
                            {r.requisition_number}
                          </span>
                          {r.approval_code && (
                            <Badge variant="outline" className="font-mono text-[10px] border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
                              Auth: {r.approval_code}
                            </Badge>
                          )}
                          <span className="text-xs text-muted-foreground">
                            Approved by <strong>{r.reviewed_by_name || "Management"}</strong>
                            {r.reviewed_at ? ` · ${formatDate(r.reviewed_at)}` : ""}
                          </span>
                        </div>

                        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4 text-xs">
                          <div>
                            <span className="text-[10px] uppercase tracking-wider text-muted-foreground block">
                              Truck
                            </span>
                            <span className="font-mono font-bold text-foreground">{r.truck_registration}</span>
                          </div>
                          <div>
                            <span className="text-[10px] uppercase tracking-wider text-muted-foreground block">
                              Driver
                            </span>
                            <span className="font-semibold text-foreground">{r.driver_name}</span>
                            {r.driver_phone && (
                              <span className="text-muted-foreground block text-[10px]">{r.driver_phone}</span>
                            )}
                          </div>
                          <div>
                            <span className="text-[10px] uppercase tracking-wider text-muted-foreground block">
                              Station &amp; Fuel
                            </span>
                            <span className="font-semibold text-foreground">{r.filling_station}</span>
                            <span className="text-muted-foreground"> · {r.fuel_type}</span>
                          </div>
                          <div>
                            <span className="text-[10px] uppercase tracking-wider text-muted-foreground block">
                              Authorized Limit
                            </span>
                            <span className="font-mono font-bold text-foreground">
                              {formatNumber(r.requested_litres)} L · {r.currency} {formatNumber(r.requested_amount)}
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <Badge
                            variant="outline"
                            className={cn(
                              "text-[10px]",
                              r.driver_pdf_sent_at
                                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                                : "border-border text-muted-foreground"
                            )}
                          >
                            {r.driver_pdf_sent_at ? "✓ PDF Sent to Driver" : "Driver PDF Pending"}
                          </Badge>
                          <Badge
                            variant="outline"
                            className={cn(
                              "text-[10px]",
                              r.station_pdf_sent_at
                                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                                : "border-border text-muted-foreground"
                            )}
                          >
                            {r.station_pdf_sent_at ? "✓ PDF Sent to Station" : "Station PDF Pending"}
                          </Badge>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <Button
                          size="sm"
                          variant="outline"
                          className="border-primary/40 text-primary hover:bg-primary/10 gap-1.5 text-xs font-semibold"
                          onClick={() => setPdfReq(r)}
                        >
                          <Printer className="h-3.5 w-3.5" />
                          Print Fuel Order PDF
                        </Button>
                        <Button
                          size="sm"
                          className="gap-1.5 text-xs font-semibold"
                          onClick={() => openIssueModal(r)}
                        >
                          <Receipt className="h-3.5 w-3.5" />
                          Confirm Fuel Issued
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-8 w-8 p-0"
                          title="View Audit Dossier"
                          onClick={() => setDetailReq(r)}
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Recently Issued & Confirmed Orders (for PDF reprint & receipt lookup) */}
          {issuedOrdersHistory.length > 0 && (
            <div className="space-y-2.5 pt-2">
              <h2 className="text-sm font-bold text-foreground uppercase tracking-wider flex items-center gap-2">
                <Receipt className="h-4 w-4 text-muted-foreground" />
                Issued &amp; Confirmed Fuel Orders (Reprint PDF / Receipt Reference)
              </h2>
              <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th className="py-2.5 px-4 font-semibold">Order / Tx ID</th>
                        <th className="py-2.5 px-4 font-semibold">Truck &amp; Station</th>
                        <th className="py-2.5 px-4 font-semibold">Receipt #</th>
                        <th className="py-2.5 px-4 font-semibold text-right">Actual Litres &amp; Cost</th>
                        <th className="py-2.5 px-4 font-semibold">Status</th>
                        <th className="py-2.5 px-4 font-semibold text-right">Reprint / View</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {issuedOrdersHistory.map((r) => (
                        <tr key={r.id} className="hover:bg-muted/20">
                          <td className="py-2.5 px-4 whitespace-nowrap">
                            <div className="font-mono font-bold text-primary">{r.requisition_number}</div>
                            <div className="font-mono text-[10px] text-emerald-700 dark:text-emerald-400">
                              {r.transaction_id}
                            </div>
                          </td>
                          <td className="py-2.5 px-4">
                            <span className="font-mono font-semibold text-foreground">{r.truck_registration}</span>
                            <span className="text-muted-foreground"> · {r.filling_station}</span>
                          </td>
                          <td className="py-2.5 px-4 font-mono text-foreground">
                            {r.receipt_number || "—"}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono whitespace-nowrap">
                            <strong>{formatNumber(r.actual_litres ?? r.requested_litres)} L</strong> · {r.currency}{" "}
                            {formatNumber(r.actual_amount ?? r.requested_amount)}
                          </td>
                          <td className="py-2.5 px-4 whitespace-nowrap">{renderStatusBadge(r.status)}</td>
                          <td className="py-2.5 px-4 text-right whitespace-nowrap">
                            <div className="flex items-center justify-end gap-1">
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 px-2.5 text-[11px] gap-1 border-primary/40 text-primary hover:bg-primary/10 font-semibold"
                                onClick={() => setPdfReq(r)}
                              >
                                <Printer className="h-3 w-3" /> Print PDF
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-7 w-7 p-0"
                                onClick={() => setDetailReq(r)}
                              >
                                <Eye className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {/* ====================================================================
          VIEW 4: PENDING TRIP ALLOCATION (SINGLE-POSTING HOLDING QUEUE)
          Distinct header & holding queue — does NOT repeat the 5 overview KPI cards
         ==================================================================== */}
      {pageMode === "pending-allocation" && (
        <>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
                  <Route className="h-6 w-6 text-sky-600" />
                  Pending Trip Allocation
                </h1>
                <Badge className="bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/30 text-[11px] font-semibold">
                  Single-Posting Holding Queue
                </Badge>
              </div>
              <p className="text-sm text-muted-foreground">
                Confirmed fuel transactions already posted once to their Truck Fuel Account while waiting to be linked to a confirmed trip.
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
                <Link to="/fleet/fuel-accounts">
                  <BarChart3 className="h-3.5 w-3.5 text-primary" />
                  Truck &amp; Trip Accounts
                </Link>
              </Button>
            </div>
          </div>

          {/* Zero Duplicate Posting Guarantee Banner + Held Totals */}
          <div className="rounded-xl border border-sky-500/30 bg-sky-500/5 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="rounded-lg bg-sky-500/15 p-2 text-sky-600 shrink-0 mt-0.5">
                <Lock className="h-4 w-4" />
              </div>
              <div className="text-xs space-y-0.5">
                <p className="font-bold text-foreground">
                  Zero Duplicate Fuel Posting Guarantee
                </p>
                <p className="text-muted-foreground">
                  Every transaction listed below is already recorded <strong>once</strong> under its Truck ID and unique Transaction ID (<span className="font-mono">FTX-...</span>). Clicking <strong>Allocate Trip</strong> links that exact same transaction to the Trip Fuel Account without double-counting cost or litres.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-4 shrink-0 border-t lg:border-t-0 lg:border-l border-sky-500/20 pt-3 lg:pt-0 lg:pl-4">
              <div>
                <span className="text-[10px] uppercase tracking-wider text-muted-foreground block">
                  Held Orders
                </span>
                <span className="text-lg font-bold text-foreground">{pendingAllocationSummary.count}</span>
              </div>
              <div>
                <span className="text-[10px] uppercase tracking-wider text-muted-foreground block">
                  Held Volume
                </span>
                <span className="text-lg font-bold font-mono text-foreground">
                  {formatNumber(pendingAllocationSummary.heldLitres)} L
                </span>
              </div>
              <div>
                <span className="text-[10px] uppercase tracking-wider text-muted-foreground block">
                  Held Value
                </span>
                <span className="text-lg font-bold font-mono text-sky-700 dark:text-sky-300">
                  {formatMoney(pendingAllocationSummary.heldTzs)}
                </span>
              </div>
            </div>
          </div>

          {/* Search Bar */}
          <div className="relative max-w-md">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search held transactions by tx ID, truck plate, driver, receipt #..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9 h-9 text-xs bg-card"
            />
          </div>

          {pendingAllocationQueue.length === 0 ? (
            <EmptyState
              icon={<CheckCircle2 className="h-6 w-6 text-emerald-600" />}
              title="No confirmed fuel awaiting trip allocation"
              description="All confirmed fuel transactions are already allocated to their Trip Fuel Accounts."
              action={
                <Button size="sm" variant="outline" asChild>
                  <Link to="/fleet/fuel-accounts">
                    Inspect Truck &amp; Trip Accounts <ArrowRight className="h-3.5 w-3.5 ml-1.5" />
                  </Link>
                </Button>
              }
            />
          ) : (
            <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="py-3 px-4 font-semibold">Unique Tx ID &amp; Order #</th>
                      <th className="py-3 px-4 font-semibold">Truck Account (Posted 1x)</th>
                      <th className="py-3 px-4 font-semibold">Driver &amp; Station</th>
                      <th className="py-3 px-4 font-semibold">Receipt # &amp; Issued Date</th>
                      <th className="py-3 px-4 font-semibold text-right">Confirmed Litres &amp; Cost</th>
                      <th className="py-3 px-4 font-semibold text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {pendingAllocationQueue.map((r) => (
                      <tr key={r.id} className="hover:bg-sky-500/[0.03] transition-colors">
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="font-mono font-bold text-sky-700 dark:text-sky-300">
                            {r.transaction_id || "—"}
                          </div>
                          <div className="font-mono text-[10px] text-muted-foreground">
                            {r.requisition_number}
                          </div>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="font-mono font-bold text-foreground flex items-center gap-1.5">
                            <Truck className="h-3.5 w-3.5 text-primary shrink-0" />
                            {r.truck_registration}
                          </div>
                          <span className="text-[10px] text-emerald-600 font-semibold">
                            ✓ Posted once to Truck Account
                          </span>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-foreground">{r.driver_name}</div>
                          <div className="text-[11px] text-muted-foreground">
                            {r.filling_station} · {r.fuel_type}
                          </div>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="font-mono text-foreground">{r.receipt_number || "—"}</div>
                          <div className="text-[10px] text-muted-foreground">
                            {formatDate(r.issued_at || r.created_at)}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="font-mono font-bold text-foreground">
                            {formatNumber(r.actual_litres ?? r.requested_litres)} L
                          </div>
                          <div className="font-mono text-[11px] text-muted-foreground">
                            {r.currency} {formatNumber(r.actual_amount ?? r.requested_amount)}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="flex items-center justify-end gap-1.5">
                            <Button
                              size="sm"
                              className="h-8 px-3 text-xs gap-1.5 bg-sky-600 hover:bg-sky-700 text-white font-semibold"
                              onClick={() => openAllocateModal(r)}
                            >
                              <Route className="h-3.5 w-3.5" />
                              Allocate to Trip
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-8 w-8 p-0"
                              title="View Audit Dossier"
                              onClick={() => setDetailReq(r)}
                            >
                              <Eye className="h-3.5 w-3.5" />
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
        </>
      )}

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

          {editingReq?.status === "pending_approval" && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300">
              <strong>Editing Pending Requisition:</strong> Any edits made before Management approval are recorded in the audit trail.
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
                <Label className="text-xs font-semibold">Fuel Company &amp; Filling Station *</Label>
                <FuelStationSelect
                  value={form.filling_station}
                  onChange={(station) => setForm({ ...form, filling_station: station })}
                  required
                  errorMessage="Pick a Fuel Company (e.g. ASAS, OLYMPIC) and its Filling Station (e.g. ASAS Kibaha, ASAS Iringa) to submit for Management Approval."
                />
              </div>
            </div>

            {/* Settlement / Payment Mode (drives Supplier AP vs Cash Flow & Daily Budget) */}
            <div className="space-y-1">
              <Label className="text-xs font-semibold flex items-center gap-1.5">
                <Wallet className="h-3.5 w-3.5 text-primary" />
                Settlement / Payment Channel *
              </Label>
              <Select
                value={form.payment_mode}
                onValueChange={(v) => setForm({ ...form, payment_mode: v as FuelPaymentMode })}
              >
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {FUEL_PAYMENT_MODES.map((pm) => (
                    <SelectItem key={pm.value} value={pm.value} className="text-xs">
                      {pm.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[10.5px] text-muted-foreground">
                Station Credit links to Finance Supplier AP (no double-counting in Cash Flow); Cash/Card/Mobile can auto-sync to Finance Daily Budget.
              </p>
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
              {editingReq?.status === "pending_approval" ? "Move to Draft" : "Save Draft"}
            </Button>
            <Button
              type="button"
              disabled={savingForm || !formHasValidStation}
              title={
                formHasValidStation
                  ? undefined
                  : "Select or add a Fuel Station before submitting for Management Approval"
              }
              onClick={() => void handleSaveRequisition(true)}
              className="gap-1.5 font-semibold"
            >
              <Send className="h-3.5 w-3.5" />
              {editingReq?.status === "pending_approval"
                ? "Save Changes"
                : "Submit for Management Approval"}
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
                    {issueGpsOdoKm != null && (
                      <p className="text-[10px] text-muted-foreground font-mono">
                        Live GPS Odometer: {formatNumber(issueGpsOdoKm)} km
                      </p>
                    )}
                  </div>
                </div>

                {/* Live Odometer Discrepancy & Approved vs Actual Variance Checks */}
                {issueOdometerAudit?.warning && (
                  <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-[11px] text-amber-800 dark:text-amber-300 flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" />
                    <span>{issueOdometerAudit.warning}</span>
                  </div>
                )}

                {(() => {
                  const lDiff = (Number(issueForm.actual_litres) || 0) - issueReq.requested_litres;
                  const aDiff = (Number(issueForm.actual_amount) || 0) - issueReq.requested_amount;
                  if (Math.abs(lDiff) < 0.01 && Math.abs(aDiff) < 1) return null;
                  return (
                    <div
                      className={cn(
                        "rounded-lg border p-2.5 text-[11px] flex flex-wrap items-center justify-between gap-2",
                        aDiff > 0
                          ? "border-rose-500/35 bg-rose-500/10 text-rose-800 dark:text-rose-300"
                          : "border-emerald-500/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300"
                      )}
                    >
                      <span className="font-semibold">Approved vs. Actual Variance:</span>
                      <span className="font-mono font-bold">
                        {lDiff > 0 ? "+" : ""}{formatNumber(Math.round(lDiff * 100) / 100)} L ·{" "}
                        {aDiff > 0 ? "+" : ""}{issueReq.currency} {formatNumber(Math.round(aDiff))}
                      </span>
                    </div>
                  );
                })()}

                {/* Settlement Channel & Finance Daily Budget Sync */}
                <div className="rounded-xl border border-border bg-muted/20 p-3 space-y-2">
                  <Label className="text-xs font-semibold flex items-center gap-1.5">
                    <Wallet className="h-3.5 w-3.5 text-primary" />
                    Finance Settlement Channel
                  </Label>
                  <Select
                    value={issueForm.payment_mode}
                    onValueChange={(v) => {
                      const pm = v as FuelPaymentMode;
                      setIssueForm({
                        ...issueForm,
                        payment_mode: pm,
                        post_to_daily_budget: getFuelPaymentModeMeta(pm).defaultPostToDailyBudget,
                      });
                    }}
                  >
                    <SelectTrigger className="h-9 text-xs bg-background">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {FUEL_PAYMENT_MODES.map((pm) => (
                        <SelectItem key={pm.value} value={pm.value} className="text-xs">
                          {pm.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer pt-0.5">
                    <input
                      type="checkbox"
                      checked={issueForm.post_to_daily_budget}
                      onChange={(e) => setIssueForm({ ...issueForm, post_to_daily_budget: e.target.checked })}
                      className="rounded border-input text-primary h-4 w-4"
                    />
                    <span>
                      Also record in <strong>Finance Daily Budget</strong> (<em>Fuel &amp; Lubricants</em> — recommended for Cash/Card/Mobile)
                    </span>
                  </label>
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
                    <span className="text-muted-foreground block">Settlement &amp; Finance Sync</span>
                    <div className="flex flex-wrap items-center gap-1 mt-0.5">
                      <Badge variant="outline" className="text-[10px]">
                        {getFuelPaymentModeMeta(detailReq.payment_mode).shortLabel}
                      </Badge>
                      {detailReq.supplier_bill_id && (
                        <Badge variant="outline" className="text-[10px] border-emerald-500/30 bg-emerald-500/10 text-emerald-700">
                          AP Bill Linked
                        </Badge>
                      )}
                      {detailReq.daily_budget_entry_id && (
                        <Badge variant="outline" className="text-[10px] border-indigo-500/30 bg-indigo-500/10 text-indigo-700">
                          Synced to Daily Budget
                        </Badge>
                      )}
                    </div>
                  </div>
                  <div>
                    <span className="text-muted-foreground block">Requested / Authorized</span>
                    <strong className="font-mono">
                      {formatNumber(detailReq.requested_litres)} L · {detailReq.currency} {formatNumber(detailReq.requested_amount)}
                    </strong>
                  </div>
                  {detailReq.gps_odometer_km != null && (
                    <div>
                      <span className="text-muted-foreground block">GPS Odometer Snapshot</span>
                      <strong className="font-mono">{formatNumber(detailReq.gps_odometer_km)} km</strong>
                    </div>
                  )}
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

              <DialogFooter className="gap-2 flex-wrap">
                {canEditRequisition(detailReq.status) ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      const target = detailReq;
                      setDetailReq(null);
                      openEditForm(target);
                    }}
                    className="gap-1.5"
                  >
                    <Pencil className="h-3.5 w-3.5" /> Edit Before Approval
                  </Button>
                ) : (
                  detailReq.status !== "rejected" && (
                    <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                      <ShieldCheck className="h-3.5 w-3.5" /> Approved · Locked (Cannot Edit)
                    </span>
                  )
                )}
                {canReallocateRequisitionTrip(detailReq) && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => openReallocateModal(detailReq)}
                    className="gap-1.5"
                  >
                    <ArrowLeftRight className="h-3.5 w-3.5" /> Reallocate Trip
                  </Button>
                )}
                {canGenerateAuthorizedPdf(detailReq.status) && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      const target = detailReq;
                      setDetailReq(null);
                      setPdfReq(target);
                    }}
                    className="gap-1.5 border-primary/40 text-primary hover:bg-primary/10 font-semibold"
                  >
                    <Printer className="h-4 w-4" /> Print Authorized PDF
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

      {/* ====================================================================
          MODAL 7: AUDITED POST-CONFIRMATION ADJUSTMENT (ACTUALS / RECEIPT)
         ==================================================================== */}
      <Dialog open={!!adjustReq} onOpenChange={(v) => !v && setAdjustReq(null)}>
        <DialogContent className="sm:max-w-lg">
          <form onSubmit={handleConfirmAdjustSubmit} className="space-y-4">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Pencil className="h-4 w-4 text-primary" />
                Audited Fuel Adjustment · {adjustReq?.transaction_id || adjustReq?.requisition_number}
              </DialogTitle>
              <DialogDescription className="text-xs">
                Updates the canonical Fuel Log, Trip Fuel Account, and linked Finance Daily Budget atomically while permanently recording the before/after values and reason in the audit trail.
              </DialogDescription>
            </DialogHeader>

            {adjustReq && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label className="text-xs font-semibold">Actual Litres *</Label>
                    <Input
                      type="number"
                      required
                      min={0.1}
                      step="any"
                      value={adjustForm.actual_litres}
                      onChange={(e) => {
                        const l = Number(e.target.value) || 0;
                        const p = Number(adjustForm.actual_pump_price) || 0;
                        const amt = calculateRequisitionTotal(l, p, adjustReq.currency);
                        setAdjustForm({ ...adjustForm, actual_litres: e.target.value, actual_amount: String(amt) });
                      }}
                      className="h-9 text-xs font-mono font-bold"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs font-semibold">Pump Price ({adjustReq.currency})</Label>
                    <Input
                      type="number"
                      min={0}
                      step="any"
                      value={adjustForm.actual_pump_price}
                      onChange={(e) => {
                        const p = Number(e.target.value) || 0;
                        const l = Number(adjustForm.actual_litres) || 0;
                        const amt = calculateRequisitionTotal(l, p, adjustReq.currency);
                        setAdjustForm({ ...adjustForm, actual_pump_price: e.target.value, actual_amount: String(amt) });
                      }}
                      className="h-9 text-xs font-mono"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs font-semibold">Actual Cost ({adjustReq.currency}) *</Label>
                    <Input
                      type="number"
                      required
                      min={0}
                      step="any"
                      value={adjustForm.actual_amount}
                      onChange={(e) => setAdjustForm({ ...adjustForm, actual_amount: e.target.value })}
                      className="h-9 text-xs font-mono font-bold"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs font-semibold">Station Receipt # *</Label>
                    <Input
                      required
                      value={adjustForm.receipt_number}
                      onChange={(e) => setAdjustForm({ ...adjustForm, receipt_number: e.target.value })}
                      className="h-9 text-xs font-mono"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs font-semibold">Odometer (km)</Label>
                    <Input
                      type="number"
                      min={0}
                      step="any"
                      value={adjustForm.actual_odometer_km}
                      onChange={(e) => setAdjustForm({ ...adjustForm, actual_odometer_km: e.target.value })}
                      className="h-9 text-xs font-mono"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs font-semibold">Settlement Mode</Label>
                    <Select
                      value={adjustForm.payment_mode}
                      onValueChange={(v) => setAdjustForm({ ...adjustForm, payment_mode: v as FuelPaymentMode })}
                    >
                      <SelectTrigger className="h-9 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {FUEL_PAYMENT_MODES.map((pm) => (
                          <SelectItem key={pm.value} value={pm.value} className="text-xs">
                            {pm.shortLabel}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs font-semibold">Mandatory Audit Reason *</Label>
                  <Textarea
                    required
                    rows={2}
                    value={adjustForm.reason}
                    onChange={(e) => setAdjustForm({ ...adjustForm, reason: e.target.value })}
                    placeholder="e.g. Corrected EFD receipt number & actual pump litres after station statement verification"
                    className="text-xs"
                  />
                </div>
              </div>
            )}

            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" onClick={() => setAdjustReq(null)} disabled={adjustBusy}>
                Cancel
              </Button>
              <Button type="submit" disabled={adjustBusy} className="font-semibold">
                {adjustBusy ? "Saving Adjustment..." : "Save Audited Adjustment"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* ====================================================================
          MODAL 8: AUDITED TRIP REALLOCATION
         ==================================================================== */}
      <Dialog open={!!reallocateReq} onOpenChange={(v) => !v && setReallocateReq(null)}>
        <DialogContent className="sm:max-w-lg">
          <form onSubmit={handleConfirmReallocateSubmit} className="space-y-4">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <ArrowLeftRight className="h-4 w-4 text-primary" />
                Reallocate Fuel to Different Trip · {reallocateReq?.transaction_id}
              </DialogTitle>
              <DialogDescription className="text-xs">
                Moves this confirmed fuel transaction cleanly to a different trip and automatically recalculates both the previous and target Trip Fuel Accounts.
              </DialogDescription>
            </DialogHeader>

            {reallocateReq && (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs font-semibold">Target Confirmed Trip *</Label>
                    <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground cursor-pointer">
                      <input
                        type="checkbox"
                        checked={reallocateShowAll}
                        onChange={(e) => setReallocateShowAll(e.target.checked)}
                        className="rounded h-3.5 w-3.5"
                      />
                      Show all org trips
                    </label>
                  </div>
                  <Select value={reallocateTripId} onValueChange={setReallocateTripId}>
                    <SelectTrigger className="h-9 text-xs">
                      <SelectValue placeholder="Choose target trip..." />
                    </SelectTrigger>
                    <SelectContent>
                      {reallocateModalTrips.map((t) => (
                        <SelectItem key={t.id} value={t.id} className="text-xs">
                          {formatTripDisplayRef(t)} ({t.status.replace(/_/g, " ")})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs font-semibold">Mandatory Reallocation Reason *</Label>
                  <Textarea
                    required
                    rows={2}
                    value={reallocateReason}
                    onChange={(e) => setReallocateReason(e.target.value)}
                    placeholder="e.g. Fuel was loaded for outbound trip DO-2026-041 instead of previous completed trip"
                    className="text-xs"
                  />
                </div>
              </div>
            )}

            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" onClick={() => setReallocateReq(null)} disabled={reallocateBusy}>
                Cancel
              </Button>
              <Button type="submit" disabled={reallocateBusy || !reallocateTripId} className="font-semibold">
                {reallocateBusy ? "Reallocating..." : "Confirm Trip Reallocation"}
              </Button>
            </DialogFooter>
          </form>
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

      {/* Fuel Report by Filling Company / Station (PDF & CSV) */}
      <FuelCostReportDialog
        open={reportOpen}
        onOpenChange={setReportOpen}
        logs={fuelLogs}
        machines={machines}
        organisationName={organisation?.name || "LOGISTIXWARE LOGISTICS"}
        extraStations={requisitions.map((r) => r.filling_station).filter(Boolean)}
      />
    </div>
  );
}
