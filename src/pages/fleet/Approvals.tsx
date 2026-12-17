import { useEffect, useMemo, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useUserRole } from "@/hooks/useUserRole";
import { isRouteAllowedForScope } from "@/core/permissions/usePermissions";
import { useIndustry } from "@/hooks/useIndustry";
import { isLogistixwareAccount } from "@/services/customerService";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PageLoader, EmptyState } from "@/components/PageLoader";
import { toast } from "sonner";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";
import {
  CheckCircle2,
  AlertTriangle,
  Clock,
  ShieldCheck,
  DollarSign,
  Fuel,
  Truck,
  Wrench,
  CircleDot,
  Radio,
  Plus,
  Search,
  Phone,
  MapPin,
  Eye,
  FileText,
  Check,
  X,
  AlertCircle,
  RefreshCw,
  Send,
  ArrowRight,
  CreditCard,
  Building2,
  Package,
  FileCheck,
  Users,
  Calendar,
  Printer,
  RotateCcw,
  Coins,
  Ban,
  Banknote,
  QrCode,
} from "lucide-react";
import { DataPaginationBar, usePagination } from "@/components/ui/data-pagination";
import {
  BudgetApprovalReviewDialog,
  type BudgetReviewInitialAction,
} from "@/components/finance/BudgetApprovalReviewDialog";
import {
  groupDailyBudgetsForApproval,
  normalizeBudgetApprovalStatus,
  type DailyBudgetApprovalBatch,
} from "@/lib/dailyBudgetUtils";
import {
  listOrgBudgetEntriesForApproval,
  approveBudgetEntriesToPay,
  canManageBudgetApprovals,
  type ManagedBudgetEntry,
} from "@/services/dailyBudgetApprovalService";
import {
  getFleetApprovalRequests,
  createFleetApprovalRequest,
  reviewFleetApprovalStep,
  disburseFleetApproval,
  buildApprovalChain,
  STAGE_CONFIG,
  type FleetApprovalRequest,
  type FleetApprovalType,
  type FleetApprovalPriority,
  type ApprovalStageId,
} from "@/services/fleetApprovalService";
import {
  listFuelRequisitions,
  approveFuelRequisition,
  rejectOrReturnFuelRequisition,
  markAuthorizedPdfDistribution,
  canGenerateAuthorizedPdf,
  type FuelRequisitionRecord,
  type FuelRequisitionActor,
} from "@/services/fuelRequisitionService";
import { FuelOrderPdfDialog } from "@/components/fleet/FuelOrderPdfDialog";
import { convertToTzs } from "@/services/crossBorderCorridors";
import {
  getLeaveApplications,
  saveLeaveApplication,
  getStaffLoans,
  saveStaffLoan,
  getProbationEvaluations,
  saveProbationEvaluation,
  type LeaveApplication,
  type StaffLoanRecord,
  type ProbationEvaluation,
} from "@/services/hrService";
import { isEnterpriseFleet } from "@/lib/fleetTiers";
import {
  listDriverMoneyRequests,
  reviewDriverMoneyRequest,
  disburseDriverMoneyRequest,
  getDriverMoneyCategoryLabel,
  type DriverMoneyRequest,
  type DriverMoneyPaymentMethod,
} from "@/services/driverMoneyRequestService";

type HrApprovalItem =
  | {
      id: string;
      kind: "leave";
      reference: string;
      title: string;
      subtitle: string;
      department: string;
      requesterName: string;
      status: "pending" | "approved" | "rejected";
      amountLabel: string;
      amountTzs: number;
      createdAt: string;
      printPath: string;
      raw: LeaveApplication;
    }
  | {
      id: string;
      kind: "loan";
      reference: string;
      title: string;
      subtitle: string;
      department: string;
      requesterName: string;
      status: "pending" | "approved" | "rejected";
      amountLabel: string;
      amountTzs: number;
      createdAt: string;
      printPath: string;
      raw: StaffLoanRecord;
    }
  | {
      id: string;
      kind: "probation";
      reference: string;
      title: string;
      subtitle: string;
      department: string;
      requesterName: string;
      status: "pending" | "approved" | "rejected";
      amountLabel: string;
      amountTzs: number;
      createdAt: string;
      printPath: string;
      raw: ProbationEvaluation;
    };

const TYPE_CONFIG: Record<
  FleetApprovalType,
  { label: string; icon: any; color: string; bg: string }
> = {
  emergency_breakdown: {
    label: "Emergency Road Breakdown",
    icon: Radio,
    color: "text-rose-600 dark:text-rose-400",
    bg: "bg-rose-500/10 border-rose-500/30",
  },
  spare_parts: {
    label: "Spare Parts Requisition",
    icon: Wrench,
    color: "text-blue-600 dark:text-blue-400",
    bg: "bg-blue-500/10 border-blue-500/30",
  },
  trip_float: {
    label: "Trip Safari Float",
    icon: Fuel,
    color: "text-amber-600 dark:text-amber-400",
    bg: "bg-amber-500/10 border-amber-500/30",
  },
  tyre_replacement: {
    label: "Tyre Replacement",
    icon: CircleDot,
    color: "text-purple-600 dark:text-purple-400",
    bg: "bg-purple-500/10 border-purple-500/30",
  },
  outsourced_service: {
    label: "Outsourced Garage Service",
    icon: Building2,
    color: "text-indigo-600 dark:text-indigo-400",
    bg: "bg-indigo-500/10 border-indigo-500/30",
  },
  material_request: {
    label: "Material Requisition",
    icon: Package,
    color: "text-cyan-600 dark:text-cyan-400",
    bg: "bg-cyan-500/10 border-cyan-500/30",
  },
  purchase_requisition: {
    label: "Purchase Requisition (3-Quote Tender)",
    icon: FileCheck,
    color: "text-purple-600 dark:text-purple-400",
    bg: "bg-purple-500/10 border-purple-500/30",
  },
  general_payment: {
    label: "General Payment",
    icon: DollarSign,
    color: "text-emerald-600 dark:text-emerald-400",
    bg: "bg-emerald-500/10 border-emerald-500/30",
  },
};

const PRIORITY_BADGES: Record<FleetApprovalPriority, { label: string; badge: string }> = {
  emergency: {
    label: "EMERGENCY HIGHWAY",
    badge: "bg-rose-500 text-white font-bold animate-pulse",
  },
  urgent: {
    label: "Urgent",
    badge: "bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/30",
  },
  standard: {
    label: "Standard",
    badge: "bg-muted text-muted-foreground border border-border",
  },
  low: {
    label: "Low",
    badge: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400",
  },
};

export default function FleetApprovals() {
  const { organisation: authOrg, profile, user } = useAuth();
  const { isManager, isOwner, isAdmin, canApproveFuel, role, departmentScope } = useUserRole();
  const { organisation: industryOrg } = useIndustry();
  const organisation = authOrg || industryOrg;
  const isEnterprise = isEnterpriseFleet(organisation);
  const isMultiDepartment = isEnterprise;
  const canReview = isManager || isOwner || isAdmin || role === "engineer" || role === "accountant";
  const canDisburse = isManager || isOwner || isAdmin || role === "accountant";
  const canApproveHr = isManager || isOwner || isAdmin || departmentScope === "hr";
  const canApproveBudget = canManageBudgetApprovals({
    isOwner,
    isManager,
    isAdmin,
    role,
    departmentScope,
    position: (profile as any)?.position,
  });

  const [searchParams] = useSearchParams();
  const [loading, setLoading] = useState(true);
  const [requests, setRequests] = useState<FleetApprovalRequest[]>([]);
  const [hrRequests, setHrRequests] = useState<HrApprovalItem[]>([]);
  const [fuelRequisitions, setFuelRequisitions] = useState<FuelRequisitionRecord[]>([]);
  const [budgetEntries, setBudgetEntries] = useState<ManagedBudgetEntry[]>([]);
  const [driverMoneyRequests, setDriverMoneyRequests] = useState<DriverMoneyRequest[]>([]);
  const [driverMoneyRejectTarget, setDriverMoneyRejectTarget] = useState<DriverMoneyRequest | null>(null);
  const [driverMoneyRejectReason, setDriverMoneyRejectReason] = useState("");
  const [driverMoneyDisburseTarget, setDriverMoneyDisburseTarget] = useState<DriverMoneyRequest | null>(null);
  const [driverMoneyDisburseMethod, setDriverMoneyDisburseMethod] = useState<DriverMoneyPaymentMethod>("mobile_money");
  const [driverMoneyDisburseRef, setDriverMoneyDisburseRef] = useState("");
  const [driverMoneyDisburseNote, setDriverMoneyDisburseNote] = useState("");
  const [driverMoneyBusyId, setDriverMoneyBusyId] = useState<string | null>(null);
  const [selectedBudgetDate, setSelectedBudgetDate] = useState<string | null>(null);
  const [budgetReviewPreset, setBudgetReviewPreset] = useState<BudgetReviewInitialAction>("none");
  const [vehicles, setVehicles] = useState<any[]>([]);
  const [activeTab, setActiveTab] = useState<string>(() => searchParams.get("tab") || "all");
  const [searchQuery, setSearchQuery] = useState("");

  // Fuel Requisition Management Review, Dossier & PDF modals
  const [selectedFuelDossier, setSelectedFuelDossier] = useState<FuelRequisitionRecord | null>(null);
  const [fuelReviewTarget, setFuelReviewTarget] = useState<FuelRequisitionRecord | null>(null);
  const [fuelReviewMode, setFuelReviewMode] = useState<"returned" | "rejected">("returned");
  const [fuelReviewReason, setFuelReviewReason] = useState("");
  const [fuelReviewBusy, setFuelReviewBusy] = useState(false);
  const [fuelPdfTarget, setFuelPdfTarget] = useState<FuelRequisitionRecord | null>(null);

  const fuelActor: FuelRequisitionActor = useMemo(
    () => ({
      userId: user?.id ?? profile?.id ?? null,
      name: profile?.full_name || user?.email?.split("@")[0] || "Management",
      role: role || "manager",
    }),
    [user?.id, user?.email, profile?.id, profile?.full_name, role]
  );

  // Modals
  const [selectedRequest, setSelectedRequest] = useState<FleetApprovalRequest | null>(null);
  const [selectedHrRequest, setSelectedHrRequest] = useState<HrApprovalItem | null>(null);
  const [hrReviewNote, setHrReviewNote] = useState("");
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [disburseModalOpen, setDisburseModalOpen] = useState(false);

  // Review action state
  const [reviewNote, setReviewNote] = useState("");
  const [reviewing, setReviewing] = useState(false);

  // Disbursement state
  const [disburseMethod, setDisburseMethod] = useState<"cash" | "mobile" | "bank">("cash");
  const [disburseRef, setDisburseRef] = useState("");
  const [disburseNote, setDisburseNote] = useState("");
  const [disbursing, setDisbursing] = useState(false);

  const [reqType, setReqType] = useState<FleetApprovalType>("spare_parts");
  const [reqPriority, setReqPriority] = useState<FleetApprovalPriority>("standard");
  const [reqTitle, setReqTitle] = useState("");
  const [reqDescription, setReqDescription] = useState("");
  const [reqVehiclePlate, setReqVehiclePlate] = useState("");
  const [reqWorkOrderId, setReqWorkOrderId] = useState("");
  const [reqAmount, setReqAmount] = useState<number | "">("");
  const [reqCurrency, setReqCurrency] = useState<"TZS" | "USD">("TZS");
  const [reqGps, setReqGps] = useState("");
  const [reqVendorName, setReqVendorName] = useState("");
  const [reqVendorPhone, setReqVendorPhone] = useState("");
  const [reqItems, setReqItems] = useState<{ name: string; quantity: number; unit_price: number }[]>([
    { name: "", quantity: 1, unit_price: 0 },
  ]);
  const [creating, setCreating] = useState(false);

  // Cross-department URL Query Param Sync (Workshop / Procurement / Stores / HR -> Approvals)
  useEffect(() => {
    const qTab = searchParams.get("tab");
    if (qTab) setActiveTab(qTab);
    if (searchParams.get("new") === "1") {
      setCreateModalOpen(true);
      const qType = searchParams.get("type");
      if (qType) {
        setReqType(qType as FleetApprovalType);
      }
      const qTitle = searchParams.get("title") || searchParams.get("item");
      if (qTitle) setReqTitle(qTitle);
      const qVehicle = searchParams.get("vehicle");
      if (qVehicle) setReqVehiclePlate(qVehicle);
      const qAmount = searchParams.get("amount");
      if (qAmount && !isNaN(Number(qAmount))) setReqAmount(Number(qAmount));
      const qPriority = searchParams.get("priority");
      if (qPriority && (qPriority === "standard" || qPriority === "urgent" || qPriority === "emergency")) {
        setReqPriority(qPriority as FleetApprovalPriority);
      }
      const qDesc = searchParams.get("description") || searchParams.get("reason");
      if (qDesc) setReqDescription(qDesc);
      const qWo = searchParams.get("work_order_id");
      if (qWo) setReqWorkOrderId(qWo);
    }
  }, [searchParams]);

  // 3-Quote Tender Competitive Bidding State (Mega Beverages Slide 16)
  const [quote1Vendor, setQuote1Vendor] = useState("");
  const [quote1Amount, setQuote1Amount] = useState("");
  const [quote1Days, setQuote1Days] = useState("3");
  const [quote2Vendor, setQuote2Vendor] = useState("");
  const [quote2Amount, setQuote2Amount] = useState("");
  const [quote2Days, setQuote2Days] = useState("5");
  const [quote3Vendor, setQuote3Vendor] = useState("");
  const [quote3Amount, setQuote3Amount] = useState("");
  const [quote3Days, setQuote3Days] = useState("7");
  const [selectedVendorForApproval, setSelectedVendorForApproval] = useState<string>("");

  const orgId = organisation?.id || profile?.organisation_id || "";

  const loadData = async (silent = false) => {
    if (!orgId) return;
    if (!silent) setLoading(true);
    try {
      const [appData, { data: vData }, fuelReqs, budgetRows, driverCashRows] = await Promise.all([
        getFleetApprovalRequests(orgId, isMultiDepartment),
        (supabase as any)
          .from("machines")
          .select("id, name, plate_number, serial_number, model, category, notes")
          .eq("organisation_id", orgId)
          .order("name"),
        isEnterprise ? listFuelRequisitions(orgId).catch(() => []) : Promise.resolve([]),
        listOrgBudgetEntriesForApproval(orgId).catch(() => []),
        listDriverMoneyRequests(orgId).catch(() => []),
      ]);
      setRequests(appData);
      setVehicles(vData ?? []);
      setFuelRequisitions(fuelReqs);
      setBudgetEntries(budgetRows);
      setDriverMoneyRequests(driverCashRows);

      // Load HR Department requests (Leave Applications, Staff Loans & Probation Evaluations)
      const leaveItems: HrApprovalItem[] = getLeaveApplications(orgId).map((app) => ({
        id: `hr-leave-${app.id}`,
        kind: "leave",
        reference: app.application_number,
        title: `${app.leave_type} — ${app.employee_name}`,
        subtitle: `${app.number_of_days} day(s) • ${formatDate(app.start_date)} to ${formatDate(app.end_date)} • ${app.reason_for_leave}`,
        department: app.department || "HR Department",
        requesterName: app.employee_name,
        status: app.status.startsWith("pending") ? "pending" : app.status === "approved" ? "approved" : "rejected",
        amountLabel: `${app.number_of_days} Days`,
        amountTzs: 0,
        createdAt: app.created_at,
        printPath: `/hr/leave/${app.id}/print`,
        raw: app,
      }));

      const loanItems: HrApprovalItem[] = getStaffLoans(orgId).map((ln) => ({
        id: `hr-loan-${ln.id}`,
        kind: "loan",
        reference: ln.loan_reference,
        title: `Staff Loan / Advance — ${ln.employee_name}`,
        subtitle: `${ln.purpose_of_loan} • ${ln.repayment_period_months} mo @ ${formatMoney(ln.monthly_deduction_tzs)}/mo`,
        department: ln.department || "HR Department",
        requesterName: ln.employee_name,
        status: ln.status === "pending_approval" ? "pending" : ln.status === "rejected" ? "rejected" : "approved",
        amountLabel: formatMoney(ln.loan_amount_tzs),
        amountTzs: ln.loan_amount_tzs || 0,
        createdAt: ln.created_at,
        printPath: `/hr/loans/${ln.id}/print`,
        raw: ln,
      }));

      const probationItems: HrApprovalItem[] = getProbationEvaluations(orgId).map((prb) => ({
        id: `hr-probation-${prb.id}`,
        kind: "probation",
        reference: prb.evaluation_number,
        title: `Probation Evaluation — ${prb.employee_name}`,
        subtitle: `${prb.job_title} • Supervisor Rec: ${prb.section_3_supervisor_evaluation.recommendation}`,
        department: prb.department || "HR Department",
        requesterName: prb.employee_name,
        status:
          prb.status === "under_review" || prb.section_5_ceo_approval?.final_decision === "Pending"
            ? "pending"
            : prb.section_5_ceo_approval?.final_decision === "Disapproved" || prb.status === "contract_terminated"
            ? "rejected"
            : "approved",
        amountLabel: prb.section_3_supervisor_evaluation.recommendation.split(" ")[0],
        amountTzs: 0,
        createdAt: prb.created_at,
        printPath: `/hr/probation/${prb.id}/print`,
        raw: prb,
      }));

      setHrRequests(
        [...leaveItems, ...loanItems, ...probationItems].sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
        ),
      );
    } catch (e: any) {
      console.warn("Failed to load fleet approvals:", e);
      toast.error("Failed to load approval workflows");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    if (!orgId) return;
    const onFuelSync = () => void loadData(true);
    window.addEventListener("mc_fuel_updated", onFuelSync);
    window.addEventListener("mc_budget_approval_updated", onFuelSync);
    window.addEventListener("mc_driver_money_updated", onFuelSync);
    let channel: any = null;
    try {
      const ch = supabase.channel(`approvals-live-${orgId}`);
      if (isEnterprise) {
        ch.on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "fuel_requisitions",
            filter: `organisation_id=eq.${orgId}`,
          },
          () => void loadData(true)
        );
      }
      ch.on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "finance_daily_budget_entries",
          filter: `organisation_id=eq.${orgId}`,
        },
        () => void loadData(true)
      );
      ch.on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "driver_money_requests",
          filter: `organisation_id=eq.${orgId}`,
        },
        () => void loadData(true)
      );
      channel = ch.subscribe();
    } catch {
      // non-fatal if realtime unavailable
    }
    return () => {
      window.removeEventListener("mc_fuel_updated", onFuelSync);
      window.removeEventListener("mc_budget_approval_updated", onFuelSync);
      window.removeEventListener("mc_driver_money_updated", onFuelSync);
      if (channel) supabase.removeChannel(channel);
    };
  }, [orgId, isEnterprise]);

  const budgetBatches = useMemo(
    () => groupDailyBudgetsForApproval(budgetEntries),
    [budgetEntries]
  );

  const selectedBudgetBatch = useMemo(
    () =>
      selectedBudgetDate
        ? budgetBatches.find((b) => b.budgetDate === selectedBudgetDate) || null
        : null,
    [budgetBatches, selectedBudgetDate]
  );

  // Metric Computations (Fleet + Driver QR Cash + HR + Enterprise Fuel Requisitions + Daily Budgets)
  const metrics = useMemo(() => {
    const fleetPending = requests.filter((r) => r.status.startsWith("pending")).length;
    const driverMoneyPending = driverMoneyRequests.filter((d) => d.status === "pending").length;
    const hrPending = hrRequests.filter((h) => h.status === "pending").length;
    const fuelPending = canApproveFuel
      ? fuelRequisitions.filter((f) => f.status === "pending_approval").length
      : 0;
    const budgetPending = budgetEntries.filter(
      (b) => normalizeBudgetApprovalStatus(b.approval_status) === "pending_approval"
    ).length;
    const budgetPendingBatches = budgetBatches.filter((b) => b.summary.pendingCount > 0).length;
    const pendingReview =
      fleetPending + driverMoneyPending + hrPending + fuelPending + budgetPendingBatches;

    const emergencyCount =
      requests.filter(
        (r) => r.priority === "emergency" && r.status !== "approved" && r.status !== "disbursed",
      ).length +
      driverMoneyRequests.filter(
        (d) => d.priority === "emergency" && d.status === "pending",
      ).length;

    const fleetApproved = requests.filter(
      (r) => r.status === "approved" || r.status === "disbursed",
    ).length;
    const driverMoneyApproved = driverMoneyRequests.filter(
      (d) => d.status === "approved" || d.status === "disbursed",
    ).length;
    const hrApproved = hrRequests.filter((h) => h.status === "approved").length;
    const fuelApproved = canApproveFuel
      ? fuelRequisitions.filter((f) =>
          ["approved", "pending_allocation", "allocated", "closed"].includes(f.status)
        ).length
      : 0;
    const budgetApprovedBatches = budgetBatches.filter(
      (b) => b.summary.approvedCount > 0 && b.summary.pendingCount === 0
    ).length;
    const approvedCount =
      fleetApproved + driverMoneyApproved + hrApproved + fuelApproved + budgetApprovedBatches;

    const fleetCommitted = requests
      .filter((r) => r.status === "approved" || r.status === "disbursed")
      .reduce((sum, r) => sum + (r.currency === "TZS" ? r.amount : r.amount * 2600), 0);
    const driverMoneyCommitted = driverMoneyRequests
      .filter((d) => d.status === "approved" || d.status === "disbursed")
      .reduce((sum, d) => sum + convertToTzs(Number(d.amount) || 0, d.currency), 0);
    const hrLoanCommitted = hrRequests
      .filter((h) => h.kind === "loan" && h.status === "approved")
      .reduce((sum, h) => sum + h.amountTzs, 0);
    const fuelCommitted = canApproveFuel
      ? fuelRequisitions
          .filter((f) => ["approved", "pending_allocation", "allocated", "closed"].includes(f.status))
          .reduce(
            (sum, f) =>
              sum +
              (Number(f.actual_amount_tzs) || convertToTzs(Number(f.actual_amount ?? f.requested_amount ?? 0), f.currency)),
            0
          )
      : 0;
    const budgetCommitted = budgetEntries
      .filter((b) => normalizeBudgetApprovalStatus(b.approval_status) === "approved")
      .reduce(
        (sum, b) =>
          sum + Math.max(0, Number(b.amount_tzs) || 0) + convertToTzs(Math.max(0, Number(b.amount_usd) || 0), "USD"),
        0
      );
    const totalCommitted =
      fleetCommitted + driverMoneyCommitted + hrLoanCommitted + fuelCommitted + budgetCommitted;

    return {
      pendingReview,
      driverMoneyPending,
      hrPending,
      fuelPending,
      budgetPending,
      budgetPendingBatches,
      emergencyCount,
      approvedCount,
      totalCommitted,
    };
  }, [requests, driverMoneyRequests, hrRequests, fuelRequisitions, budgetEntries, budgetBatches, canApproveFuel]);

  // Tab Filtering (Daily Budget Batches sent by Accountant)
  const filteredBudgetBatches = useMemo(() => {
    if (!["all", "pending", "budget", "approved", "rejected"].includes(activeTab)) {
      return [];
    }
    const q = String(searchQuery || "").trim().toLowerCase();
    return budgetBatches.filter((b) => {
      const matchesSearch =
        !q ||
        b.budgetDate.toLowerCase().includes(q) ||
        b.submittedByName.toLowerCase().includes(q) ||
        b.entries.some(
          (e) =>
            e.description.toLowerCase().includes(q) ||
            (e.expenses_for || "").toLowerCase().includes(q) ||
            (e.truck_no || "").toLowerCase().includes(q) ||
            (e.expenses_code || "").toLowerCase().includes(q) ||
            (e.rejection_reason || "").toLowerCase().includes(q)
        );
      if (!matchesSearch) return false;
      if (activeTab === "all" || activeTab === "budget") return true;
      if (activeTab === "pending") return b.summary.pendingCount > 0;
      if (activeTab === "approved") return b.summary.approvedCount > 0;
      if (activeTab === "rejected") return b.summary.rejectedCount > 0;
      return true;
    });
  }, [budgetBatches, activeTab, searchQuery]);

  const handleQuickApproveBudgetBatch = async (
    batch: DailyBudgetApprovalBatch<ManagedBudgetEntry>
  ) => {
    if (!canApproveBudget) {
      return toast.error("Only Management (Owner / GM / Manager) can approve budget payments.");
    }
    const pendingRows = batch.entries.filter(
      (e) => normalizeBudgetApprovalStatus(e.approval_status) === "pending_approval"
    );
    if (!pendingRows.length) return;
    try {
      await approveBudgetEntriesToPay(orgId, pendingRows, fuelActor);
      toast.success(`Approved ${pendingRows.length} budget item(s) for ${batch.budgetDate} to pay!`);
      await loadData();
    } catch (err: any) {
      toast.error(err?.message || "Failed to approve budget items");
    }
  };

  // Tab Filtering (Fleet Requisitions)
  const filteredRequests = useMemo(() => {
    if (activeTab === "hr" || activeTab === "fuel" || activeTab === "budget" || activeTab === "driver_money") return [];
    const q = String(searchQuery || "").toLowerCase();
    return requests.filter((r) => {
      if (!r) return false;
      const matchesSearch =
        !q ||
        String(r.request_number || "").toLowerCase().includes(q) ||
        String(r.title || "").toLowerCase().includes(q) ||
        String(r.vehicle_plate || "").toLowerCase().includes(q) ||
        String(r.requester_name || "").toLowerCase().includes(q);

      if (!matchesSearch) return false;

      if (activeTab === "all") return true;
      if (activeTab === "pending") return r.status.startsWith("pending");
      if (activeTab === "emergency") return r.priority === "emergency";
      if (activeTab === "spare_parts") return r.request_type === "spare_parts";
      if (activeTab === "trip_float") return r.request_type === "trip_float";
      if (activeTab === "tyre") return r.request_type === "tyre_replacement";
      if (activeTab === "approved") return r.status === "approved" || r.status === "disbursed";
      if (activeTab === "rejected") return r.status === "rejected";
      return true;
    });
  }, [requests, activeTab, searchQuery]);

  // Tab Filtering (Enterprise Fuel Requisitions — Executive/Management Fuel Approvers Only)
  const filteredFuelRequisitions = useMemo(() => {
    if (!isEnterprise || !canApproveFuel) return [];
    if (!["all", "pending", "fuel", "approved", "rejected"].includes(activeTab)) {
      return [];
    }
    const q = String(searchQuery || "").trim().toLowerCase();
    return fuelRequisitions.filter((f) => {
      if (f.status === "draft") return false; // Operations drafts stay private until submitted for approval
      const matchesSearch =
        !q ||
        String(f.requisition_number || "").toLowerCase().includes(q) ||
        String(f.truck_registration || "").toLowerCase().includes(q) ||
        String(f.driver_name || "").toLowerCase().includes(q) ||
        String(f.filling_station || "").toLowerCase().includes(q) ||
        String(f.requested_trip_ref || "").toLowerCase().includes(q);
      if (!matchesSearch) return false;
      if (activeTab === "all" || activeTab === "fuel") return true;
      if (activeTab === "pending") return f.status === "pending_approval";
      if (activeTab === "approved") {
        return ["approved", "pending_allocation", "allocated", "closed"].includes(f.status);
      }
      if (activeTab === "rejected") return f.status === "rejected" || f.status === "returned";
      return true;
    });
  }, [isEnterprise, canApproveFuel, fuelRequisitions, activeTab, searchQuery]);

  const handleQuickApproveFuel = async (req: FuelRequisitionRecord) => {
    if (!canApproveFuel) {
      return toast.error("Only Executive Management (GM / Owner / Managing Director) can approve fuel requisitions.");
    }
    try {
      const updated = await approveFuelRequisition(req, fuelActor);
      toast.success(`Fuel Order ${updated.requisition_number} approved! Authorized PDF unlocked.`);
      await loadData();
      setFuelPdfTarget(updated);
    } catch (err: any) {
      toast.error(err?.message || "Failed to approve fuel requisition");
    }
  };

  const handleConfirmFuelRejectOrReturn = async () => {
    if (!fuelReviewTarget) return;
    if (!fuelReviewReason.trim()) {
      return toast.error("Please record a reason before returning or rejecting.");
    }
    setFuelReviewBusy(true);
    try {
      const updated = await rejectOrReturnFuelRequisition(
        fuelReviewTarget,
        fuelReviewMode,
        fuelReviewReason,
        fuelActor
      );
      toast.info(
        fuelReviewMode === "returned"
          ? `${updated.requisition_number} returned to Operations for correction.`
          : `${updated.requisition_number} rejected.`
      );
      setFuelReviewTarget(null);
      setFuelReviewReason("");
      await loadData();
    } catch (err: any) {
      toast.error(err?.message || "Failed to update fuel requisition");
    } finally {
      setFuelReviewBusy(false);
    }
  };

  // Tab Filtering (HR Leave, Loans & Probation Requests)
  const filteredHrRequests = useMemo(() => {
    if (!["all", "pending", "hr", "approved", "rejected"].includes(activeTab)) {
      return [];
    }
    return hrRequests.filter((h) => {
      if (!h) return false;
      const q = String(searchQuery || "").trim().toLowerCase();
      const matchesSearch =
        !q ||
        String(h.reference || "").toLowerCase().includes(q) ||
        String(h.title || "").toLowerCase().includes(q) ||
        String(h.subtitle || "").toLowerCase().includes(q) ||
        String(h.requesterName || "").toLowerCase().includes(q) ||
        String(h.department || "").toLowerCase().includes(q);
      if (!matchesSearch) return false;
      if (activeTab === "all" || activeTab === "hr") return true;
      return h.status === activeTab;
    });
  }, [hrRequests, activeTab, searchQuery]);

  // Tab Filtering (Driver QR Money Requests)
  const filteredDriverMoneyRequests = useMemo(() => {
    if (!["all", "pending", "driver_money", "emergency", "trip_float", "approved", "rejected"].includes(activeTab)) {
      return [];
    }
    const q = String(searchQuery || "").trim().toLowerCase();
    return driverMoneyRequests.filter((d) => {
      const matchesSearch =
        !q ||
        String(d.request_number || "").toLowerCase().includes(q) ||
        String(d.driver_name || "").toLowerCase().includes(q) ||
        String(d.driver_phone || "").toLowerCase().includes(q) ||
        String(d.vehicle_plate || "").toLowerCase().includes(q) ||
        String(d.vehicle_name || "").toLowerCase().includes(q) ||
        String(d.reason || "").toLowerCase().includes(q);
      if (!matchesSearch) return false;
      if (activeTab === "all" || activeTab === "driver_money") return true;
      if (activeTab === "pending") return d.status === "pending";
      if (activeTab === "emergency") return d.priority === "emergency";
      if (activeTab === "trip_float") return d.category === "trip_float" || d.category === "allowance";
      if (activeTab === "approved") return d.status === "approved" || d.status === "disbursed";
      if (activeTab === "rejected") return d.status === "rejected";
      return true;
    });
  }, [driverMoneyRequests, activeTab, searchQuery]);

  const handleApproveDriverMoney = async (req: DriverMoneyRequest) => {
    if (!canReview) {
      return toast.error("Only authorized managers or accountants can approve driver money requests.");
    }
    setDriverMoneyBusyId(req.id);
    try {
      await reviewDriverMoneyRequest(
        req.id,
        "approved",
        {
          id: user?.id || profile?.id || "manager",
          name: profile?.full_name || user?.email?.split("@")[0] || "Management",
        },
        "Approved for payment",
      );
      toast.success(`Approved ${req.request_number} for ${req.driver_name}`);
      await loadData(true);
    } catch (err: any) {
      toast.error(err?.message || "Failed to approve request");
    } finally {
      setDriverMoneyBusyId(null);
    }
  };

  const handleConfirmRejectDriverMoney = async () => {
    if (!driverMoneyRejectTarget) return;
    if (!driverMoneyRejectReason.trim()) {
      return toast.error("Please enter a reason before rejecting.");
    }
    setDriverMoneyBusyId(driverMoneyRejectTarget.id);
    try {
      await reviewDriverMoneyRequest(
        driverMoneyRejectTarget.id,
        "rejected",
        {
          id: user?.id || profile?.id || "manager",
          name: profile?.full_name || user?.email?.split("@")[0] || "Management",
        },
        driverMoneyRejectReason.trim(),
      );
      toast.info(`Rejected ${driverMoneyRejectTarget.request_number}`);
      setDriverMoneyRejectTarget(null);
      setDriverMoneyRejectReason("");
      await loadData(true);
    } catch (err: any) {
      toast.error(err?.message || "Failed to reject request");
    } finally {
      setDriverMoneyBusyId(null);
    }
  };

  const handleConfirmDisburseDriverMoney = async () => {
    if (!driverMoneyDisburseTarget) return;
    if (!canDisburse) {
      return toast.error("Only Finance / Management can disburse payments.");
    }
    if (!driverMoneyDisburseRef.trim()) {
      return toast.error("Please enter the M-Pesa / Bank / Cash reference number.");
    }
    setDriverMoneyBusyId(driverMoneyDisburseTarget.id);
    try {
      await disburseDriverMoneyRequest(
        driverMoneyDisburseTarget,
        {
          id: user?.id || profile?.id || "accountant",
          name: profile?.full_name || user?.email?.split("@")[0] || "Finance",
        },
        {
          method: driverMoneyDisburseMethod,
          reference: driverMoneyDisburseRef.trim(),
          note: driverMoneyDisburseNote.trim() || undefined,
        },
      );
      toast.success(`Disbursed ${driverMoneyDisburseTarget.request_number} and posted Finance receipt!`);
      setDriverMoneyDisburseTarget(null);
      setDriverMoneyDisburseRef("");
      setDriverMoneyDisburseNote("");
      await loadData(true);
    } catch (err: any) {
      toast.error(err?.message || "Failed to disburse payment");
    } finally {
      setDriverMoneyBusyId(null);
    }
  };

  // Unified paginated queue across Driver QR Cash, Budget batches, Fuel requisitions, HR requests, and Fleet requests
  const unifiedQueue = useMemo(() => {
    const list: Array<
      | { kind: "driver_money"; id: string; data: DriverMoneyRequest }
      | { kind: "budget"; id: string; data: DailyBudgetApprovalBatch<ManagedBudgetEntry> }
      | { kind: "fuel"; id: string; data: FuelRequisitionRecord }
      | { kind: "hr"; id: string; data: HrApprovalItem }
      | { kind: "fleet"; id: string; data: FleetApprovalRequest }
    > = [
      ...filteredDriverMoneyRequests.map((d) => ({ kind: "driver_money" as const, id: `driver-money-${d.id}`, data: d })),
      ...filteredBudgetBatches.map((b) => ({ kind: "budget" as const, id: `budget-${b.budgetDate}`, data: b })),
      ...filteredFuelRequisitions.map((f) => ({ kind: "fuel" as const, id: `fuel-${f.id}`, data: f })),
      ...filteredHrRequests.map((h) => ({ kind: "hr" as const, id: `hr-${h.id}`, data: h })),
      ...filteredRequests.map((r) => ({ kind: "fleet" as const, id: `fleet-${r.id}`, data: r })),
    ];
    return list;
  }, [filteredDriverMoneyRequests, filteredBudgetBatches, filteredFuelRequisitions, filteredHrRequests, filteredRequests]);

  const queuePagination = usePagination(unifiedQueue, 25);

  const visibleDriverMoneyRequests = useMemo(
    () =>
      queuePagination.pageItems
        .filter((i): i is { kind: "driver_money"; id: string; data: DriverMoneyRequest } => i.kind === "driver_money")
        .map((i) => i.data),
    [queuePagination.pageItems]
  );

  const visibleBudgetBatches = useMemo(
    () =>
      queuePagination.pageItems
        .filter((i): i is { kind: "budget"; id: string; data: DailyBudgetApprovalBatch<ManagedBudgetEntry> } => i.kind === "budget")
        .map((i) => i.data),
    [queuePagination.pageItems]
  );
  const visibleFuelRequisitions = useMemo(
    () =>
      queuePagination.pageItems
        .filter((i): i is { kind: "fuel"; id: string; data: FuelRequisitionRecord } => i.kind === "fuel")
        .map((i) => i.data),
    [queuePagination.pageItems]
  );
  const visibleHrRequests = useMemo(
    () =>
      queuePagination.pageItems
        .filter((i): i is { kind: "hr"; id: string; data: HrApprovalItem } => i.kind === "hr")
        .map((i) => i.data),
    [queuePagination.pageItems]
  );
  const visibleFleetRequests = useMemo(
    () =>
      queuePagination.pageItems
        .filter((i): i is { kind: "fleet"; id: string; data: FleetApprovalRequest } => i.kind === "fleet")
        .map((i) => i.data),
    [queuePagination.pageItems]
  );

  // Handle Management Approve / Reject for HR Requests
  const handleHrReview = async (
    item: HrApprovalItem,
    decision: "approved" | "rejected",
    note?: string,
  ) => {
    if (!canApproveHr) {
      toast.error("Only authorized Management or HR officers can review HR requests.");
      return;
    }
    const reviewerName = profile?.full_name || "Management";
    const today = new Date().toISOString().slice(0, 10);
    const sig = reviewerName
      ? `${reviewerName.slice(0, 1)}. ${reviewerName.split(" ").slice(-1)[0]}`
      : reviewerName;

    if (item.kind === "leave") {
      const app = item.raw;
      const updated: LeaveApplication = {
        ...app,
        supervisor_approval: {
          ...app.supervisor_approval,
          supervisor_name: app.supervisor_approval.supervisor_name || reviewerName,
          signature: decision === "approved" ? "Approved" : "Rejected",
          date: today,
          status: decision,
        },
        hr_approval: {
          ...app.hr_approval,
          hr_name: app.hr_approval.hr_name || reviewerName,
          signature: sig,
          date: today,
          status: decision,
          comments:
            note?.trim() ||
            (decision === "approved"
              ? `Approved by Management. Deducted ${app.number_of_days} days.`
              : "Leave application declined by Management."),
        },
        status: decision,
      };
      saveLeaveApplication(orgId, updated);
      toast.success(
        decision === "approved"
          ? `Leave ${app.application_number} approved & deducted from leave balance.`
          : `Leave ${app.application_number} rejected.`,
      );
    } else if (item.kind === "loan") {
      const ln = item.raw;
      const updated: StaffLoanRecord = {
        ...ln,
        supervisor_status: decision === "approved" ? "approved" : "rejected",
        hr_status: decision === "approved" ? "approved" : "rejected",
        finance_approver: reviewerName,
        finance_status: decision === "approved" ? "approved" : "rejected",
        status: decision === "approved" ? "approved_active" : "rejected",
      };
      saveStaffLoan(orgId, updated);
      toast.success(
        decision === "approved"
          ? `Staff loan ${ln.loan_reference} approved and activated for payroll deduction.`
          : `Staff loan ${ln.loan_reference} rejected.`,
      );
    } else {
      const prb = item.raw;
      const existingOpsReview = prb.operations_manager_review;
      const shouldRecordOpsReview = role === "manager" || Boolean(note?.trim() && !existingOpsReview?.comments);
      const updated: ProbationEvaluation = {
        ...prb,
        operations_manager_review: shouldRecordOpsReview
          ? {
              manager_name: existingOpsReview?.manager_name || reviewerName,
              comments:
                note?.trim() ||
                existingOpsReview?.comments ||
                (decision === "approved"
                  ? "Recommended for confirmation by Operations Manager."
                  : "Recommended for probation extension / further review."),
              signature: sig,
              date: today,
            }
          : existingOpsReview,
        section_5_ceo_approval: {
          ...prb.section_5_ceo_approval,
          ceo_name: reviewerName,
          final_decision: decision === "approved" ? "Approved" : "Disapproved",
          ceo_comments:
            note?.trim() ||
            (decision === "approved"
              ? "Approved by Management. Formal permanent appointment confirmed."
              : "Deferred / probation extended by Management."),
          ceo_signature: sig,
          date: today,
        },
        status:
          decision === "approved"
            ? prb.section_3_supervisor_evaluation.recommendation === "Extend Probation Period"
              ? "probation_extended"
              : prb.section_3_supervisor_evaluation.recommendation === "Terminate Contract"
              ? "contract_terminated"
              : "confirmed_permanent"
            : "probation_extended",
      };
      saveProbationEvaluation(orgId, updated);
      toast.success(
        decision === "approved"
          ? `Probation review ${prb.evaluation_number} confirmed.`
          : `Probation review ${prb.evaluation_number} extended / deferred.`,
      );
    }

    setSelectedHrRequest(null);
    setHrReviewNote("");
    await loadData();
  };

  // Handle Review Step (Approve or Reject)
  const handleReviewStep = async (decision: "approved" | "rejected" | "info_requested") => {
    if (!selectedRequest || !profile) return;
    if (!canReview) {
      toast.error("You are not authorized to approve or reject requisitions.");
      return;
    }
    setReviewing(true);
    try {
      const updated = await reviewFleetApprovalStep(
        orgId,
        selectedRequest.id,
        selectedRequest.current_stage as ApprovalStageId,
        decision,
        profile.id,
        profile.full_name || "Manager",
        reviewNote.trim() || undefined,
        selectedVendorForApproval || undefined
      );

      toast.success(
        decision === "approved"
          ? `Stage approved! ${updated.status === "approved" ? "All stages completed." : "Progressed to next department."}`
          : decision === "rejected"
          ? "Request has been rejected."
          : "Clarification requested from submitter."
      );

      // Close modal on rejection or completion so user is not stuck on an inactive form
      if (decision === "rejected" || updated.status === "approved") {
        setSelectedRequest(null);
      } else {
        setSelectedRequest(updated);
      }
      setReviewNote("");
      setSelectedVendorForApproval("");
      await loadData();
    } catch (e: any) {
      toast.error(e.message || "Failed to submit review");
    } finally {
      setReviewing(false);
    }
  };

  // Direct 1-click Quick Review from cards
  const handleQuickReview = async (req: FleetApprovalRequest, decision: "approved" | "rejected") => {
    if (!profile) return;
    if (!canReview) {
      toast.error("You are not authorized to approve or reject requisitions.");
      return;
    }
    try {
      const updated = await reviewFleetApprovalStep(
        orgId,
        req.id,
        req.current_stage as ApprovalStageId,
        decision,
        profile.id,
        profile.full_name || "Manager",
        decision === "rejected" ? "Quick rejected by manager" : "Quick approved by manager"
      );

      toast.success(
        decision === "approved"
          ? `Stage approved! ${updated.status === "approved" ? "All stages completed." : "Progressed to next department."}`
          : "Request has been rejected."
      );
      await loadData();
    } catch (e: any) {
      toast.error(e.message || "Failed to process review");
    }
  };

  // Handle Disbursement
  const handleDisbursement = async () => {
    if (!selectedRequest || !profile) return;
    if (!canDisburse) {
      toast.error("Only authorized Finance or Management officers can disburse funds.");
      return;
    }
    if (!disburseRef.trim()) {
      return toast.error("Enter a payment reference number (e.g. Receipt #, TXN ID, or Voucher #)");
    }
    setDisbursing(true);
    try {
      const updated = await disburseFleetApproval(orgId, selectedRequest.id, {
        disbursed_at: new Date().toISOString(),
        disbursed_by: profile.id,
        disburser_name: profile.full_name || "Finance Officer",
        method: disburseMethod,
        reference: disburseRef.trim(),
        note: disburseNote.trim() || undefined,
      });

      toast.success("Payment disbursed and recorded successfully!");
      setSelectedRequest(updated);
      setDisburseModalOpen(false);
      setDisburseRef("");
      setDisburseNote("");
      loadData();
    } catch (e: any) {
      toast.error(e.message || "Failed to disburse payment");
    } finally {
      setDisbursing(false);
    }
  };

  // Handle Create New Requisition
  const handleCreateRequest = async () => {
    if (!orgId || !profile) return;
    if (!reqTitle.trim()) return toast.error("Enter a requisition title");
    if (!reqAmount || Number(reqAmount) <= 0) return toast.error("Enter a valid amount");

    setCreating(true);
    try {
      const cleanItems = reqItems
        .filter((it) => it.name.trim())
        .map((it) => ({
          name: it.name.trim(),
          quantity: Number(it.quantity) || 1,
          unit_price: Number(it.unit_price) || 0,
          total_price: (Number(it.quantity) || 1) * (Number(it.unit_price) || 0),
        }));

      const chain = buildApprovalChain(reqType, Number(reqAmount), isMultiDepartment);
      const initialStage = chain[0].stage;

      // Construct 3-Quote Tender Matrix (Slide 16)
      const tenderQuotes: any[] = [];
      if (quote1Vendor.trim()) {
        tenderQuotes.push({
          vendor_name: quote1Vendor.trim(),
          unit_price: Number(quote1Amount) || Number(reqAmount),
          total_price: Number(quote1Amount) || Number(reqAmount),
          delivery_days: Number(quote1Days) || 3,
          warranty_months: 12,
          is_selected: true,
        });
      }
      if (quote2Vendor.trim()) {
        tenderQuotes.push({
          vendor_name: quote2Vendor.trim(),
          unit_price: Number(quote2Amount) || 0,
          total_price: Number(quote2Amount) || 0,
          delivery_days: Number(quote2Days) || 5,
          warranty_months: 6,
          is_selected: false,
        });
      }
      if (quote3Vendor.trim()) {
        tenderQuotes.push({
          vendor_name: quote3Vendor.trim(),
          unit_price: Number(quote3Amount) || 0,
          total_price: Number(quote3Amount) || 0,
          delivery_days: Number(quote3Days) || 7,
          warranty_months: 6,
          is_selected: false,
        });
      }

      const matchedVeh = vehicles.find(
        (v) =>
          (v.plate_number && v.plate_number.toLowerCase() === reqVehiclePlate.trim().toLowerCase()) ||
          (v.name && v.name.toLowerCase() === reqVehiclePlate.trim().toLowerCase()) ||
          (v.serial_number && v.serial_number.toLowerCase() === reqVehiclePlate.trim().toLowerCase())
      );

      await createFleetApprovalRequest({
        organisation_id: orgId,
        request_type: reqType,
        priority: reqPriority,
        title: reqTitle.trim(),
        description: reqDescription.trim() || undefined,
        vehicle_id: matchedVeh?.id || undefined,
        vehicle_plate: reqVehiclePlate.trim() || undefined,
        work_order_id: reqWorkOrderId.trim() || undefined,
        amount: Number(reqAmount),
        currency: reqCurrency,
        department:
          reqType === "emergency_breakdown" || reqType === "trip_float"
            ? "Fleet Operations & Dispatch"
            : "Workshop & Maintenance",
        requested_by: profile.id,
        requester_name: profile.full_name || "Fleet Staff",
        gps_location: reqGps.trim() || undefined,
        vendor_name: reqVendorName.trim() || undefined,
        vendor_phone: reqVendorPhone.trim() || undefined,
        items: cleanItems,
        evidence_urls: [],
        status: `pending_${initialStage}` as any,
        current_stage: initialStage,
        approval_chain: chain,
        tender_quotes: tenderQuotes.length > 0 ? tenderQuotes : undefined,
        selected_tender_vendor: tenderQuotes[0]?.vendor_name,
      });

      toast.success("Requisition submitted into approval workflow!");
      setCreateModalOpen(false);
      // Reset form
      setReqTitle("");
      setReqDescription("");
      setReqVehiclePlate("");
      setReqWorkOrderId("");
      setReqAmount("");
      setReqGps("");
      setReqVendorName("");
      setReqVendorPhone("");
      setReqItems([{ name: "", quantity: 1, unit_price: 0 }]);
      setQuote1Vendor("");
      setQuote1Amount("");
      setQuote2Vendor("");
      setQuote2Amount("");
      setQuote3Vendor("");
      setQuote3Amount("");
      loadData();
    } catch (e: any) {
      toast.error(e.message || "Failed to submit request");
    } finally {
      setCreating(false);
    }
  };

  if (loading && requests.length === 0) return <PageLoader />;

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">
              Fleet Approvals &amp; Requisition Center
            </h1>
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 border border-emerald-500/20">
              <ShieldCheck className="h-3.5 w-3.5" />{" "}
              {isMultiDepartment ? "Multi-Department Governance" : "Direct Manager Approval"}
            </span>
          </div>
          <p className="text-sm text-muted-foreground mt-0.5">
            {isMultiDepartment
              ? "End-to-end digital approval workflow connecting Workshop, Stores, Procurement, and Finance."
              : "Direct digital approval workflow for fleet maintenance, spare parts, and safari float requisitions."}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={loadData} className="gap-1.5 text-xs">
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </Button>
          <Button onClick={() => setCreateModalOpen(true)} className="gap-1.5 text-xs">
            <Plus className="h-4 w-4" /> New Requisition
          </Button>
        </div>
      </div>

      {/* KPI Metric Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-border bg-card p-3.5 shadow-sm hover:border-primary/40 transition-colors">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-muted-foreground">Pending Review</p>
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400">
              <Clock className="h-4 w-4" />
            </div>
          </div>
          <p className="mt-1 text-2xl font-bold tracking-tight">{metrics.pendingReview}</p>
          <p className="text-[11px] text-muted-foreground">
            {isMultiDepartment ? "Awaiting department sign-offs" : "Awaiting manager sign-off"}
          </p>
        </div>

        <div className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-3.5 shadow-sm hover:border-rose-500/50 transition-colors">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-rose-700 dark:text-rose-400">Highway Emergencies</p>
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-rose-500 text-white animate-pulse">
              <Radio className="h-4 w-4" />
            </div>
          </div>
          <p className="mt-1 text-2xl font-bold tracking-tight text-rose-700 dark:text-rose-300">
            {metrics.emergencyCount}
          </p>
          <p className="text-[11px] text-rose-600/80 dark:text-rose-400/80">Active corridor breakdowns</p>
        </div>

        <div className="rounded-xl border border-border bg-card p-3.5 shadow-sm hover:border-primary/40 transition-colors">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-muted-foreground">Approved &amp; Disbursed</p>
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="h-4 w-4" />
            </div>
          </div>
          <p className="mt-1 text-2xl font-bold tracking-tight">{metrics.approvedCount}</p>
          <p className="text-[11px] text-muted-foreground">
            {isMultiDepartment ? "Passed all department checks" : "Passed manager authorization"}
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-3.5 shadow-sm hover:border-primary/40 transition-colors">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-muted-foreground">Committed Spend</p>
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-400">
              <DollarSign className="h-4 w-4" />
            </div>
          </div>
          <p className="mt-1 text-lg font-bold tracking-tight">
            TZS {formatNumber(metrics.totalCommitted)}
          </p>
          <p className="text-[11px] text-muted-foreground">Approved operational budget</p>
        </div>
      </div>

      {/* Filter Tabs & Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: "all", label: "All Requests" },
            { id: "pending", label: "Pending Review", count: metrics.pendingReview },
            { id: "driver_money", label: "Driver Cash (QR)", count: metrics.driverMoneyPending },
            { id: "budget", label: "Budget Approvals", count: metrics.budgetPending },
            ...(isEnterprise && canApproveFuel
              ? [{ id: "fuel", label: "Fuel Requisitions", count: metrics.fuelPending }]
              : []),
            { id: "hr", label: "HR & Staff Requests", count: metrics.hrPending },
            { id: "emergency", label: "Corridor Emergency", count: metrics.emergencyCount, alert: true },
            { id: "spare_parts", label: "Spare Parts" },
            { id: "trip_float", label: "Trip Safari Float" },
            { id: "tyre", label: "Tyres" },
            { id: "approved", label: "Approved" },
            { id: "rejected", label: "Rejected" },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                activeTab === tab.id
                  ? tab.alert
                    ? "bg-rose-600 text-white"
                    : "bg-primary text-primary-foreground shadow-sm"
                  : "border border-border bg-card text-muted-foreground hover:bg-muted"
              }`}
            >
              {tab.label}
              {tab.count !== undefined && tab.count > 0 && (
                <span
                  className={`rounded-full px-1.5 py-0.2 text-[10px] font-bold ${
                    activeTab === tab.id
                      ? "bg-white/20 text-white"
                      : tab.alert
                      ? "bg-rose-500/20 text-rose-700 dark:text-rose-300"
                      : "bg-primary/10 text-primary"
                  }`}
                >
                  {tab.count}
                </span>
              )}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search plate, REQ#, title..."
            className="pl-8 text-xs h-9"
          />
        </div>
      </div>

      {unifiedQueue.length === 0 ? (
        <EmptyState
          icon={<FileText className="h-6 w-6" />}
          title="No approval requisitions found"
          description={
            searchQuery || activeTab !== "all"
              ? "No requisitions match your current search or tab filter."
              : "No requisitions have been submitted yet. Submit a budget payment request, fuel requisition, spare parts, highway rescue, tyre replacement, trip safari float, or HR request."
          }
          action={
            <Button onClick={() => setCreateModalOpen(true)} className="gap-1.5 text-xs">
              <Plus className="h-4 w-4" /> New Requisition
            </Button>
          }
        />
      ) : (
        <div className="space-y-3">
          {/* Driver QR Code Money Requests */}
          {visibleDriverMoneyRequests.map((dmr) => {
            const isEmergency = dmr.priority === "emergency";
            const isBusy = driverMoneyBusyId === dmr.id;
            return (
              <div
                key={`dmr-${dmr.id}`}
                className={`rounded-xl border bg-card p-4 shadow-sm transition-all hover:border-primary/50 ${
                  isEmergency && dmr.status === "pending"
                    ? "border-rose-500/50 bg-rose-500/[0.03]"
                    : dmr.status === "pending"
                    ? "border-emerald-500/40 bg-emerald-500/[0.02]"
                    : "border-border"
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-primary">
                        {dmr.request_number}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold border bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300">
                        <QrCode className="h-3 w-3" />
                        Driver Cash (QR)
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                          PRIORITY_BADGES[dmr.priority]?.badge || PRIORITY_BADGES.standard.badge
                        }`}
                      >
                        {PRIORITY_BADGES[dmr.priority]?.label || dmr.priority}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide border ${
                          dmr.status === "disbursed"
                            ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30"
                            : dmr.status === "approved"
                            ? "bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/30"
                            : dmr.status === "rejected"
                            ? "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30"
                            : "bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-500/30"
                        }`}
                      >
                        {dmr.status}
                      </span>
                      {dmr.phone_verified ? (
                        <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold border bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30">
                          <ShieldCheck className="h-3 w-3" /> Registered Driver Phone Verified
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold border bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/40">
                          <AlertTriangle className="h-3 w-3" /> Unverified Payout Number — Confirm Before Paying
                        </span>
                      )}
                    </div>

                    <h3 className="text-base font-semibold tracking-tight text-foreground flex flex-wrap items-center gap-2">
                      <span>{getDriverMoneyCategoryLabel(dmr.category, "en")}</span>
                      {dmr.vehicle_plate && (
                        <span className="inline-flex items-center gap-1 rounded bg-amber-400/90 text-black font-mono font-bold text-[11px] px-2 py-0.5">
                          <Truck className="h-3 w-3" /> {dmr.vehicle_plate}
                        </span>
                      )}
                    </h3>

                    <p className="text-xs text-muted-foreground">
                      Driver: <strong className="text-foreground">{dmr.driver_name}</strong>{" "}
                      ({dmr.driver_phone})
                      {dmr.vehicle_name ? ` · Vehicle: ${dmr.vehicle_name}` : ""}
                      {" · Receive via: "}
                      <strong className="text-foreground capitalize">
                        {dmr.payment_method.replace(/_/g, " ")}
                      </strong>
                      {dmr.payment_phone ? ` (${dmr.payment_phone})` : ""}
                    </p>
                    <p className="text-xs text-foreground/90 pt-0.5">{dmr.reason}</p>
                    {dmr.gps_location && (
                      <p className="text-[11px] text-muted-foreground flex items-center gap-1">
                        <MapPin className="h-3 w-3 text-primary" /> {dmr.gps_location}
                      </p>
                    )}
                    {dmr.status === "rejected" && dmr.review_note && (
                      <p className="text-xs text-rose-600 dark:text-rose-400 font-medium">
                        Rejection Reason: {dmr.review_note}
                      </p>
                    )}
                    {dmr.status === "disbursed" && dmr.disbursement_reference && (
                      <p className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">
                        Disbursed via {String(dmr.disbursement_method || "").replace(/_/g, " ").toUpperCase()} · Ref:{" "}
                        <span className="font-mono font-bold">{dmr.disbursement_reference}</span>
                        {dmr.disburser_name ? ` by ${dmr.disburser_name}` : ""}
                      </p>
                    )}
                  </div>

                  <div className="text-right space-y-0.5 shrink-0">
                    <div className="text-lg font-bold font-mono text-emerald-700 dark:text-emerald-400">
                      {dmr.currency === "USD"
                        ? `USD $${Number(dmr.amount).toLocaleString()}`
                        : formatMoney(Number(dmr.amount))}
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      {formatDate(dmr.created_at)}
                    </p>
                  </div>
                </div>

                <div className="mt-3 pt-3 border-t border-border flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-muted-foreground">
                    {dmr.reviewer_name
                      ? `Reviewed by ${dmr.reviewer_name}${dmr.reviewed_at ? ` · ${formatDate(dmr.reviewed_at)}` : ""}`
                      : "Submitted via Vehicle QR Code"}
                  </span>

                  <div className="flex flex-wrap items-center gap-2">
                    {dmr.status === "pending" && canReview && (
                      <>
                        <Button
                          size="sm"
                          disabled={isBusy}
                          onClick={() => void handleApproveDriverMoney(dmr)}
                          className="gap-1 text-xs h-8 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                        >
                          <Check className="h-3.5 w-3.5" /> Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={isBusy}
                          onClick={() => {
                            setDriverMoneyRejectTarget(dmr);
                            setDriverMoneyRejectReason("");
                          }}
                          className="gap-1 text-xs h-8 border-rose-500/40 text-rose-600 hover:bg-rose-500/10"
                        >
                          <X className="h-3.5 w-3.5" /> Reject
                        </Button>
                      </>
                    )}
                    {dmr.status === "approved" && canDisburse && (
                      <Button
                        size="sm"
                        disabled={isBusy}
                        onClick={() => {
                          setDriverMoneyDisburseTarget(dmr);
                          setDriverMoneyDisburseMethod(dmr.payment_method || "mobile_money");
                          setDriverMoneyDisburseRef("");
                          setDriverMoneyDisburseNote("");
                        }}
                        className="gap-1 text-xs h-8 bg-primary text-primary-foreground font-semibold"
                      >
                        <Banknote className="h-3.5 w-3.5" /> Disburse Payment
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}

          {/* Daily Budget Payment Approval Batches (Accountant -> Management Selective Pay / Do Not Pay) */}
          {visibleBudgetBatches.map((batch) => {
            const hasPending = batch.summary.pendingCount > 0;
            const previewItems = batch.entries.slice(0, 4);
            return (
              <div
                key={`budget-batch-${batch.budgetDate}`}
                className={`rounded-xl border bg-card p-4 shadow-sm transition-all hover:border-primary/50 ${
                  hasPending ? "border-emerald-500/40 bg-emerald-500/[0.02]" : "border-border"
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-primary">
                        BUDGET-{batch.budgetDate}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold border bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300">
                        <Coins className="h-3 w-3" />
                        Finance Daily Budget
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide border ${
                          hasPending
                            ? "bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-500/30"
                            : batch.overallStatus === "approved"
                            ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30"
                            : batch.overallStatus === "partially_approved"
                            ? "bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/30"
                            : "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30"
                        }`}
                      >
                        {hasPending
                          ? `${batch.summary.pendingCount} Pending Decision`
                          : batch.overallStatus === "partially_approved"
                          ? "Partially Approved"
                          : batch.overallStatus === "approved"
                          ? "All Approved to Pay"
                          : "All Rejected (Do Not Pay)"}
                      </span>
                    </div>

                    <h3 className="text-base font-semibold tracking-tight text-foreground">
                      Daily Budget Payment Request — {batch.budgetDate} ({batch.entries.length} item{batch.entries.length === 1 ? "" : "s"})
                    </h3>
                    <p className="text-xs text-muted-foreground">
                      Submitted by <strong className="text-foreground">{batch.submittedByName}</strong>
                      {" · "}
                      <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                        Approved to Pay: {batch.summary.approvedCount} (Tsh {batch.summary.approvedTzs.toLocaleString()}
                        {batch.summary.approvedUsd > 0 ? ` / $${batch.summary.approvedUsd.toFixed(2)}` : ""})
                      </span>
                      {batch.summary.rejectedCount > 0 && (
                        <span className="text-rose-600 dark:text-rose-400 font-semibold">
                          {" · "}Do Not Pay: {batch.summary.rejectedCount} (Tsh {batch.summary.rejectedTzs.toLocaleString()})
                        </span>
                      )}
                    </p>
                  </div>

                  <div className="text-right space-y-0.5">
                    <div className="text-lg font-bold font-mono text-foreground">
                      Tsh {batch.totalTzs.toLocaleString()}
                    </div>
                    {batch.totalUsd > 0 && (
                      <div className="text-xs font-mono font-bold text-emerald-700 dark:text-emerald-400">
                        + USD ${batch.totalUsd.toFixed(2)}
                      </div>
                    )}
                    <p className="text-[11px] text-muted-foreground">
                      {batch.entries.length} line item(s)
                    </p>
                  </div>
                </div>

                {/* Compact preview of top lines + rejected reasons */}
                <div className="mt-3 rounded-lg border border-border/70 bg-muted/20 divide-y divide-border/60 text-xs">
                  {previewItems.map((line) => {
                    const st = normalizeBudgetApprovalStatus(line.approval_status);
                    return (
                      <div key={line.id} className="px-3 py-1.5 flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <span className="font-semibold text-foreground">{line.description}</span>
                          {line.expenses_for && (
                            <span className="text-muted-foreground"> · {line.expenses_for}</span>
                          )}
                          {st === "rejected" && line.rejection_reason && (
                            <span className="ml-2 inline-flex items-center gap-1 text-[10.5px] font-semibold text-rose-600 dark:text-rose-400">
                              <Ban className="h-3 w-3" /> Reason: {line.rejection_reason}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0 font-mono text-[11px]">
                          <span>
                            {line.amount_tzs > 0 ? `Tsh ${Math.round(line.amount_tzs).toLocaleString()}` : ""}
                            {line.amount_tzs > 0 && line.amount_usd > 0 ? " + " : ""}
                            {line.amount_usd > 0 ? `$${line.amount_usd.toFixed(2)}` : ""}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9.5px] font-bold uppercase ${
                              st === "approved"
                                ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                : st === "rejected"
                                ? "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                                : "bg-amber-500/15 text-amber-800 dark:text-amber-300"
                            }`}
                          >
                            {st === "approved" ? "Pay" : st === "rejected" ? "Do Not Pay" : "Pending"}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                  {batch.entries.length > previewItems.length && (
                    <div className="px-3 py-1.5 text-[11px] text-muted-foreground font-medium">
                      + {batch.entries.length - previewItems.length} more budget line(s) — click &ldquo;Review &amp; Decide What to Pay&rdquo; to inspect all items with pagination &amp; PDF export.
                    </div>
                  )}
                </div>

                <div className="mt-3 pt-3 border-t border-border flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-muted-foreground">
                    {batch.latestSubmittedAt
                      ? `Sent ${formatDate(batch.latestSubmittedAt)} · Selective line-by-line payment authorization`
                      : "Selective line-by-line payment authorization"}
                  </span>

                  <div className="flex flex-wrap items-center gap-2">
                    {hasPending && canApproveBudget && (
                      <>
                        <Button
                          size="sm"
                          onClick={() => void handleQuickApproveBudgetBatch(batch)}
                          className="gap-1 text-xs h-8 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                        >
                          <Check className="h-3.5 w-3.5" /> Accept All ({batch.summary.pendingCount})
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setBudgetReviewPreset("reject_all");
                            setSelectedBudgetDate(batch.budgetDate);
                          }}
                          className="gap-1 text-xs h-8 border-rose-500/50 text-rose-700 dark:text-rose-300 hover:bg-rose-500/10 font-semibold"
                        >
                          <Ban className="h-3.5 w-3.5" /> Reject All ({batch.summary.pendingCount})
                        </Button>
                      </>
                    )}
                    <Button
                      size="sm"
                      variant={hasPending ? "default" : "outline"}
                      onClick={() => {
                        setBudgetReviewPreset("none");
                        setSelectedBudgetDate(batch.budgetDate);
                      }}
                      className="gap-1.5 text-xs h-8 font-semibold"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      {canApproveBudget ? "Review & Bulk Decide" : "View Budget Decisions"}
                    </Button>
                    {isRouteAllowedForScope("/finance/budgeting", departmentScope) && (
                      <Button variant="ghost" size="sm" asChild className="gap-1 text-xs h-8">
                        <Link to="/finance/budgeting">
                          <ArrowRight className="h-3.5 w-3.5" /> Budget Ledger
                        </Link>
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}

          {/* Enterprise Fuel Requisition Approval Requests (Unified Executive Approval Card + Chain Stepper) */}
          {visibleFuelRequisitions.map((freq) => {
            const isPending = freq.status === "pending_approval";
            const isApprovedLike = ["approved", "pending_allocation", "allocated", "closed"].includes(freq.status);
            const isRejectedOrReturned = freq.status === "rejected" || freq.status === "returned";
            const displayLitres = freq.actual_litres ?? freq.requested_litres;
            const displayAmt = freq.actual_amount ?? freq.requested_amount;

            const fuelChainSteps = [
              {
                key: "submitted",
                label: "Submitted",
                state: "done" as const,
              },
              {
                key: "approval",
                label: "Manager Approval",
                state: isApprovedLike
                  ? ("done" as const)
                  : isRejectedOrReturned
                  ? ("rejected" as const)
                  : ("current" as const),
              },
              {
                key: "pdf",
                label: "Authorized PDF",
                state:
                  freq.status === "approved"
                    ? ("current" as const)
                    : ["pending_allocation", "allocated", "closed"].includes(freq.status)
                    ? ("done" as const)
                    : ("upcoming" as const),
              },
              {
                key: "posted",
                label: "Truck Account (1x)",
                state:
                  freq.status === "pending_allocation"
                    ? ("current" as const)
                    : ["allocated", "closed"].includes(freq.status)
                    ? ("done" as const)
                    : ("upcoming" as const),
              },
              {
                key: "trip",
                label: "Trip Account & Closed",
                state:
                  freq.status === "closed"
                    ? ("done" as const)
                    : freq.status === "allocated"
                    ? ("current" as const)
                    : ("upcoming" as const),
              },
            ];

            return (
              <div
                key={`fuel-req-${freq.id}`}
                className={`rounded-xl border bg-card p-4 shadow-sm transition-all hover:border-primary/50 ${
                  isPending ? "border-amber-500/40 bg-amber-500/[0.02]" : "border-border"
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-primary">
                        {freq.requisition_number}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold border bg-amber-500/10 border-amber-500/30 text-amber-700 dark:text-amber-300">
                        <Fuel className="h-3 w-3" />
                        Fuel Requisition Dept
                      </span>
                      <span className="inline-flex items-center gap-1 rounded bg-muted px-2 py-0.5 font-mono text-xs font-semibold text-foreground border border-border">
                        <Truck className="h-3 w-3 text-muted-foreground" />
                        {freq.truck_registration}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide border ${
                          isPending
                            ? "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30"
                            : isApprovedLike
                            ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30"
                            : freq.status === "returned"
                            ? "bg-orange-500/10 text-orange-700 dark:text-orange-300 border-orange-500/30"
                            : "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30"
                        }`}
                      >
                        {isPending
                          ? "Awaiting Manager Approval"
                          : freq.status.replace(/_/g, " ")}
                      </span>
                    </div>

                    <h3 className="text-base font-semibold tracking-tight text-foreground">
                      {formatNumber(displayLitres)} L {freq.fuel_type} — {freq.filling_station}
                    </h3>

                    <p className="text-xs text-muted-foreground max-w-3xl">
                      Driver: <strong className="text-foreground">{freq.driver_name}</strong>
                      {freq.driver_code ? ` (${freq.driver_code})` : ""}
                      {freq.driver_phone ? ` · ${freq.driver_phone}` : ""}
                      {freq.odometer_km != null ? ` · Odo: ${formatNumber(freq.odometer_km)} km` : ""}
                      {freq.requested_trip_ref ? ` · Trip: ${freq.requested_trip_ref}` : " · Pending Trip Allocation"}
                    </p>

                    {freq.remarks && (
                      <p className="text-xs text-muted-foreground italic">&ldquo;{freq.remarks}&rdquo;</p>
                    )}
                    {freq.rejection_reason && (freq.status === "returned" || freq.status === "rejected") && (
                      <p className="text-xs text-rose-600 dark:text-rose-400">
                        Reason recorded: <strong>{freq.rejection_reason}</strong>
                      </p>
                    )}
                  </div>

                  <div className="text-right space-y-1">
                    <div className="text-lg font-bold font-mono text-foreground">
                      {freq.currency} {formatNumber(displayAmt)}
                    </div>
                    <p className="text-[11px] font-mono text-muted-foreground">
                      {formatNumber(displayLitres)} L @ {formatNumber(freq.pump_price)}/{freq.currency}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      By {freq.created_by_name || "Operations"} · {formatDate(freq.submitted_at || freq.created_at)}
                    </p>
                  </div>
                </div>

                {/* Visual Approval Chain Stepper (Matches Executive Approval Requests) */}
                <div className="mt-4 pt-3 border-t border-border space-y-3">
                  <div className="flex flex-wrap items-center gap-1 sm:gap-1.5">
                    {fuelChainSteps.map((step, idx) => (
                      <div key={step.key} className="flex items-center">
                        <div
                          className={`flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-medium border ${
                            step.state === "done"
                              ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-400"
                              : step.state === "rejected"
                              ? "bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-400"
                              : step.state === "current"
                              ? "bg-amber-500/10 border-amber-500/30 text-amber-700 dark:text-amber-400 font-semibold ring-1 ring-amber-500/30"
                              : "bg-muted/40 border-border text-muted-foreground"
                          }`}
                        >
                          {step.state === "done" && <Check className="h-3 w-3" />}
                          {step.state === "rejected" && <X className="h-3 w-3" />}
                          {step.state === "current" && <Clock className="h-3 w-3" />}
                          <span>{step.label}</span>
                        </div>
                        {idx < fuelChainSteps.length - 1 && (
                          <ArrowRight className="h-3 w-3 text-muted-foreground/50 mx-0.5 shrink-0" />
                        )}
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] text-muted-foreground">
                      {freq.approval_code
                        ? `Authorized Code: ${freq.approval_code} · Approved by ${freq.reviewed_by_name || "Management"}`
                        : isPending && !canApproveFuel
                        ? "Awaiting Manager / GM Authorization"
                        : "Approved PDF Only · Unique Transaction Control"}
                    </span>

                    <div className="flex flex-wrap items-center gap-2">
                      {isPending && canApproveFuel && (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            asChild
                            className="gap-1 text-xs h-8"
                          >
                            <Link to={`/fleet/fuel-requisition?edit=${encodeURIComponent(freq.id)}`}>
                              Edit Before Approval
                            </Link>
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setFuelReviewTarget(freq);
                              setFuelReviewMode("returned");
                              setFuelReviewReason("");
                            }}
                            className="gap-1 text-xs h-8 text-orange-700 hover:bg-orange-500/10 border-orange-500/30"
                          >
                            <RotateCcw className="h-3.5 w-3.5" /> Return
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setFuelReviewTarget(freq);
                              setFuelReviewMode("rejected");
                              setFuelReviewReason("");
                            }}
                            className="gap-1 text-xs h-8 text-rose-600 hover:bg-rose-500/10 border-rose-500/30"
                          >
                            <X className="h-3.5 w-3.5" /> Reject
                          </Button>
                          <Button
                            size="sm"
                            onClick={() => void handleQuickApproveFuel(freq)}
                            className="gap-1 text-xs h-8 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                          >
                            <Check className="h-3.5 w-3.5" /> Approve &amp; Unlock PDF
                          </Button>
                        </>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setSelectedFuelDossier(freq)}
                        className="gap-1 text-xs h-8"
                      >
                        <Eye className="h-3.5 w-3.5" /> Review Dossier
                      </Button>
                      {canGenerateAuthorizedPdf(freq.status) && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setFuelPdfTarget(freq)}
                          className="gap-1 text-xs h-8 border-primary/40 text-primary hover:bg-primary/10 font-semibold"
                        >
                          <Printer className="h-3.5 w-3.5" /> Print PDF
                        </Button>
                      )}
                      <Button variant="ghost" size="sm" asChild className="gap-1 text-xs h-8">
                        <Link to="/fleet/fuel-requisition">
                          <ArrowRight className="h-3.5 w-3.5" /> Fuel Dept
                        </Link>
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}

          {/* HR & Staff Approval Requests (Leave, Staff Loans, Probation Confirmations) */}
          {visibleHrRequests.map((hrItem) => {
            const isPending = hrItem.status === "pending";
            const isApproved = hrItem.status === "approved";
            const kindLabel =
              hrItem.kind === "leave"
                ? "HR • Leave Application"
                : hrItem.kind === "loan"
                ? "HR • Staff Loan & Advance"
                : "HR • Probation Evaluation";
            const kindBadgeCls =
              hrItem.kind === "leave"
                ? "bg-blue-500/10 border-blue-500/30 text-blue-700 dark:text-blue-300"
                : hrItem.kind === "loan"
                ? "bg-purple-500/10 border-purple-500/30 text-purple-700 dark:text-purple-300"
                : "bg-amber-500/10 border-amber-500/30 text-amber-700 dark:text-amber-300";

            return (
              <div
                key={hrItem.id}
                className={`rounded-xl border bg-card p-4 shadow-sm transition-all hover:border-primary/50 ${
                  isPending ? "border-primary/30" : "border-border"
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-foreground">
                        {hrItem.reference}
                      </span>
                      <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold border ${kindBadgeCls}`}>
                        {hrItem.kind === "leave" ? (
                          <Calendar className="h-3 w-3" />
                        ) : hrItem.kind === "loan" ? (
                          <DollarSign className="h-3 w-3" />
                        ) : (
                          <Users className="h-3 w-3" />
                        )}
                        {kindLabel}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide border ${
                          isPending
                            ? "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30"
                            : isApproved
                            ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30"
                            : "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30"
                        }`}
                      >
                        {isPending ? "Awaiting Management" : isApproved ? "Approved" : "Rejected"}
                      </span>
                    </div>

                    <h3 className="text-base font-semibold tracking-tight text-foreground">
                      {hrItem.title}
                    </h3>
                    <p className="text-xs text-muted-foreground max-w-3xl">
                      {hrItem.subtitle}
                    </p>
                  </div>

                  <div className="text-right space-y-1">
                    <div className="text-lg font-bold text-foreground">
                      {hrItem.amountLabel}
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      {hrItem.requesterName} · {hrItem.department}
                    </p>
                  </div>
                </div>

                <div className="mt-4 pt-3 border-t border-border flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-muted-foreground">
                    Submitted {formatDate(hrItem.createdAt)} · Synced with HR Department
                  </span>

                  <div className="flex flex-wrap items-center gap-2">
                    {isPending && canApproveHr && (
                      <>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleHrReview(hrItem, "rejected")}
                          className="gap-1 text-xs h-8 text-rose-600 hover:bg-rose-500/10 border-rose-500/30"
                        >
                          <X className="h-3.5 w-3.5" /> {hrItem.kind === "probation" ? "Extend / Defer" : "Reject"}
                        </Button>
                        <Button
                          size="sm"
                          onClick={() => handleHrReview(hrItem, "approved")}
                          className="gap-1 text-xs h-8 bg-emerald-600 hover:bg-emerald-700 text-white"
                        >
                          <Check className="h-3.5 w-3.5" /> Approve
                        </Button>
                      </>
                    )}
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setHrReviewNote("");
                        setSelectedHrRequest(hrItem);
                      }}
                      className="gap-1 text-xs h-8"
                    >
                      <Eye className="h-3.5 w-3.5" /> Review Dossier
                    </Button>
                    {isRouteAllowedForScope("/hr", departmentScope) && (
                      <Button variant="ghost" size="sm" asChild className="gap-1 text-xs h-8">
                        <Link to={hrItem.printPath}>
                          <Printer className="h-3.5 w-3.5" /> Print Form
                        </Link>
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}

          {visibleFleetRequests.map((req) => {
            const typeConf = TYPE_CONFIG[req.request_type] || TYPE_CONFIG.spare_parts;
            const priorityConf = PRIORITY_BADGES[req.priority] || PRIORITY_BADGES.standard;
            const TypeIcon = typeConf.icon;

            return (
              <div
                key={req.id}
                className={`rounded-xl border bg-card p-4 shadow-sm transition-all hover:border-primary/50 ${
                  req.priority === "emergency" && req.status.startsWith("pending")
                    ? "border-rose-500/40 bg-rose-500/[0.02]"
                    : "border-border"
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-foreground">
                        {req.request_number}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold border ${typeConf.bg} ${typeConf.color}`}
                      >
                        <TypeIcon className="h-3 w-3" />
                        {typeConf.label}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${priorityConf.badge}`}
                      >
                        {priorityConf.label}
                      </span>
                      {req.vehicle_plate && (
                        <span className="inline-flex items-center gap-1 rounded bg-muted px-2 py-0.5 font-mono text-xs font-medium text-foreground border border-border">
                          <Truck className="h-3 w-3 text-muted-foreground" />
                          {req.vehicle_plate}
                        </span>
                      )}
                    </div>

                    <h3 className="text-base font-semibold tracking-tight text-foreground">
                      {req.title}
                    </h3>

                    {req.description && (
                      <p className="text-xs text-muted-foreground line-clamp-2 max-w-3xl">
                        {req.description}
                      </p>
                    )}

                    {req.gps_location && (
                      <div className="flex items-center gap-1 text-xs text-rose-700 dark:text-rose-400 font-medium">
                        <MapPin className="h-3.5 w-3.5 shrink-0" />
                        Location: {req.gps_location}
                        {req.vendor_phone && ` · Vendor: ${req.vendor_name || ""} (${req.vendor_phone})`}
                      </div>
                    )}
                  </div>

                  <div className="text-right space-y-1">
                    <div className="text-lg font-bold text-foreground">
                      {req.currency} {formatNumber(req.amount)}
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      By {req.requester_name} · {req.department}
                    </p>
                  </div>
                </div>

                {/* Visual Approval Chain Stepper (Mega Beverages 5-Department Hierarchy) */}
                <div className="mt-4 pt-3 border-t border-border">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1 sm:gap-2">
                      {req.approval_chain.map((step, idx) => {
                        const isApproved = step.status === "approved";
                        const isRejected = step.status === "rejected";
                        const isCurrent = step.stage === req.current_stage;

                        return (
                          <div key={step.stage} className="flex items-center">
                            <div
                              className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium border transition-colors ${
                                isApproved
                                  ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-400"
                                  : isRejected
                                  ? "bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-400"
                                  : isCurrent
                                  ? "bg-amber-500/10 border-amber-500/30 text-amber-700 dark:text-amber-400 font-semibold ring-1 ring-amber-500/30"
                                  : "bg-muted/40 border-border text-muted-foreground"
                              }`}
                              title={step.note ? `Note: ${step.note}` : undefined}
                            >
                              {isApproved ? (
                                <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                              ) : isRejected ? (
                                <X className="h-3.5 w-3.5 text-rose-600 dark:text-rose-400" />
                              ) : isCurrent ? (
                                <Clock className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 animate-spin" />
                              ) : (
                                <div className="h-2 w-2 rounded-full bg-muted-foreground/40" />
                              )}
                              <span>{step.stage_label}</span>
                            </div>
                            {idx < req.approval_chain.length - 1 && (
                              <ArrowRight className="mx-1 h-3.5 w-3.5 text-muted-foreground/40 shrink-0" />
                            )}
                          </div>
                        );
                      })}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {req.status.startsWith("pending") && canReview && (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleQuickReview(req, "rejected");
                            }}
                            className="gap-1 text-xs h-8 text-rose-600 hover:bg-rose-50 border-rose-200 dark:border-rose-900/40"
                          >
                            <X className="h-3.5 w-3.5" /> Reject
                          </Button>
                          <Button
                            size="sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleQuickReview(req, "approved");
                            }}
                            className="gap-1 text-xs h-8 bg-emerald-600 hover:bg-emerald-700 text-white"
                          >
                            <Check className="h-3.5 w-3.5" /> Approve
                          </Button>
                        </>
                      )}
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setSelectedRequest(req)}
                        className="gap-1 text-xs h-8"
                      >
                        <Eye className="h-3.5 w-3.5" /> View Dossier &amp; Review
                      </Button>
                      {req.status === "approved" && canDisburse && (
                        <Button
                          size="sm"
                          onClick={() => {
                            setSelectedRequest(req);
                            setDisburseModalOpen(true);
                          }}
                          className="gap-1 text-xs h-8 bg-emerald-600 hover:bg-emerald-700 text-white"
                        >
                          <CreditCard className="h-3.5 w-3.5" /> Disburse Funds
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}

          <DataPaginationBar
            page={queuePagination.page}
            totalPages={queuePagination.totalPages}
            pageSize={queuePagination.pageSize}
            totalItems={queuePagination.totalItems}
            startIndex={queuePagination.startIndex}
            endIndex={queuePagination.endIndex}
            onPageChange={queuePagination.setPage}
            onPageSizeChange={queuePagination.setPageSize}
            itemLabel="approval items"
          />
        </div>
      )}

      {/* Review Dossier Modal */}
      {selectedRequest && (
        <Dialog open={!!selectedRequest} onOpenChange={(open) => !open && setSelectedRequest(null)}>
          <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <div className="flex items-center gap-2">
                <DialogTitle className="text-xl">
                  {selectedRequest.request_number}: {selectedRequest.title}
                </DialogTitle>
              </div>
              <p className="text-xs text-muted-foreground">
                Submitted by {selectedRequest.requester_name} ({selectedRequest.department}) on{" "}
                {new Date(selectedRequest.created_at).toLocaleString()}
              </p>
            </DialogHeader>

            <div className="space-y-4 text-sm">
              {/* Asset & Financial Overview */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 rounded-xl border border-border bg-muted/20 p-3">
                <div>
                  <p className="text-[11px] text-muted-foreground">Vehicle Plate</p>
                  <p className="font-mono font-bold text-foreground">
                    {selectedRequest.vehicle_plate || "General Fleet / Store"}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-muted-foreground">Total Requisition Amount</p>
                  <p className="font-bold text-foreground">
                    {selectedRequest.currency} {formatNumber(selectedRequest.amount)}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-muted-foreground">Current Status</p>
                  <span className="capitalize font-semibold text-primary">
                    {String(selectedRequest?.status || "pending").replace(/_/g, " ")}
                  </span>
                </div>
              </div>

              {/* Description */}
              {selectedRequest.description && (
                <div>
                  <Label className="text-xs text-muted-foreground">Technical Diagnosis / Justification</Label>
                  <div className="mt-1 rounded-lg border border-border bg-card p-3 text-xs leading-relaxed">
                    {selectedRequest.description}
                  </div>
                </div>
              )}

              {/* GPS Corridor location */}
              {selectedRequest.gps_location && (
                <div className="rounded-lg border border-rose-500/20 bg-rose-500/5 p-3 text-xs text-rose-800 dark:text-rose-300">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <MapPin className="h-4 w-4 text-rose-600" /> Roadside Breakdown Location
                  </div>
                  <p className="mt-1">{selectedRequest.gps_location}</p>
                  {selectedRequest.vendor_name && (
                    <p className="mt-1 font-mono">
                      Service Vendor: {selectedRequest.vendor_name} ({selectedRequest.vendor_phone})
                    </p>
                  )}
                </div>
              )}

              {/* Itemized Spares / Expense Table */}
              {selectedRequest.items.length > 0 && (
                <div>
                  <Label className="text-xs text-muted-foreground">Itemized Requisition Details</Label>
                  <table className="mt-1.5 w-full rounded-lg border border-border text-xs">
                    <thead className="bg-muted/40 text-left text-muted-foreground">
                      <tr>
                        <th className="p-2 font-medium">Item / Service Description</th>
                        <th className="p-2 font-medium text-center">Qty</th>
                        <th className="p-2 font-medium text-right">Unit Price</th>
                        <th className="p-2 font-medium text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selectedRequest.items.map((it, idx) => (
                        <tr key={idx} className="border-t border-border">
                          <td className="p-2 font-medium">{it.name}</td>
                          <td className="p-2 text-center">{it.quantity}</td>
                          <td className="p-2 text-right">
                            {selectedRequest.currency} {formatNumber(it.unit_price || 0)}
                          </td>
                          <td className="p-2 text-right font-bold">
                            {selectedRequest.currency} {formatNumber(it.total_price || 0)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Procurement 3-Vendor Quotation Tender Matrix (Slide 16) */}
              {selectedRequest.tender_quotes && selectedRequest.tender_quotes.length > 0 && (
                <div className="rounded-xl border border-purple-500/30 bg-purple-500/5 p-4 space-y-3">
                  <div className="flex items-center justify-between border-b border-purple-500/20 pb-2">
                    <div className="flex items-center gap-2">
                      <FileCheck className="h-4 w-4 text-purple-600 dark:text-purple-400" />
                      <span className="text-xs font-bold text-foreground">
                        Procurement 3-Vendor Tender Evaluation
                      </span>
                    </div>
                    <span className="rounded-md border border-purple-500/40 px-2 py-0.5 text-[10px] font-mono text-purple-700 dark:text-purple-300">
                      Competitive Bidding
                    </span>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="text-left text-muted-foreground bg-purple-500/10">
                        <tr>
                          <th className="p-2 font-medium">Bidding Supplier</th>
                          <th className="p-2 font-medium text-right">Quoted Price ({selectedRequest.currency})</th>
                          <th className="p-2 font-medium text-center">Lead Time</th>
                          <th className="p-2 font-medium text-center">Warranty</th>
                          <th className="p-2 font-medium text-center">Evaluation</th>
                        </tr>
                      </thead>
                      <tbody>
                        {selectedRequest.tender_quotes.map((q, qIdx) => {
                          const isWinning = selectedRequest.selected_tender_vendor
                            ? selectedRequest.selected_tender_vendor === q.vendor_name
                            : q.is_selected;

                          return (
                            <tr
                              key={qIdx}
                              className={`border-t border-purple-500/20 ${
                                isWinning ? "bg-purple-500/15 font-semibold text-foreground" : "text-muted-foreground"
                              }`}
                            >
                              <td className="p-2">
                                <div className="flex items-center gap-2">
                                  <span>{q.vendor_name}</span>
                                  {isWinning && (
                                    <span className="rounded bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 px-1.5 py-0.2 text-[9px] font-bold uppercase">
                                      Awarded
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="p-2 text-right font-mono">
                                {formatNumber(q.total_price)}
                              </td>
                              <td className="p-2 text-center">{q.delivery_days} days</td>
                              <td className="p-2 text-center">{q.warranty_months} mo</td>
                              <td className="p-2 text-center">
                                {canReview && selectedRequest.current_stage === "procurement" ? (
                                  <button
                                    type="button"
                                    onClick={() => setSelectedVendorForApproval(q.vendor_name)}
                                    className={`text-[10px] rounded px-2 py-0.5 border cursor-pointer font-bold ${
                                      (selectedVendorForApproval || selectedRequest.selected_tender_vendor) === q.vendor_name
                                        ? "bg-purple-600 text-white border-purple-600"
                                        : "bg-background text-foreground border-border hover:bg-muted"
                                    }`}
                                  >
                                    {(selectedVendorForApproval || selectedRequest.selected_tender_vendor) === q.vendor_name
                                      ? "Selected Bid"
                                      : "Select Bid"}
                                  </button>
                                ) : (
                                  <span className="text-[10px]">
                                    {isWinning ? "Selected" : "Alternative"}
                                  </span>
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

              {/* Multi-Department Audit Trail */}
              <div>
                <Label className="text-xs text-muted-foreground">Approval Stages &amp; Department Sign-Offs</Label>
                <div className="mt-2 space-y-2">
                  {selectedRequest.approval_chain.map((step) => (
                    <div
                      key={step.stage}
                      className="rounded-lg border border-border p-3 text-xs flex flex-wrap items-start justify-between gap-2"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-foreground">{step.stage_label}</span>
                          <span
                            className={`rounded-full px-2 py-0.2 text-[10px] font-bold uppercase ${
                              step.status === "approved"
                                ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                                : step.status === "rejected"
                                ? "bg-rose-500/10 text-rose-600 dark:text-rose-400"
                                : step.stage === selectedRequest.current_stage
                                ? "bg-amber-500/10 text-amber-600 dark:text-amber-400"
                                : "bg-muted text-muted-foreground"
                            }`}
                          >
                            {step.status}
                          </span>
                        </div>
                        {step.reviewer_name && (
                          <p className="mt-0.5 text-muted-foreground text-[11px]">
                            Reviewed by {step.reviewer_name} on {new Date(step.reviewed_at!).toLocaleString()}
                          </p>
                        )}
                        {step.note && (
                          <p className="mt-1 rounded bg-muted/60 p-2 italic text-foreground">
                            "{step.note}"
                          </p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Disbursement Record if settled */}
              {selectedRequest.disbursement_info && (
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3.5 text-xs text-emerald-900 dark:text-emerald-200">
                  <div className="flex items-center gap-2 font-bold">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" /> Funds Disbursed / Settled
                  </div>
                  <p className="mt-1">
                    Disbursed by {selectedRequest.disbursement_info.disburser_name} via{" "}
                    <span className="font-semibold uppercase">
                      {selectedRequest.disbursement_info.method === "cash"
                        ? "Cash"
                        : selectedRequest.disbursement_info.method === "mobile"
                        ? "Mobile Money"
                        : selectedRequest.disbursement_info.method === "bank"
                        ? "Bank Transfer"
                        : selectedRequest.disbursement_info.method}
                    </span>.
                    Reference: <span className="font-mono font-bold">{selectedRequest.disbursement_info.reference}</span>
                  </p>
                  {selectedRequest.disbursement_info.note && (
                    <p className="mt-1 italic">{selectedRequest.disbursement_info.note}</p>
                  )}
                </div>
              )}

              {/* Active Review Action Form (if pending & reviewer is authorized) */}
              {selectedRequest.status.startsWith("pending") && canReview && (
                <div className="rounded-xl border border-primary/20 bg-primary/5 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-bold text-primary flex items-center gap-1.5">
                      <ShieldCheck className="h-4 w-4" /> Action Required:{" "}
                      {STAGE_CONFIG[selectedRequest.current_stage as ApprovalStageId]?.label || "Department Review"}
                    </p>
                  </div>
                  <div>
                    <Label className="text-xs text-muted-foreground">Department Review Remarks / Note</Label>
                    <Textarea
                      value={reviewNote}
                      onChange={(e) => setReviewNote(e.target.value)}
                      placeholder="Add technical comments, stock check confirmation, or budget verification..."
                      className="mt-1 text-xs bg-background h-20"
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => handleReviewStep("info_requested")}
                      disabled={reviewing}
                      className="text-xs border-amber-500/40 text-amber-700 dark:text-amber-400 hover:bg-amber-500/10"
                    >
                      Request Clarification
                    </Button>
                    <Button
                      variant="destructive"
                      size="sm"
                      onClick={() => handleReviewStep("rejected")}
                      disabled={reviewing}
                      className="text-xs"
                    >
                      Reject Request
                    </Button>
                    <Button
                      size="sm"
                      onClick={() => handleReviewStep("approved")}
                      disabled={reviewing}
                      className="text-xs bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5"
                    >
                      <Check className="h-3.5 w-3.5" /> Approve Department Stage
                    </Button>
                  </div>
                </div>
              )}
            </div>

            <DialogFooter className="mt-3">
              <Button variant="outline" onClick={() => setSelectedRequest(null)}>
                Close
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {/* HR Request Management Review Modal */}
      {selectedHrRequest && (
        <Dialog open={Boolean(selectedHrRequest)} onOpenChange={(open) => !open && setSelectedHrRequest(null)}>
          <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-lg">
                <Users className="h-5 w-5 text-primary" />
                {selectedHrRequest.reference}: {selectedHrRequest.title}
              </DialogTitle>
              <p className="text-xs text-muted-foreground">
                {selectedHrRequest.department} • Submitted {formatDate(selectedHrRequest.createdAt)}
              </p>
            </DialogHeader>

            <div className="space-y-4 text-xs">
              <div className="rounded-xl border bg-muted/20 p-3.5 space-y-2">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Employee:</span>
                  <strong className="text-foreground">{selectedHrRequest.requesterName}</strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Request Value / Term:</span>
                  <strong className="text-primary">{selectedHrRequest.amountLabel}</strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Current Status:</span>
                  <strong className="uppercase">{selectedHrRequest.status}</strong>
                </div>
                <div className="pt-2 border-t text-foreground">
                  <span className="text-muted-foreground block mb-1">Details:</span>
                  {selectedHrRequest.subtitle}
                </div>
                {selectedHrRequest.kind === "probation" && (
                  <div className="pt-2 border-t space-y-1.5">
                    {selectedHrRequest.raw.section_3_supervisor_evaluation?.supervisor_comments && (
                      <div>
                        <span className="text-muted-foreground">Supervisor Comment: </span>
                        <span className="text-foreground">
                          {selectedHrRequest.raw.section_3_supervisor_evaluation.supervisor_comments}
                        </span>
                      </div>
                    )}
                    {selectedHrRequest.raw.operations_manager_review?.comments && (
                      <div>
                        <span className="text-muted-foreground">
                          Operations Manager ({selectedHrRequest.raw.operations_manager_review.manager_name || "Ops Manager"}):{" "}
                        </span>
                        <span className="text-foreground font-medium">
                          {selectedHrRequest.raw.operations_manager_review.comments}
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {selectedHrRequest.status === "pending" && canApproveHr && (
                <div className="space-y-2 rounded-xl border border-primary/20 bg-primary/5 p-3.5">
                  <Label className="text-xs font-semibold text-primary">
                    Management Decision Remarks (Optional)
                  </Label>
                  <Textarea
                    value={hrReviewNote}
                    onChange={(e) => setHrReviewNote(e.target.value)}
                    placeholder="Add management approval directive or rejection reason..."
                    className="text-xs bg-background h-20"
                  />
                  <div className="flex flex-wrap justify-end gap-2 pt-1">
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={() => handleHrReview(selectedHrRequest, "rejected", hrReviewNote)}
                      className="text-xs gap-1"
                    >
                      <X className="h-3.5 w-3.5" />
                      {selectedHrRequest.kind === "probation" ? "Extend / Defer" : "Reject Request"}
                    </Button>
                    <Button
                      size="sm"
                      onClick={() => handleHrReview(selectedHrRequest, "approved", hrReviewNote)}
                      className="text-xs bg-emerald-600 hover:bg-emerald-700 text-white gap-1"
                    >
                      <Check className="h-3.5 w-3.5" /> Approve Request
                    </Button>
                  </div>
                </div>
              )}
            </div>

            <DialogFooter className="flex items-center justify-between sm:justify-between w-full">
              {isRouteAllowedForScope("/hr", departmentScope) ? (
                <Button variant="outline" size="sm" asChild className="gap-1.5 text-xs">
                  <Link to={selectedHrRequest.printPath}>
                    <Printer className="h-3.5 w-3.5" /> Print Official HR Form
                  </Link>
                </Button>
              ) : (
                <span />
              )}
              <Button variant="outline" onClick={() => setSelectedHrRequest(null)}>
                Close
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {/* Disbursement Modal */}
      {disburseModalOpen && selectedRequest && (
        <Dialog open={disburseModalOpen} onOpenChange={setDisburseModalOpen}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle className="text-lg">Authorize &amp; Disburse Payment</DialogTitle>
              <p className="text-xs text-muted-foreground">
                Release funds for {selectedRequest.request_number} ({selectedRequest.currency} {formatNumber(selectedRequest.amount)})
              </p>
            </DialogHeader>
            <div className="space-y-3 text-sm">
              <div>
                <Label htmlFor="disburse_method">Disbursement Channel</Label>
                <select
                  id="disburse_method"
                  value={disburseMethod}
                  onChange={(e: any) => setDisburseMethod(e.target.value)}
                  className="mt-1 flex h-9 w-full rounded-md border border-input bg-background px-3 py-1.5 text-xs"
                >
                  <option value="cash">Cash (Petty Cash Voucher)</option>
                  <option value="mobile">Mobile Money</option>
                  <option value="bank">Bank Transfer</option>
                </select>
              </div>

              <div>
                <Label htmlFor="disburse_ref">Voucher / Transaction Reference *</Label>
                <Input
                  id="disburse_ref"
                  value={disburseRef}
                  onChange={(e) => setDisburseRef(e.target.value)}
                  placeholder="e.g. CASH-0012, TXN-8912, or Bank Ref"
                  className="mt-1 text-xs"
                />
              </div>

              <div>
                <Label htmlFor="disburse_note">Disbursement Notes</Label>
                <Textarea
                  id="disburse_note"
                  value={disburseNote}
                  onChange={(e) => setDisburseNote(e.target.value)}
                  placeholder="Payment receipt details or driver fuel card account number..."
                  className="mt-1 text-xs h-16"
                />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDisburseModalOpen(false)}>
                Cancel
              </Button>
              <Button
                onClick={handleDisbursement}
                disabled={disbursing}
                className="bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5 text-xs"
              >
                <CheckCircle2 className="h-4 w-4" /> Complete Disbursement
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {/* New Requisition Modal */}
      {createModalOpen && (
        <Dialog open={createModalOpen} onOpenChange={setCreateModalOpen}>
          <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="text-xl">Submit Fleet Requisition</DialogTitle>
              <p className="text-xs text-muted-foreground">
                Initiate a requisition for workshop parts, highway roadside rescue, safari float, or tyres.
              </p>
            </DialogHeader>

            <div className="space-y-4 text-sm">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="req_type">Requisition Category *</Label>
                  <select
                    id="req_type"
                    value={reqType}
                    onChange={(e: any) => setReqType(e.target.value)}
                    className="mt-1 flex h-9 w-full rounded-md border border-input bg-background px-3 py-1.5 text-xs"
                  >
                    <option value="spare_parts">Spare Parts Requisition</option>
                    <option value="material_request">Material Requisition</option>
                    <option value="purchase_requisition">Purchase Requisition (3-Quote Tender)</option>
                    <option value="emergency_breakdown">Emergency Highway Breakdown</option>
                    <option value="trip_float">Trip Safari Float (Fuel &amp; Road Tolls)</option>
                    <option value="tyre_replacement">Tyre Replacement &amp; Fitment</option>
                    <option value="outsourced_service">Outsourced / External Garage</option>
                    <option value="general_payment">General Fleet Expense</option>
                  </select>
                </div>

                <div>
                  <Label htmlFor="req_priority">Urgency Priority *</Label>
                  <select
                    id="req_priority"
                    value={reqPriority}
                    onChange={(e: any) => setReqPriority(e.target.value)}
                    className="mt-1 flex h-9 w-full rounded-md border border-input bg-background px-3 py-1.5 text-xs"
                  >
                    <option value="standard">Standard (Next Scheduled PM)</option>
                    <option value="urgent">Urgent (Vehicle Held in Workshop)</option>
                    <option value="emergency">EMERGENCY (Stranded on Highway)</option>
                    <option value="low">Low Priority (Routine Restock)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="req_vehicle">Assigned Vehicle Plate / Asset Tag</Label>
                  <Input
                    id="req_vehicle"
                    list="asset_plates_list"
                    value={reqVehiclePlate}
                    onChange={(e) => setReqVehiclePlate(e.target.value)}
                    placeholder="e.g. T 412 DFB or GEN-01 (or select)"
                    className="mt-1 text-xs"
                  />
                  <datalist id="asset_plates_list">
                    {vehicles.map((v) => (
                      <option
                        key={v.id}
                        value={v.plate_number || v.name}
                      >
                        {v.name} {v.category ? `(${v.category})` : ""} {v.serial_number ? `· S/N: ${v.serial_number}` : ""}
                      </option>
                    ))}
                  </datalist>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label htmlFor="req_amount">Estimated Cost *</Label>
                    <Input
                      id="req_amount"
                      type="number"
                      value={reqAmount}
                      onChange={(e) => setReqAmount(e.target.value ? Number(e.target.value) : "")}
                      placeholder="e.g. 850000"
                      className="mt-1 text-xs"
                    />
                  </div>
                  <div>
                    <Label htmlFor="req_curr">Currency</Label>
                    <select
                      id="req_curr"
                      value={reqCurrency}
                      onChange={(e: any) => setReqCurrency(e.target.value)}
                      className="mt-1 flex h-9 w-full rounded-md border border-input bg-background px-3 py-1.5 text-xs"
                    >
                      <option value="TZS">TZS (Shillings)</option>
                      <option value="USD">USD (Dollars)</option>
                    </select>
                  </div>
                </div>
              </div>

              <div>
                <Label htmlFor="req_title">Requisition Title *</Label>
                <Input
                  id="req_title"
                  value={reqTitle}
                  onChange={(e) => setReqTitle(e.target.value)}
                  placeholder="e.g. Turbocharger Intercooler Hose replacement"
                  className="mt-1 text-xs"
                />
              </div>

              <div>
                <Label htmlFor="req_desc">Fault Reason / Technical Diagnostic</Label>
                <Textarea
                  id="req_desc"
                  value={reqDescription}
                  onChange={(e) => setReqDescription(e.target.value)}
                  placeholder="Explain why this part or disbursement is required..."
                  className="mt-1 text-xs h-16"
                />
              </div>

              {/* Highway details for Emergency Breakdowns */}
              {reqType === "emergency_breakdown" && (
                <div className="rounded-xl border border-rose-500/20 bg-rose-500/5 p-3 space-y-3">
                  <p className="text-xs font-semibold text-rose-700 dark:text-rose-400 flex items-center gap-1.5">
                    <Radio className="h-3.5 w-3.5 animate-pulse" /> Emergency Highway Dispatch Details
                  </p>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <div>
                      <Label htmlFor="req_gps">Highway Mile Marker / GPS Location</Label>
                      <Input
                        id="req_gps"
                        value={reqGps}
                        onChange={(e) => setReqGps(e.target.value)}
                        placeholder="e.g. Morogoro Highway KM 182 (Mikumi)"
                        className="mt-1 text-xs bg-background"
                      />
                    </div>
                    <div>
                      <Label htmlFor="req_vname">Roadside Mechanic / Vendor Name</Label>
                      <Input
                        id="req_vname"
                        value={reqVendorName}
                        onChange={(e) => setReqVendorName(e.target.value)}
                        placeholder="e.g. Mikumi Mobile Truck Service"
                        className="mt-1 text-xs bg-background"
                      />
                    </div>
                  </div>
                  <div>
                    <Label htmlFor="req_vphone">Vendor Mobile Phone</Label>
                    <Input
                      id="req_vphone"
                      value={reqVendorPhone}
                      onChange={(e) => setReqVendorPhone(e.target.value)}
                      placeholder="+255 754 889 120"
                      className="mt-1 text-xs bg-background"
                    />
                  </div>
                </div>
              )}

              {/* Line items */}
              <div>
                <div className="flex items-center justify-between">
                  <Label className="text-xs text-muted-foreground">Line Items &amp; Spare Parts</Label>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      setReqItems([...reqItems, { name: "", quantity: 1, unit_price: 0 }])
                    }
                    className="h-7 text-xs text-primary"
                  >
                    + Add Item
                  </Button>
                </div>
                <div className="mt-1.5 space-y-2">
                  {reqItems.map((it, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <Input
                        value={it.name}
                        onChange={(e) => {
                          const copy = [...reqItems];
                          copy[idx].name = e.target.value;
                          setReqItems(copy);
                        }}
                        placeholder="Part name or service description"
                        className="text-xs flex-1"
                      />
                      <Input
                        type="number"
                        value={it.quantity}
                        onChange={(e) => {
                          const copy = [...reqItems];
                          copy[idx].quantity = Number(e.target.value);
                          setReqItems(copy);
                        }}
                        placeholder="Qty"
                        className="text-xs w-16 text-center"
                      />
                      <Input
                        type="number"
                        value={it.unit_price}
                        onChange={(e) => {
                          const copy = [...reqItems];
                          copy[idx].unit_price = Number(e.target.value);
                          setReqItems(copy);
                        }}
                        placeholder="Price"
                        className="text-xs w-28 text-right"
                      />
                      {reqItems.length > 1 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setReqItems(reqItems.filter((_, i) => i !== idx))}
                          className="h-8 w-8 p-0 text-destructive"
                        >
                          <X className="h-4 w-4" />
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Procurement 3-Quote Competitive Bidding (Mega Beverages Slide 16) */}
              {isEnterprise && (
                <div className="rounded-xl border border-border bg-muted/20 p-3.5 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                      <FileCheck className="h-4 w-4 text-purple-600" />
                      Procurement 3-Vendor Quotation Tender
                    </span>
                    <span className="text-[10px] text-muted-foreground uppercase font-mono">
                      Competitive Bidding
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Record 3 vendor bids for transparent procurement governance and finance audit.
                  </p>

                  <div className="space-y-2.5">
                    {/* Bid 1 */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 p-2 rounded-lg border border-purple-500/20 bg-purple-500/5">
                      <div>
                        <Label className="text-[10px] font-bold text-purple-700 dark:text-purple-400">
                          Vendor 1 (Recommended Bidder) *
                        </Label>
                        <Input
                          placeholder="e.g. Scania Tanzania Ltd"
                          value={quote1Vendor}
                          onChange={(e) => setQuote1Vendor(e.target.value)}
                          className="h-8 text-xs bg-background mt-1"
                        />
                      </div>
                      <div>
                        <Label className="text-[10px] text-muted-foreground">Quoted Amount (TZS)</Label>
                        <Input
                          type="number"
                          placeholder="e.g. 3850000"
                          value={quote1Amount}
                          onChange={(e) => setQuote1Amount(e.target.value)}
                          className="h-8 text-xs bg-background mt-1"
                        />
                      </div>
                      <div>
                        <Label className="text-[10px] text-muted-foreground">Delivery Days</Label>
                        <Input
                          type="number"
                          placeholder="e.g. 3"
                          value={quote1Days}
                          onChange={(e) => setQuote1Days(e.target.value)}
                          className="h-8 text-xs bg-background mt-1"
                        />
                      </div>
                    </div>

                    {/* Bid 2 */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 p-2 rounded-lg border border-border bg-background">
                      <div>
                        <Label className="text-[10px] font-medium text-foreground">
                          Vendor 2 (Alternative Quote)
                        </Label>
                        <Input
                          placeholder="e.g. Commercial Motors Dar"
                          value={quote2Vendor}
                          onChange={(e) => setQuote2Vendor(e.target.value)}
                          className="h-8 text-xs bg-background mt-1"
                        />
                      </div>
                      <div>
                        <Label className="text-[10px] text-muted-foreground">Quoted Amount (TZS)</Label>
                        <Input
                          type="number"
                          placeholder="e.g. 4200000"
                          value={quote2Amount}
                          onChange={(e) => setQuote2Amount(e.target.value)}
                          className="h-8 text-xs bg-background mt-1"
                        />
                      </div>
                      <div>
                        <Label className="text-[10px] text-muted-foreground">Delivery Days</Label>
                        <Input
                          type="number"
                          placeholder="e.g. 5"
                          value={quote2Days}
                          onChange={(e) => setQuote2Days(e.target.value)}
                          className="h-8 text-xs bg-background mt-1"
                        />
                      </div>
                    </div>

                    {/* Bid 3 */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 p-2 rounded-lg border border-border bg-background">
                      <div>
                        <Label className="text-[10px] font-medium text-foreground">
                          Vendor 3 (Alternative Quote)
                        </Label>
                        <Input
                          placeholder="e.g. Heavy Diesel Spares Ltd"
                          value={quote3Vendor}
                          onChange={(e) => setQuote3Vendor(e.target.value)}
                          className="h-8 text-xs bg-background mt-1"
                        />
                      </div>
                      <div>
                        <Label className="text-[10px] text-muted-foreground">Quoted Amount (TZS)</Label>
                        <Input
                          type="number"
                          placeholder="e.g. 4450000"
                          value={quote3Amount}
                          onChange={(e) => setQuote3Amount(e.target.value)}
                          className="h-8 text-xs bg-background mt-1"
                        />
                      </div>
                      <div>
                        <Label className="text-[10px] text-muted-foreground">Delivery Days</Label>
                        <Input
                          type="number"
                          placeholder="e.g. 7"
                          value={quote3Days}
                          onChange={(e) => setQuote3Days(e.target.value)}
                          className="h-8 text-xs bg-background mt-1"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <DialogFooter className="mt-3">
              <Button variant="outline" onClick={() => setCreateModalOpen(false)}>
                Cancel
              </Button>
              <Button onClick={handleCreateRequest} disabled={creating} className="gap-1.5 text-xs">
                <Send className="h-3.5 w-3.5" /> Submit to Approval Chain
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {/* Fuel Requisition Executive Dossier & Review Modal */}
      <Dialog open={!!selectedFuelDossier} onOpenChange={(v) => !v && setSelectedFuelDossier(null)}>
        <DialogContent className="sm:max-w-xl max-h-[90vh] overflow-y-auto">
          {selectedFuelDossier && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-base">
                  <Fuel className="h-5 w-5 text-primary" />
                  Fuel Requisition Dossier · {selectedFuelDossier.requisition_number}
                </DialogTitle>
              </DialogHeader>
              <div className="space-y-4 text-xs py-1">
                <div className="grid grid-cols-2 gap-3 rounded-xl border border-border bg-muted/30 p-3.5">
                  <div>
                    <span className="text-[10px] uppercase text-muted-foreground block">Truck Plate</span>
                    <span className="font-mono font-bold text-foreground">{selectedFuelDossier.truck_registration}</span>
                  </div>
                  <div>
                    <span className="text-[10px] uppercase text-muted-foreground block">Driver</span>
                    <span className="font-semibold text-foreground">{selectedFuelDossier.driver_name}</span>
                  </div>
                  <div>
                    <span className="text-[10px] uppercase text-muted-foreground block">Filling Company / Station</span>
                    <span className="font-semibold text-foreground">{selectedFuelDossier.filling_station}</span>
                  </div>
                  <div>
                    <span className="text-[10px] uppercase text-muted-foreground block">Fuel Quantity &amp; Total</span>
                    <span className="font-mono font-bold text-primary">
                      {formatNumber(selectedFuelDossier.actual_litres ?? selectedFuelDossier.requested_litres)} L ·{" "}
                      {selectedFuelDossier.currency}{" "}
                      {formatNumber(selectedFuelDossier.actual_amount ?? selectedFuelDossier.requested_amount)}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] uppercase text-muted-foreground block">Requested By</span>
                    <span className="font-medium text-foreground">
                      {selectedFuelDossier.created_by_name || "Operations"} ({formatDate(selectedFuelDossier.submitted_at || selectedFuelDossier.created_at)})
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] uppercase text-muted-foreground block">Trip / Transaction Control</span>
                    <span className="font-mono text-foreground">
                      {selectedFuelDossier.transaction_id || selectedFuelDossier.requested_trip_ref || "Pending Trip Allocation"}
                    </span>
                  </div>
                </div>

                {selectedFuelDossier.remarks && (
                  <div className="rounded-lg border border-border bg-card p-3">
                    <span className="text-[10px] uppercase text-muted-foreground block mb-1">Operational Remarks</span>
                    <p className="text-foreground">{selectedFuelDossier.remarks}</p>
                  </div>
                )}

                {selectedFuelDossier.audit_trail && selectedFuelDossier.audit_trail.length > 0 && (
                  <div className="space-y-1.5">
                    <h4 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                      Audit Trail ({selectedFuelDossier.audit_trail.length})
                    </h4>
                    <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                      {selectedFuelDossier.audit_trail.map((ev) => (
                        <div
                          key={ev.id}
                          className="rounded-lg border border-border bg-card px-3 py-2 flex items-start justify-between gap-2"
                        >
                          <div>
                            <p className="font-semibold text-foreground">{ev.label}</p>
                            {ev.note && <p className="text-[11px] text-muted-foreground">{ev.note}</p>}
                          </div>
                          <div className="text-right text-[10px] text-muted-foreground shrink-0">
                            <p className="font-medium text-foreground">{ev.actor_name}</p>
                            <p>{formatDate(ev.timestamp)}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <DialogFooter className="gap-2 border-t border-border pt-3">
                <Button variant="outline" size="sm" onClick={() => setSelectedFuelDossier(null)}>
                  Close
                </Button>
                {canGenerateAuthorizedPdf(selectedFuelDossier.status) && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="gap-1 border-primary/40 text-primary hover:bg-primary/10 font-semibold"
                    onClick={() => {
                      const target = selectedFuelDossier;
                      setSelectedFuelDossier(null);
                      setFuelPdfTarget(target);
                    }}
                  >
                    <Printer className="h-3.5 w-3.5" /> Print PDF
                  </Button>
                )}
                {selectedFuelDossier.status === "pending_approval" && canApproveFuel && (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-orange-700 border-orange-500/30 hover:bg-orange-500/10 gap-1"
                      onClick={() => {
                        const target = selectedFuelDossier;
                        setSelectedFuelDossier(null);
                        setFuelReviewTarget(target);
                        setFuelReviewMode("returned");
                        setFuelReviewReason("");
                      }}
                    >
                      <RotateCcw className="h-3.5 w-3.5" /> Return
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-rose-600 border-rose-500/30 hover:bg-rose-500/10 gap-1"
                      onClick={() => {
                        const target = selectedFuelDossier;
                        setSelectedFuelDossier(null);
                        setFuelReviewTarget(target);
                        setFuelReviewMode("rejected");
                        setFuelReviewReason("");
                      }}
                    >
                      <X className="h-3.5 w-3.5" /> Reject
                    </Button>
                    <Button
                      size="sm"
                      className="bg-emerald-600 hover:bg-emerald-700 text-white gap-1 font-semibold"
                      onClick={() => {
                        const target = selectedFuelDossier;
                        setSelectedFuelDossier(null);
                        void handleQuickApproveFuel(target);
                      }}
                    >
                      <Check className="h-3.5 w-3.5" /> Approve &amp; Unlock PDF
                    </Button>
                  </>
                )}
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Fuel Requisition Return / Reject Reason Dialog */}
      <Dialog open={!!fuelReviewTarget} onOpenChange={(v) => !v && setFuelReviewTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <Fuel className="h-4 w-4 text-primary" />
              {fuelReviewMode === "returned" ? "Return Fuel Requisition for Correction" : "Reject Fuel Requisition"} · {fuelReviewTarget?.requisition_number}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <p className="text-xs text-muted-foreground">
              Record a clear reason so Operations can review{" "}
              {fuelReviewMode === "returned" ? "and resubmit the corrected fuel request." : "why the fuel request was declined."}
            </p>
            <div className="space-y-1">
              <Label className="text-xs font-semibold">Reason *</Label>
              <Textarea
                rows={3}
                value={fuelReviewReason}
                onChange={(e) => setFuelReviewReason(e.target.value)}
                placeholder="e.g. Requested litres exceed corridor allowance — please verify odometer and resubmit."
                className="text-xs"
              />
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setFuelReviewTarget(null)} disabled={fuelReviewBusy}>
              Cancel
            </Button>
            <Button
              disabled={fuelReviewBusy}
              onClick={() => void handleConfirmFuelRejectOrReturn()}
              className={
                fuelReviewMode === "returned"
                  ? "bg-orange-600 hover:bg-orange-700 text-white"
                  : "bg-rose-600 hover:bg-rose-700 text-white"
              }
            >
              {fuelReviewBusy
                ? "Saving..."
                : fuelReviewMode === "returned"
                ? "Return for Correction"
                : "Confirm Rejection"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Authorized Fuel Order PDF Modal */}
      <FuelOrderPdfDialog
        open={!!fuelPdfTarget}
        onOpenChange={(v) => !v && setFuelPdfTarget(null)}
        requisition={fuelPdfTarget}
        organisation={organisation}
        onMarkDistribution={async (target) => {
          if (!fuelPdfTarget) return;
          const updated = await markAuthorizedPdfDistribution(fuelPdfTarget, target, fuelActor);
          setFuelPdfTarget(updated);
          await loadData();
        }}
      />

      {/* Driver QR Money Request Rejection Modal */}
      <Dialog
        open={!!driverMoneyRejectTarget}
        onOpenChange={(v) => {
          if (!v) {
            setDriverMoneyRejectTarget(null);
            setDriverMoneyRejectReason("");
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <Ban className="h-4 w-4 text-rose-600" />
              Reject Driver Money Request
            </DialogTitle>
          </DialogHeader>
          {driverMoneyRejectTarget && (
            <div className="space-y-3 py-1">
              <div className="rounded-lg border border-border bg-muted/30 p-3 text-xs space-y-1">
                <p className="font-semibold text-foreground">
                  {driverMoneyRejectTarget.request_number} — {driverMoneyRejectTarget.driver_name}
                </p>
                <p className="text-muted-foreground">
                  {driverMoneyRejectTarget.vehicle_plate || driverMoneyRejectTarget.vehicle_name} ·{" "}
                  {driverMoneyRejectTarget.currency === "USD"
                    ? `USD $${Number(driverMoneyRejectTarget.amount).toLocaleString()}`
                    : formatMoney(Number(driverMoneyRejectTarget.amount))}
                </p>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Reason for Rejection *</Label>
                <Textarea
                  rows={3}
                  value={driverMoneyRejectReason}
                  onChange={(e) => setDriverMoneyRejectReason(e.target.value)}
                  placeholder="e.g., Safari float already issued for this trip — please confirm with dispatcher."
                  className="text-xs"
                />
              </div>
            </div>
          )}
          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              onClick={() => setDriverMoneyRejectTarget(null)}
              disabled={!!driverMoneyBusyId}
            >
              Cancel
            </Button>
            <Button
              onClick={() => void handleConfirmRejectDriverMoney()}
              disabled={!!driverMoneyBusyId}
              className="bg-rose-600 hover:bg-rose-700 text-white"
            >
              Confirm Rejection
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Driver QR Money Request Disbursement Modal */}
      <Dialog
        open={!!driverMoneyDisburseTarget}
        onOpenChange={(v) => {
          if (!v) setDriverMoneyDisburseTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <Banknote className="h-4 w-4 text-emerald-600" />
              Disburse Driver Money Request
            </DialogTitle>
          </DialogHeader>
          {driverMoneyDisburseTarget && (
            <div className="space-y-3 py-1">
              <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3 text-xs space-y-1">
                <p className="font-bold text-foreground">
                  {driverMoneyDisburseTarget.request_number} — {driverMoneyDisburseTarget.driver_name}
                </p>
                <p className="text-muted-foreground">
                  Amount:{" "}
                  <strong className="text-emerald-700 dark:text-emerald-400">
                    {driverMoneyDisburseTarget.currency === "USD"
                      ? `USD $${Number(driverMoneyDisburseTarget.amount).toLocaleString()}`
                      : formatMoney(Number(driverMoneyDisburseTarget.amount))}
                  </strong>
                  {" · Pay to: "}
                  <strong className="text-foreground">
                    {driverMoneyDisburseTarget.payment_phone || driverMoneyDisburseTarget.driver_phone}
                  </strong>
                </p>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Disbursement Method</Label>
                <select
                  value={driverMoneyDisburseMethod}
                  onChange={(e) => setDriverMoneyDisburseMethod(e.target.value as DriverMoneyPaymentMethod)}
                  className="h-10 w-full rounded-md border border-input bg-background px-3 text-xs"
                >
                  <option value="mobile_money">Mobile Money (M-Pesa / Mixx / Airtel)</option>
                  <option value="cash">Cash Voucher</option>
                  <option value="bank_transfer">Bank Transfer</option>
                </select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Transaction / Receipt Reference *</Label>
                <Input
                  value={driverMoneyDisburseRef}
                  onChange={(e) => setDriverMoneyDisburseRef(e.target.value)}
                  placeholder="e.g., MPESA-9X72KL8 or CASH-PV-014"
                  className="h-10 text-xs font-mono"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Finance Note (optional)</Label>
                <Textarea
                  rows={2}
                  value={driverMoneyDisburseNote}
                  onChange={(e) => setDriverMoneyDisburseNote(e.target.value)}
                  placeholder="Optional disbursement remarks..."
                  className="text-xs"
                />
              </div>
            </div>
          )}
          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              onClick={() => setDriverMoneyDisburseTarget(null)}
              disabled={!!driverMoneyBusyId}
            >
              Cancel
            </Button>
            <Button
              onClick={() => void handleConfirmDisburseDriverMoney()}
              disabled={!!driverMoneyBusyId}
              className="bg-emerald-600 hover:bg-emerald-700 text-white"
            >
              Confirm &amp; Record Payment
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Management Budget Line-by-Line Payment Review Modal */}
      <BudgetApprovalReviewDialog
        open={!!selectedBudgetBatch}
        onOpenChange={(v) => {
          if (!v) {
            setSelectedBudgetDate(null);
            setBudgetReviewPreset("none");
          }
        }}
        batch={selectedBudgetBatch}
        orgId={orgId}
        organisationName={organisation?.name || "MachineCare Fleet Operations"}
        logoUrl={organisation?.logo_url}
        canApprove={canApproveBudget}
        actor={fuelActor}
        onUpdated={loadData}
        initialPresetAction={budgetReviewPreset}
      />
    </div>
  );
}
