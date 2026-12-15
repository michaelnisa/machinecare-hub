import { useEffect, useMemo, useState } from "react";
import { useSearchParams, useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useUserRole } from "@/hooks/useUserRole";
import { isRouteAllowedForScope } from "@/core/permissions/usePermissions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PageLoader, EmptyState } from "@/components/PageLoader";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import {
  Route,
  Plus,
  Play,
  Square,
  Ban,
  Trash2,
  Loader2,
  Receipt,
  AlertOctagon,
  Search,
  Building2,
  FileText,
  Clock,
  ArrowRight,
  Eye,
  MapPin,
  Truck,
  User,
  HeartHandshake,
  Phone,
  DollarSign,
  Check,
  SlidersHorizontal,
  Info,
  Fuel,
  Wallet,
  Banknote,
  CheckCheck,
  Coins,
  Printer,
  Pencil,
  Container,
  ShieldCheck,
  LayoutGrid,
  List,
  TrendingUp,
  X,
  CreditCard,
  FileDown,
} from "lucide-react";
import { DataPaginationBar, usePagination } from "@/components/ui/data-pagination";
import {
  exportStructuredLongListPdfWithLogo,
  printStructuredLongListHtml,
  printDomElementCleanly,
  type StructuredLongListPdfOptions,
} from "@/lib/longListPdf";
import { CompanyBrandLogo, resolveCompanyLogoUrl } from "@/components/CompanyBrandLogo";
import { TripExpensesListDialog } from "@/components/TripExpensesListDialog";
import {
  CorridorExpenseCatalogDialog,
  type CorridorSelectionPayload,
} from "@/components/CorridorExpenseCatalogDialog";
import { TripReceiptDialog } from "@/components/TripReceiptDialog";
import { QuickFuelDialog } from "@/components/QuickFuelDialog";
import { SearchableVehicleSelect } from "@/components/fleet/SearchableVehicleSelect";
import { SearchableDriverSelect } from "@/components/fleet/SearchableDriverSelect";
import { PaymentTermsInput } from "@/components/fleet/PaymentTermsInput";
import { CustomerSelect } from "@/components/fleet/CustomerSelect";
import {
  isLogistixwareAccount,
  getRegisteredCustomers,
  resolveCompanyContactDetails,
} from "@/services/customerService";
import { RegisterCustomerModal } from "@/components/fleet/RegisterCustomerModal";
import { CreateCrossBorderRouteModal } from "@/components/fleet/CreateCrossBorderRouteModal";
import { createFinanceInvoice } from "@/services/financeService";
import { syncTripFuelAccount } from "@/services/fuelRequisitionService";
import {
  CROSS_BORDER_CORRIDORS,
  getAllCorridors,
  buildCorridorPoshoExpenses,
  getCorridorOptionalExpenses,
  resolveCorridorExpenseAmounts,
  getActiveUsdToTzsRate,
  DEFAULT_USD_TO_TZS_RATE,
  convertUsdToTzs,
  convertTzsToUsd,
  formatDualCurrency,
  formatTripCurrency,
  formatTurnaroundDays,
  type CrossBorderCorridor,
  type CorridorExpenseItem,
} from "@/services/crossBorderCorridors";
import {
  parsePaymentTerms,
  buildPaymentPlanMetadata,
  formatPaymentScheduleSummary,
  formatTermAmount,
  type TripPaymentPlanSnapshot,
} from "@/lib/payment-terms";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { formatDate, formatNumber, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useI18n } from "@/i18n/I18nProvider";
import {
  SAFE_MACHINE_COLUMNS,
  SAFE_DRIVER_COLUMNS,
  parseMachine,
  parseDriver,
  parseCargoMeta,
  type FleetVehicle,
  type FleetDriver,
  type SafariFloatRecord,
  type SafariFloatReceipt,
} from "@/lib/fleet-metadata";

type Machine = FleetVehicle;
type Driver = FleetDriver;

type ExpenseSummary = {
  total: number;
  fines: number;
  receipts: number;
  count: number;
};

export type Trip = {
  id: string;
  machine_id: string;
  driver_id: string | null;
  client_name: string | null;
  client_order_no: string | null;
  purpose: string | null;
  origin: string | null;
  destination: string | null;
  route_notes: string | null;
  cargo_description: string | null;
  is_round_trip: boolean | null;
  roundtrip_hours_est: number | null;
  estimated_return_at: string | null;
  start_odo: number | null;
  end_odo: number | null;
  start_at: string | null;
  end_at: string | null;
  fuel_used_l: number | null;
  cost: number | null;
  status: "planned" | "in_progress" | "completed" | "cancelled";
  corridor_id?: string | null;
  corridor_name?: string | null;
  border_post?: string | null;
  currency?: "USD" | "TZS" | null;
  exchange_rate?: number | null;
  expenses?: any[] | null;
  client_billing_amount?: number | null;
  billing_currency?: "USD" | "TZS" | null;
  payment_terms?: string | null;
  payment_plan?: TripPaymentPlanSnapshot | null;
  tax_percent?: number | null;
  include_statutory_tolls?: boolean | null;
  custom_logo_url?: string | null;
  safari_float?: SafariFloatRecord | null;
  trailer_id?: string | null;
  trailer_number?: string | null;
  seal_number?: string | null;
  container_number?: string | null;
};

const STATUS_CLASS: Record<string, string> = {
  planned: "bg-blue-100 text-blue-700",
  in_progress: "bg-amber-100 text-amber-700",
  completed: "bg-emerald-100 text-emerald-700",
  cancelled: "bg-muted text-muted-foreground",
};

const TABS = ["all", "planned", "in_progress", "completed", "cancelled"] as const;
const TAB_LABELS: Record<(typeof TABS)[number], string> = {
  all: "All",
  planned: "Planned",
  in_progress: "In progress",
  completed: "Completed",
  cancelled: "Cancelled",
};

export function parseTripRecord(raw: any): Trip {
  if (!raw) return {} as Trip;
  let client_name = raw.client_name ?? null;
  let client_order_no = raw.client_order_no ?? null;
  let roundtrip_hours_est = raw.roundtrip_hours_est ?? null;
  let is_round_trip = raw.is_round_trip ?? true;
  let cargo_description = raw.cargo_description ?? null;
  let purpose = raw.purpose ?? null;
  let route_notes = raw.route_notes ?? null;
  let estimated_return_at = raw.estimated_return_at ?? null;
  let corridor_id = raw.corridor_id ?? null;
  let corridor_name = raw.corridor_name ?? null;
  let border_post = raw.border_post ?? null;
  let currency = raw.currency ?? null;
  let exchange_rate = raw.exchange_rate ?? null;
  let expenses = raw.expenses ?? null;
  let client_billing_amount = raw.client_billing_amount ?? null;
  let billing_currency = raw.billing_currency ?? null;
  let payment_terms = raw.payment_terms ?? null;
  let payment_plan = raw.payment_plan ?? null;
  let tax_percent = raw.tax_percent ?? null;
  let include_statutory_tolls = raw.include_statutory_tolls ?? null;
  let custom_logo_url = raw.custom_logo_url ?? null;
  let safari_float = raw.safari_float ?? null;
  let trailer_id = raw.trailer_id ?? null;
  let trailer_number = raw.trailer_number ?? null;
  let seal_number = raw.seal_number ?? null;
  let container_number = raw.container_number ?? null;

  if (raw.cargo_description && typeof raw.cargo_description === "string" && raw.cargo_description.trim().startsWith("{")) {
    const parsed = parseCargoMeta(raw.cargo_description);
    if (parsed) {
      if (parsed.client) client_name = parsed.client;
      if (parsed.order_no) client_order_no = parsed.order_no;
      if (parsed.est_hours != null) roundtrip_hours_est = Number(parsed.est_hours);
      if (parsed.is_round_trip != null) is_round_trip = Boolean(parsed.is_round_trip);
      if (parsed.purpose) purpose = parsed.purpose;
      if (parsed.cargo && typeof parsed.cargo === "string" && !parsed.cargo.trim().startsWith("{")) {
        cargo_description = parsed.cargo;
      } else {
        cargo_description = null;
      }
      if (parsed.route_notes) route_notes = parsed.route_notes;
      if (parsed.estimated_return_at) estimated_return_at = parsed.estimated_return_at;
      if (parsed.corridor_id) corridor_id = parsed.corridor_id;
      if (parsed.corridor_name) corridor_name = parsed.corridor_name;
      if (parsed.border_post) border_post = parsed.border_post;
      if (parsed.currency) currency = parsed.currency;
      if (parsed.exchange_rate != null) exchange_rate = Number(parsed.exchange_rate);
      if (parsed.expenses) expenses = parsed.expenses;
      if (parsed.client_billing_amount != null) client_billing_amount = Number(parsed.client_billing_amount);
      if (parsed.billing_currency) billing_currency = parsed.billing_currency;
      if (parsed.payment_terms) payment_terms = parsed.payment_terms;
      if (parsed.payment_plan) payment_plan = parsed.payment_plan;
      if (parsed.tax_percent != null) tax_percent = Number(parsed.tax_percent);
      if (parsed.include_statutory_tolls != null) include_statutory_tolls = Boolean(parsed.include_statutory_tolls);
      if (parsed.custom_logo_url) custom_logo_url = parsed.custom_logo_url;
      if (parsed.safari_float) safari_float = parsed.safari_float;
      if (parsed.trailer_id) trailer_id = parsed.trailer_id;
      if (parsed.trailer_number) trailer_number = parsed.trailer_number;
      if (parsed.seal_number) seal_number = parsed.seal_number;
      if (parsed.container_number) container_number = parsed.container_number;
    } else {
      cargo_description = null;
    }
  }

  if (typeof cargo_description === "string" && cargo_description.trim().startsWith("{")) {
    cargo_description = null;
  }

  if (client_name) {
    client_name = client_name.replace(/^[,\s]+|[,\s]+$/g, "").trim() || null;
  }
  if (!client_name && raw.purpose && typeof raw.purpose === "string" && raw.purpose.toLowerCase().startsWith("client:")) {
    client_name = raw.purpose.replace(/^client:\s*/i, "").replace(/^[,\s]+|[,\s]+$/g, "").trim() || null;
  }
  if (client_order_no) {
    client_order_no = client_order_no.replace(/^[,\s]+|[,\s]+$/g, "").trim() || null;
  }

  return {
    ...raw,
    raw_cargo_description: raw.cargo_description ?? null,
    client_name,
    client_order_no,
    roundtrip_hours_est,
    is_round_trip,
    cargo_description,
    purpose,
    route_notes,
    estimated_return_at,
    corridor_id,
    corridor_name,
    border_post,
    currency,
    exchange_rate,
    expenses,
    client_billing_amount,
    billing_currency,
    payment_terms,
    payment_plan,
    tax_percent,
    include_statutory_tolls,
    custom_logo_url,
    safari_float,
    trailer_id,
    trailer_number,
    seal_number,
    container_number,
  };
}

function calculateRoundtripDisplay(t: Trip) {
  if (t.status === "completed" && t.start_at && t.end_at) {
    const ms = new Date(t.end_at).getTime() - new Date(t.start_at).getTime();
    if (ms > 0) {
      const days = Math.max(1, Math.round(ms / (24 * 3600 * 1000)));
      return {
        label: `${days} Day${days === 1 ? "" : "s"}`,
        sub: "Actual turnaround",
        isDone: true,
      };
    }
  }

  if (t.status === "in_progress" && t.start_at) {
    const ms = Date.now() - new Date(t.start_at).getTime();
    if (ms > 0) {
      const days = Math.max(1, Math.ceil(ms / (24 * 3600 * 1000)));
      return {
        label: `Day ${days} in transit`,
        sub: t.roundtrip_hours_est ? `Est. ${formatTurnaroundDays(t.roundtrip_hours_est)}` : "In transit",
        isDone: false,
      };
    }
  }

  if (t.roundtrip_hours_est) {
    return {
      label: formatTurnaroundDays(t.roundtrip_hours_est),
      sub: t.is_round_trip !== false ? "Est. roundtrip" : "Est. one-way",
      isDone: false,
    };
  }

  return {
    label: t.is_round_trip !== false ? "Roundtrip" : "One-way",
    sub: "Standard run",
    isDone: false,
  };
}

export default function Trips() {
  const { profile, organisation } = useAuth();
  const { canWrite, isAccountant, isManager, departmentScope } = useUserRole();
  const isFinanceUser = isAccountant || departmentScope === "finance";
  const canEditTrip = canWrite || isFinanceUser || isManager;
  const canDeleteTrip = canWrite && (!isFinanceUser || isManager);
  const { t: i18n } = useI18n();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const preselectVehicleId = searchParams.get("vehicle") || searchParams.get("machine");
  const editTripParamId = searchParams.get("edit");
  const autoOpenNew =
    searchParams.get("new") === "1" ||
    searchParams.get("action") === "new" ||
    Boolean(preselectVehicleId);
  const floatsOnlyParam = searchParams.get("tab") === "floats";

  const [loading, setLoading] = useState(true);
  const [trips, setTrips] = useState<Trip[]>([]);
  const [machines, setMachines] = useState<Machine[]>([]);
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [tab, setTab] = useState<(typeof TABS)[number]>("all");
  const [search, setSearch] = useState("");
  const [viewMode, setViewMode] = useState<"cards" | "table">("cards");
  const [newOpen, setNewOpen] = useState(false);
  const [editingTrip, setEditingTrip] = useState<Trip | null>(null);

  useEffect(() => {
    if (floatsOnlyParam) {
      setTab("in_progress");
    }
  }, [floatsOnlyParam]);

  useEffect(() => {
    if (autoOpenNew && machines.length > 0 && !editTripParamId) {
      setEditingTrip(null);
      setNewOpen(true);
    }
  }, [autoOpenNew, machines.length, editTripParamId]);

  useEffect(() => {
    if (editTripParamId && trips.length > 0) {
      const target = trips.find((tr) => tr.id === editTripParamId);
      if (target) {
        setEditingTrip(target);
        setNewOpen(true);
      }
    }
  }, [editTripParamId, trips]);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [catalogSelection, setCatalogSelection] = useState<{
    payload: CorridorSelectionPayload;
    nonce: number;
  } | null>(null);
  const [registerCustomerOpen, setRegisterCustomerOpen] = useState(false);
  const [, setCustomerVersion] = useState(0);

  useEffect(() => {
    const handleCustUpdate = () => setCustomerVersion((v) => v + 1);
    window.addEventListener("mc_customers_updated", handleCustUpdate);
    return () => window.removeEventListener("mc_customers_updated", handleCustUpdate);
  }, []);
  const [closeTrip, setCloseTrip] = useState<Trip | null>(null);
  const [confirmCancel, setConfirmCancel] = useState<string | null>(null);
  const [confirmDeleteTrip, setConfirmDeleteTrip] = useState<Trip | null>(null);
  const [expenseSummaries, setExpenseSummaries] = useState<Map<string, ExpenseSummary>>(new Map());
  const [expensesTrip, setExpensesTrip] = useState<Trip | null>(null);
  const [detailTrip, setDetailTrip] = useState<Trip | null>(null);
  const [receiptTrip, setReceiptTrip] = useState<Trip | null>(null);
  const [fuelTrip, setFuelTrip] = useState<Trip | null>(null);
  const [surrenderTrip, setSurrenderTrip] = useState<Trip | null>(null);

  const openReceiptById = async (tripId: string) => {
    const existing = trips.find((t) => t.id === tripId);
    if (existing) {
      setReceiptTrip(existing);
      return;
    }
    const { data } = await supabase.from("trips").select("*").eq("id", tripId).maybeSingle();
    if (data) {
      setReceiptTrip(parseTripRecord(data));
    }
  };

  const handleTripSaved = async (createdTripId?: string, wasEdit?: boolean) => {
    await load();
    setEditingTrip(null);
    if (createdTripId && !wasEdit) {
      await openReceiptById(createdTripId);
    }
  };

  const load = async () => {
    if (!profile) return;
    setLoading(true);
    const [{ data: t, error: tErr }, { data: m }, { data: d }, { data: exp }] = await Promise.all([
      supabase.from("trips").select("*").order("created_at", { ascending: false }),
      supabase
        .from("machines")
        .select(SAFE_MACHINE_COLUMNS)
        .order("name"),
      supabase
        .from("drivers")
        .select(SAFE_DRIVER_COLUMNS)
        .eq("status", "active")
        .order("full_name"),
      (supabase as any).from("trip_expenses").select("id, trip_id, expense_type, amount, currency"),
    ]);

    if (tErr) toast.error(tErr.message);
    setTrips((t ?? []).map(parseTripRecord));
    setMachines((m ?? []).map(parseMachine));
    setDrivers((d ?? []).map(parseDriver));

    const expMap = new Map<string, ExpenseSummary>();
    (exp ?? []).forEach((e: any) => {
      const current = expMap.get(e.trip_id) || { total: 0, fines: 0, receipts: 0, count: 0 };
      const isUsd = (e.currency || "").toUpperCase() === "USD";
      const rate = 2600;
      const amtInTzs = isUsd ? (Number(e.amount) || 0) * rate : (Number(e.amount) || 0);
      current.total += amtInTzs;
      current.count += 1;
      if (e.expense_type === "fine") {
        current.fines += amtInTzs;
      } else {
        current.receipts += amtInTzs;
      }
      expMap.set(e.trip_id, current);
    });

    // Also parse expenses from cargo_description JSON metadata if trip_expenses table was not present
    (t ?? []).forEach((tripRaw: any) => {
      if (tripRaw.cargo_description && typeof tripRaw.cargo_description === "string" && tripRaw.cargo_description.trim().startsWith("{")) {
        try {
          const parsed = parseCargoMeta(tripRaw.cargo_description);
          if (parsed && Array.isArray(parsed.expenses) && parsed.expenses.length > 0) {
            const current = expMap.get(tripRaw.id) || { total: 0, fines: 0, receipts: 0, count: 0 };
            if (current.count === 0) {
              const tripRate = Number(parsed.exchange_rate) || 2600;
              parsed.expenses.forEach((e: any) => {
                const isUsd = (e.currency || parsed.currency || "").toUpperCase() === "USD";
                const rawAmt = Number(e.amount ?? e.amountTzs ?? e.amountUsd) || 0;
                const amtInTzs = isUsd ? (Number(e.amountUsd ?? rawAmt) * tripRate) : (Number(e.amountTzs ?? rawAmt));
                current.total += amtInTzs;
                current.count += 1;
                if (e.expense_type === "fine" || e.category === "fine") {
                  current.fines += amtInTzs;
                } else {
                  current.receipts += amtInTzs;
                }
              });
              expMap.set(tripRaw.id, current);
            }
          }
        } catch (_err) {
          // Ignore parse errors on corrupt notes
        }
      }
    });

    setExpenseSummaries(expMap);

    setLoading(false);
  };

  useEffect(() => { load(); }, [profile]);

  const machineMap = useMemo(() => new Map(machines.map((m) => [m.id, m])), [machines]);
  const driverMap = useMemo(() => new Map(drivers.map((d) => [d.id, d])), [drivers]);

  const filtered = useMemo(() => {
    let list = tab === "all" ? trips : trips.filter((t) => t.status === tab);
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter((t) => {
        const vehicle = machineMap.get(t.machine_id);
        const driver = t.driver_id ? driverMap.get(t.driver_id) : null;
        return [
          t.client_name,
          t.client_order_no,
          t.origin,
          t.destination,
          t.purpose,
          t.cargo_description,
          vehicle?.name,
          vehicle?.plate_number,
          t.trailer_number,
          t.seal_number,
          t.container_number,
          vehicle?.trailer_plate,
          driver?.full_name,
        ]
          .filter(Boolean)
          .some((val) => String(val).toLowerCase().includes(q));
      });
    }
    return list;
  }, [trips, tab, search, machineMap, driverMap]);

  const tripMetrics = useMemo(() => {
    let activeCount = 0;
    let plannedCount = 0;
    let completedCount = 0;
    let totalRevenueTzs = 0;
    let totalCostTzs = 0;

    trips.forEach((t) => {
      if (t.status === "in_progress") activeCount += 1;
      else if (t.status === "planned") plannedCount += 1;
      else if (t.status === "completed") completedCount += 1;

      const rate = Number(t.exchange_rate) || DEFAULT_USD_TO_TZS_RATE;
      if (t.client_billing_amount && t.client_billing_amount > 0) {
        const isUsd = (t.billing_currency || t.currency || "").toUpperCase() === "USD";
        totalRevenueTzs += isUsd ? Math.round(t.client_billing_amount * rate) : Number(t.client_billing_amount);
      }
      totalCostTzs += (Number(t.cost) || 0) + (expenseSummaries.get(t.id)?.total || 0);
    });

    return {
      total: trips.length,
      activeCount,
      plannedCount,
      completedCount,
      totalRevenueTzs,
      totalCostTzs,
    };
  }, [trips, expenseSummaries]);

  const vehicleLabel = (machineId: string) => {
    const m = machineMap.get(machineId);
    if (!m) return "—";
    return m.plate_number ? `${m.name} (${m.plate_number})` : m.name;
  };

  const tripsPagination = usePagination(filtered, 25);

  const buildTripsPdfSpec = (): StructuredLongListPdfOptions => {
    let totalCost = 0;
    let totalRev = 0;
    const rows = filtered.map((t, idx) => {
      const m = machineMap.get(t.machine_id);
      const d = t.driver_id ? driverMap.get(t.driver_id) : null;
      const rt = calculateRoundtripDisplay(t);
      const fuelCost = Number(t.cost) || 0;
      const expCost = expenseSummaries.get(t.id)?.total || 0;
      const grandTotal = fuelCost + expCost;
      const rate = Number(t.exchange_rate) || DEFAULT_USD_TO_TZS_RATE;
      const revTzs = t.client_billing_amount
        ? (t.billing_currency || t.currency || "").toUpperCase() === "USD"
          ? Math.round(t.client_billing_amount * rate)
          : Number(t.client_billing_amount)
        : 0;
      totalCost += grandTotal;
      totalRev += revTzs;
      const trailerLabel = t.trailer_number || (m?.has_trailer ? m.trailer_plate : null);
      return {
        cells: {
          idx: idx + 1,
          date: t.start_at ? formatDate(t.start_at) : "-",
          truck: `${vehicleLabel(t.machine_id)}${trailerLabel ? ` / Trl: ${trailerLabel}` : ""}`,
          driver: d ? d.full_name : "Unassigned",
          client: `${t.client_name || "Internal"}${t.client_order_no ? ` (${t.client_order_no})` : ""}`,
          route: `${t.origin || "Origin"} -> ${t.destination || "Destination"}`,
          turnaround: rt.label,
          revenue: revTzs > 0 ? formatMoney(revTzs) : "-",
          cost: grandTotal > 0 ? formatMoney(grandTotal) : "-",
          status: String(t.status || "planned").replace(/_/g, " ").toUpperCase(),
        },
      };
    });

    const todaySlug = new Date().toISOString().slice(0, 10);
    return {
      fileName: `Fleet_Trips_Register_${tab}_${todaySlug}.pdf`,
      orientation: "landscape",
      organisationName: organisation?.name || "MachineCare Fleet Operations",
      logoUrl: resolveCompanyLogoUrl(organisation),
      title: `FLEET TRIPS & DISPATCH REGISTER (${TAB_LABELS[tab].toUpperCase()})`,
      subtitle: search.trim()
        ? `Filtered by "${search.trim()}" · ${filtered.length} trip(s) exported cleanly across pages.`
        : `Complete register of ${filtered.length} fleet trip(s) with repeating headers across pages.`,
      metaLines: [
        { label: "Filter", value: TAB_LABELS[tab] },
        { label: "Total Trips", value: String(filtered.length) },
        { label: "Export Date", value: todaySlug },
      ],
      kpis: [
        { label: "Trips in Register", value: String(filtered.length), sublabel: `${tripMetrics.completedCount} completed`, tone: "blue" },
        { label: "Active In Transit", value: String(tripMetrics.activeCount), sublabel: `${tripMetrics.plannedCount} planned`, tone: "amber" },
        { label: "Contracted Freight", value: formatMoney(totalRev), sublabel: "Filtered trips revenue", tone: "emerald" },
        { label: "Total Fuel & Road Costs", value: formatMoney(totalCost), sublabel: "Fuel + road expenses", tone: "default" },
      ],
      columns: [
        { key: "idx", label: "#", weight: 0.45, align: "center" },
        { key: "date", label: "Start Date", weight: 0.95 },
        { key: "truck", label: "Truck & Trailer", weight: 1.65, bold: true },
        { key: "driver", label: "Driver", weight: 1.25 },
        { key: "client", label: "Client & Order", weight: 1.6 },
        { key: "route", label: "Route", weight: 1.85 },
        { key: "turnaround", label: "Turnaround", weight: 0.9 },
        { key: "revenue", label: "Freight Rev", weight: 1.15, align: "right" },
        { key: "cost", label: "Trip Cost", weight: 1.15, align: "right", bold: true },
        { key: "status", label: "Status", weight: 0.95, align: "center" },
      ],
      rows,
      totalsRow: {
        truck: `TOTALS (${filtered.length} trips)`,
        revenue: formatMoney(totalRev),
        cost: formatMoney(totalCost),
      },
      footerNote: `${organisation?.name || "MachineCare Hub"} · Fleet Trips Register`,
    };
  };

  const handleExportTripsPdf = async () => {
    if (filtered.length === 0) {
      toast.info("No trips to export to PDF.");
      return;
    }
    const { fileName, pageCount } = await exportStructuredLongListPdfWithLogo(buildTripsPdfSpec());
    toast.success(`Downloaded ${fileName} (${filtered.length} trips across ${pageCount} page${pageCount === 1 ? "" : "s"})`);
  };

  const handlePrintTrips = () => {
    if (filtered.length === 0) {
      toast.info("No trips to print.");
      return;
    }
    printStructuredLongListHtml(buildTripsPdfSpec());
  };

  const startTrip = async (trip: Trip) => {
    const m = machineMap.get(trip.machine_id);
    const { error } = await supabase
      .from("trips")
      .update({
        status: "in_progress",
        start_at: new Date().toISOString(),
        start_odo: trip.start_odo ?? m?.current_odometer_km ?? null,
      })
      .eq("id", trip.id);
    if (error) return toast.error(error.message);
    toast.success("Trip started");
    load();
  };

  const cancelTrip = async () => {
    if (!confirmCancel) return;
    const { error } = await supabase.from("trips").update({ status: "cancelled" }).eq("id", confirmCancel);
    if (error) return toast.error(error.message);
    toast.success("Trip cancelled");
    setConfirmCancel(null);
    load();
  };

  const deleteTrip = async () => {
    if (!confirmDeleteTrip) return;
    const tripId = confirmDeleteTrip.id;
    try {
      // 1. Delete associated trip_expenses
      await (supabase as any).from("trip_expenses").delete().eq("trip_id", tripId);

      // 2. Delete trip record
      const { error } = await supabase.from("trips").delete().eq("id", tripId);
      if (error) throw error;

      toast.success("Trip permanently deleted");
      if (detailTrip?.id === tripId) setDetailTrip(null);
      if (receiptTrip?.id === tripId) setReceiptTrip(null);
      setConfirmDeleteTrip(null);
      await load();
    } catch (err: any) {
      toast.error(err.message || "Failed to delete trip");
    }
  };

  if (loading) return <PageLoader />;

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Page Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">{i18n.fleet.tripsTitle}</h1>
          <p className="text-sm text-muted-foreground">{i18n.fleet.tripsSub}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={handlePrintTrips}
            disabled={filtered.length === 0}
            className="gap-1.5 text-xs"
            title="Print multi-page Trips Register"
          >
            <Printer className="h-3.5 w-3.5" /> Print Trips
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={handleExportTripsPdf}
            disabled={filtered.length === 0}
            className="gap-1.5 text-xs border-primary/40 text-primary hover:bg-primary/5 font-semibold"
            title="Download full filtered Trips list as multi-page PDF"
          >
            <FileDown className="h-3.5 w-3.5" /> Export Trips PDF
          </Button>
          <Button
            variant="outline"
            onClick={() => setCatalogOpen(true)}
            className="border-primary/30 text-primary hover:bg-primary/5 shadow-xs"
          >
            Cross-Border Corridors &amp; Rates
          </Button>
          {canEditTrip && (
            <Button
              onClick={() => {
                setEditingTrip(null);
                setCatalogSelection(null);
                setNewOpen(true);
              }}
              className="shadow-sm gap-1.5"
            >
              <Plus className="h-4 w-4" /> {i18n.fleet.newTrip}
            </Button>
          )}
        </div>
      </div>

      {/* Finance Role Notice Banner */}
      {isFinanceUser && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 shrink-0">
              <DollarSign className="h-4 w-4" />
            </div>
            <div>
              <p className="font-semibold text-foreground">Finance &amp; Accounting Trip Editing Enabled</p>
              <p className="text-muted-foreground">
                Click <strong>Edit</strong> or <strong>Expenses</strong> on any trip to add accounting costs (customs, clearing, demurrage, finance fees), update agreed freight rates, or reconcile Safari Float.
              </p>
            </div>
          </div>
          <Button variant="outline" size="sm" onClick={() => navigate("/finance/trips")} className="h-8 text-xs">
            Open Trip P&amp;L Ledger
          </Button>
        </div>
      )}

      {/* Executive KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <div className="rounded-xl border border-border bg-card p-3.5 shadow-2xs">
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span>Total Trips</span>
            <Route className="h-4 w-4 text-primary" />
          </div>
          <div className="mt-1.5 text-2xl font-bold text-foreground">{tripMetrics.total}</div>
          <p className="text-[11px] text-muted-foreground mt-0.5">{tripMetrics.completedCount} completed runs</p>
        </div>

        <div className="rounded-xl border border-amber-500/25 bg-card p-3.5 shadow-2xs">
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span>Active In Transit</span>
            <span className="h-2 w-2 rounded-full bg-amber-500 animate-pulse" />
          </div>
          <div className="mt-1.5 text-2xl font-bold text-amber-600 dark:text-amber-400">{tripMetrics.activeCount}</div>
          <p className="text-[11px] text-muted-foreground mt-0.5">Vehicles currently on road</p>
        </div>

        <div className="rounded-xl border border-blue-500/25 bg-card p-3.5 shadow-2xs">
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span>Planned Dispatch</span>
            <Clock className="h-4 w-4 text-blue-600" />
          </div>
          <div className="mt-1.5 text-2xl font-bold text-blue-600 dark:text-blue-400">{tripMetrics.plannedCount}</div>
          <p className="text-[11px] text-muted-foreground mt-0.5">Scheduled &amp; awaiting departure</p>
        </div>

        <div className="rounded-xl border border-emerald-500/25 bg-card p-3.5 shadow-2xs">
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span>Contracted Freight</span>
            <TrendingUp className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-1.5 text-lg font-bold text-emerald-600 dark:text-emerald-400 font-mono truncate">
            {formatMoney(tripMetrics.totalRevenueTzs)}
          </div>
          <p className="text-[11px] text-muted-foreground mt-0.5">Total agreed client revenue</p>
        </div>

        <div className="rounded-xl border border-border bg-card p-3.5 shadow-2xs col-span-2 sm:col-span-1">
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span>Fuel &amp; Road Costs</span>
            <Receipt className="h-4 w-4 text-primary" />
          </div>
          <div className="mt-1.5 text-lg font-bold text-foreground font-mono truncate">
            {formatMoney(tripMetrics.totalCostTzs)}
          </div>
          <p className="text-[11px] text-muted-foreground mt-0.5">Logged fuel &amp; trip expenses</p>
        </div>
      </div>

      {/* Filters, Search & View Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {TABS.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={cn(
                "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer",
                tab === t
                  ? "border-primary bg-primary text-primary-foreground shadow-2xs"
                  : "border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground",
              )}
            >
              {TAB_LABELS[t]} {t !== "all" && `(${trips.filter((tr) => tr.status === t).length})`}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <div className="relative flex-1 sm:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search client, order, seal, container, vehicle…"
              className="pl-9 h-9 text-xs"
            />
          </div>
          <div className="flex items-center rounded-lg border border-border bg-muted/40 p-0.5">
            <Button
              type="button"
              variant={viewMode === "cards" ? "secondary" : "ghost"}
              size="sm"
              className="h-8 px-2.5 text-xs gap-1.5 cursor-pointer"
              onClick={() => setViewMode("cards")}
            >
              <LayoutGrid className="h-3.5 w-3.5" /> Cards
            </Button>
            <Button
              type="button"
              variant={viewMode === "table" ? "secondary" : "ghost"}
              size="sm"
              className="h-8 px-2.5 text-xs gap-1.5 cursor-pointer"
              onClick={() => setViewMode("table")}
            >
              <List className="h-3.5 w-3.5" /> Table
            </Button>
          </div>
        </div>
      </div>

      {/* Registered Customers Quick Filter */}
      <div className="flex flex-wrap items-center gap-1.5 p-2.5 rounded-xl bg-primary/5 border border-primary/20 text-xs">
        <span className="text-[11px] font-bold text-foreground shrink-0">
          Registered Customers:
        </span>
        <button
          type="button"
          onClick={() => setSearch("")}
          className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors cursor-pointer ${
            !search ? "bg-primary text-primary-foreground font-semibold" : "bg-background hover:bg-muted text-muted-foreground border border-border/60"
          }`}
        >
          All Clients
        </button>
        {getRegisteredCustomers(organisation).map((cust) => {
          const isActive = search.toLowerCase() === cust.name.toLowerCase() || search.toLowerCase() === cust.shortName.toLowerCase();
          return (
            <button
              key={cust.id}
              type="button"
              onClick={() => setSearch(cust.shortName)}
              className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors border cursor-pointer ${
                isActive
                  ? "bg-primary text-primary-foreground border-primary font-semibold shadow-xs"
                  : "bg-background hover:bg-muted text-foreground border-border/60 hover:border-primary/40"
              }`}
              title={cust.name}
            >
              {cust.shortName}
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setRegisterCustomerOpen(true)}
          className="px-2 py-0.5 rounded text-[11px] font-semibold text-primary hover:bg-primary/10 border border-dashed border-primary/40 transition-colors flex items-center gap-1 ml-auto sm:ml-0 cursor-pointer"
        >
          <Plus className="h-3 w-3" />
          <span>Register Customer</span>
        </button>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={<Route className="h-5 w-5" />}
          title="No trips found"
          description="Create a trip to start tracking client delivery orders, seal & container numbers, turnaround days, and financial costs."
        />
      ) : viewMode === "cards" ? (
        <div className="space-y-3.5">
          {tripsPagination.pageItems.map((t) => {
            const m = machineMap.get(t.machine_id);
            const d = t.driver_id ? driverMap.get(t.driver_id) : null;
            const rt = calculateRoundtripDisplay(t);
            const fuelCost = Number(t.cost) || 0;
            const expSummary = expenseSummaries.get(t.id);
            const expCost = expSummary?.total || 0;
            const grandTotal = fuelCost + expCost;
            const rate = Number(t.exchange_rate) || DEFAULT_USD_TO_TZS_RATE;
            const revenueTzs = t.client_billing_amount
              ? ((t.billing_currency || t.currency || "").toUpperCase() === "USD"
                  ? Math.round(t.client_billing_amount * rate)
                  : Number(t.client_billing_amount))
              : 0;
            const trailerLabel = t.trailer_number || (m?.has_trailer ? m.trailer_plate : null);

            return (
              <div
                key={t.id}
                onClick={() => setDetailTrip(t)}
                className="group rounded-2xl border border-border bg-card shadow-2xs hover:shadow-md hover:border-primary/40 transition-all overflow-hidden cursor-pointer"
              >
                {/* Card Top Route & Status Strip */}
                <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 bg-muted/25 border-b border-border/70">
                  <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                    <span className={cn("rounded-full px-2.5 py-0.5 text-[11px] font-bold capitalize", STATUS_CLASS[t.status])}>
                      {String(t?.status || "planned").replace(/_/g, " ")}
                    </span>
                    <div className="flex items-center gap-1.5 text-sm sm:text-base font-bold text-foreground">
                      <MapPin className="h-4 w-4 text-rose-500 shrink-0" />
                      <span>{t.origin || "Origin Depot"}</span>
                      <ArrowRight className="h-4 w-4 text-muted-foreground shrink-0" />
                      <span className="text-primary">{t.destination || "Destination"}</span>
                    </div>
                    {t.corridor_name && (
                      <Badge variant="outline" className="text-[10px] px-2 py-0.5 bg-primary/10 text-primary border-primary/20">
                        {t.corridor_name.split("–")[0]?.trim()}
                      </Badge>
                    )}
                  </div>

                  <div className="flex items-center gap-3 text-xs text-muted-foreground shrink-0">
                    <span className="inline-flex items-center gap-1 font-semibold text-foreground bg-background px-2.5 py-1 rounded-lg border border-border">
                      <Clock className="h-3.5 w-3.5 text-primary" />
                      {rt.label}
                    </span>
                    {t.start_at && (
                      <span className="hidden sm:inline text-xs font-medium">
                        {formatDate(t.start_at)}
                      </span>
                    )}
                  </div>
                </div>

                {/* Card Main 3-Column Operational Grid */}
                <div className="grid gap-4 p-5 md:grid-cols-3 text-xs">
                  {/* Col 1: Vehicle, Trailer & Odometer */}
                  <div className="space-y-2">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                      <Truck className="h-3.5 w-3.5 text-primary" /> Vehicle &amp; Trailer
                    </div>
                    <div>
                      <div className="text-sm font-bold text-foreground">{vehicleLabel(t.machine_id)}</div>
                      {trailerLabel && (
                        <div className="mt-1 inline-flex items-center gap-1 rounded-md bg-primary/10 border border-primary/20 px-2 py-0.5 text-[11px] font-mono font-semibold text-primary">
                          <Container className="h-3 w-3" /> Trailer: {trailerLabel}
                        </div>
                      )}
                    </div>
                    {(t.start_odo != null || t.end_odo != null) && (
                      <div className="text-[11px] text-muted-foreground font-mono">
                        Odometer: {t.start_odo != null ? formatNumber(t.start_odo) : "—"} → {t.end_odo != null ? formatNumber(t.end_odo) : "—"} km
                      </div>
                    )}
                  </div>

                  {/* Col 2: Driver, Seal & Container */}
                  <div className="space-y-2">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                      <User className="h-3.5 w-3.5 text-primary" /> Driver &amp; Cargo Security
                    </div>
                    <div>
                      <div className="text-sm font-semibold text-foreground flex items-center gap-1.5 flex-wrap">
                        <span>{d ? d.full_name : "Unassigned"}</span>
                        {d?.driver_code && (
                          <span className="font-mono text-[10px] font-semibold text-primary bg-primary/10 border border-primary/20 px-1.5 py-0.2 rounded">
                            {d.driver_code}
                          </span>
                        )}
                      </div>
                      {d?.phone && <div className="text-[11px] text-muted-foreground mt-0.5">{d.phone}</div>}
                    </div>
                    {(t.seal_number || t.container_number) && (
                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {t.seal_number && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/10 border border-emerald-500/30 px-2 py-0.5 text-[11px] font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                            <ShieldCheck className="h-3 w-3" /> Seal: {t.seal_number}
                          </span>
                        )}
                        {t.container_number && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-slate-500/10 border border-border px-2 py-0.5 text-[11px] font-mono font-semibold text-foreground">
                            <Container className="h-3 w-3 text-muted-foreground" /> Container: {t.container_number}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Col 3: Client Order & Financials */}
                  <div className="space-y-2">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                      <Building2 className="h-3.5 w-3.5 text-primary" /> Client &amp; Trip Financials
                    </div>
                    <div>
                      <div className="text-sm font-bold text-foreground">
                        {t.client_name || <span className="italic font-normal text-muted-foreground">Internal / Depot Run</span>}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 mt-0.5 text-[11px] text-muted-foreground">
                        {t.client_order_no && <span className="font-mono font-medium text-foreground">Order: {t.client_order_no}</span>}
                        {t.cargo_description && !t.cargo_description.trim().startsWith("{") && (
                          <span className="line-clamp-1 italic">{t.cargo_description}</span>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      {revenueTzs > 0 && (
                        <span className="rounded-md bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 text-[11px] font-mono font-bold text-emerald-700 dark:text-emerald-400">
                          Freight: {t.billing_currency === "USD" ? `$${Number(t.client_billing_amount).toLocaleString()} USD` : formatMoney(revenueTzs)}
                        </span>
                      )}
                      {(t.payment_terms || revenueTzs > 0) && (() => {
                        const pt = parsePaymentTerms(t.payment_terms, {
                          totalAmount: Number(t.client_billing_amount) || 0,
                          currency: (t.billing_currency || t.currency || "USD") === "TZS" ? "TZS" : "USD",
                          startDate: t.start_at,
                          estimatedReturnDate: t.estimated_return_at,
                          estimatedTurnaroundDays: t.roundtrip_hours_est ? Math.round(t.roundtrip_hours_est / 24) : 2,
                        });
                        return (
                          <span
                            title={`${pt.rawTerms} · ${formatPaymentScheduleSummary(pt)}`}
                            className="rounded-md bg-primary/10 border border-primary/25 px-2 py-0.5 text-[11px] font-semibold text-primary inline-flex items-center gap-1"
                          >
                            <CreditCard className="h-3 w-3 shrink-0" />
                            <span>{pt.shortBadge}</span>
                            {pt.totalAmount > 0 && pt.model === "split" && (
                              <span className="font-mono text-[10px] opacity-85">
                                ({formatTermAmount(pt.advanceAmount, pt.currency)} adv)
                              </span>
                            )}
                          </span>
                        );
                      })()}
                      {grandTotal > 0 && (
                        <span className="rounded-md bg-muted border border-border px-2 py-0.5 text-[11px] font-mono font-semibold text-foreground">
                          Costs: {formatMoney(grandTotal)}
                          {expSummary?.count ? ` (${expSummary.count} items)` : ""}
                        </span>
                      )}
                      {t.safari_float && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSurrenderTrip(t);
                          }}
                          className={cn(
                            "rounded-md border px-2 py-0.5 text-[11px] font-medium inline-flex items-center gap-1 hover:underline cursor-pointer",
                            t.safari_float.surrendered
                              ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-400"
                              : "bg-amber-500/10 border-amber-500/30 text-amber-700 dark:text-amber-400"
                          )}
                        >
                          <Wallet className="h-3 w-3" />
                          Float: {formatMoney(t.safari_float.dispatched_amount, t.safari_float.currency)}
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Card Bottom Action Bar — ALL CLEAR WORD LABELS */}
                <div
                  className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 bg-muted/15 border-t border-border/70"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-8 px-2.5 text-xs gap-1.5 font-semibold"
                      onClick={() => setDetailTrip(t)}
                    >
                      <Eye className="h-3.5 w-3.5 text-muted-foreground" />
                      <span>View</span>
                    </Button>

                    {canEditTrip && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-8 px-2.5 text-xs gap-1.5 border-indigo-500/30 text-indigo-700 dark:text-indigo-400 hover:bg-indigo-500/10 font-semibold"
                        onClick={() => {
                          setEditingTrip(t);
                          setNewOpen(true);
                        }}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        <span>Edit</span>
                      </Button>
                    )}

                    <Button
                      variant="outline"
                      size="sm"
                      className="h-8 px-2.5 text-xs gap-1.5 border-primary/30 text-primary hover:bg-primary/10 font-semibold"
                      onClick={() => setReceiptTrip(t)}
                    >
                      <FileText className="h-3.5 w-3.5 text-primary" />
                      <span>Waybill</span>
                    </Button>

                    {isRouteAllowedForScope("/finance/invoices", departmentScope) && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-8 px-2.5 text-xs gap-1.5 font-semibold"
                        onClick={() => navigate(`/finance/invoices?tripId=${t.id}`)}
                      >
                        <Receipt className="h-3.5 w-3.5 text-muted-foreground" />
                        <span>Invoice</span>
                      </Button>
                    )}

                    <Button
                      variant="outline"
                      size="sm"
                      className="h-8 px-2.5 text-xs gap-1.5 border-emerald-500/30 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/10 font-semibold"
                      onClick={() => setFuelTrip(t)}
                    >
                      <Fuel className="h-3.5 w-3.5" />
                      <span>Add Fuel</span>
                    </Button>

                    <Button
                      variant="outline"
                      size="sm"
                      className={cn(
                        "h-8 px-2.5 text-xs gap-1.5 font-semibold",
                        t.safari_float?.surrendered
                          ? "border-emerald-500/30 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/10"
                          : t.safari_float
                          ? "border-amber-500/40 text-amber-700 dark:text-amber-400 hover:bg-amber-500/10"
                          : "text-foreground hover:bg-muted"
                      )}
                      onClick={() => setSurrenderTrip(t)}
                    >
                      <Wallet className="h-3.5 w-3.5" />
                      <span>Safari Float</span>
                    </Button>

                    <Button
                      variant="outline"
                      size="sm"
                      className="h-8 px-2.5 text-xs gap-1.5 font-semibold"
                      onClick={() => setExpensesTrip(t)}
                    >
                      <Coins className="h-3.5 w-3.5 text-primary" />
                      <span>Expenses{expSummary?.count ? ` (${expSummary.count})` : ""}</span>
                    </Button>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {canWrite && t.status === "planned" && (
                      <>
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-8 px-2.5 text-xs gap-1.5 border-emerald-500/40 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/10 font-semibold"
                          onClick={() => startTrip(t)}
                        >
                          <Play className="h-3.5 w-3.5" />
                          <span>Start Trip</span>
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-8 px-2.5 text-xs gap-1.5 border-destructive/30 text-destructive hover:bg-destructive/10 font-semibold"
                          onClick={() => setConfirmCancel(t.id)}
                        >
                          <Ban className="h-3.5 w-3.5" />
                          <span>Cancel</span>
                        </Button>
                      </>
                    )}

                    {canWrite && t.status === "in_progress" && (
                      <>
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-8 px-2.5 text-xs gap-1.5 border-amber-500/40 text-amber-700 dark:text-amber-400 hover:bg-amber-500/10 font-semibold"
                          onClick={() => setCloseTrip(t)}
                        >
                          <Square className="h-3.5 w-3.5" />
                          <span>Close Trip</span>
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-8 px-2.5 text-xs gap-1.5 border-destructive/30 text-destructive hover:bg-destructive/10 font-semibold"
                          onClick={() => setConfirmCancel(t.id)}
                        >
                          <Ban className="h-3.5 w-3.5" />
                          <span>Cancel</span>
                        </Button>
                      </>
                    )}

                    {canDeleteTrip && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-8 px-2.5 text-xs gap-1.5 text-muted-foreground hover:text-destructive hover:bg-destructive/10 font-semibold"
                        onClick={() => setConfirmDeleteTrip(t)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Delete</span>
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
          <DataPaginationBar
            page={tripsPagination.page}
            totalPages={tripsPagination.totalPages}
            pageSize={tripsPagination.pageSize}
            totalItems={tripsPagination.totalItems}
            startIndex={tripsPagination.startIndex}
            endIndex={tripsPagination.endIndex}
            onPageChange={tripsPagination.setPage}
            onPageSizeChange={tripsPagination.setPageSize}
            itemLabel="trips"
          />
        </div>
      ) : (
        <div className="space-y-3">
        <div className="overflow-hidden rounded-xl border border-border bg-card shadow-2xs">
          <div className="overflow-auto max-h-[70vh]">
            <table className="w-full min-w-[1380px] text-sm">
              <thead className="sticky top-0 z-10 text-left text-xs uppercase tracking-wide text-muted-foreground bg-muted shadow-2xs">
                <tr>
                  <th className="px-4 py-3 font-medium">Vehicle &amp; Trailer</th>
                  <th className="px-4 py-3 font-medium">Driver / Seal &amp; Container</th>
                  <th className="px-4 py-3 font-medium">Client Order</th>
                  <th className="px-4 py-3 font-medium">Route</th>
                  <th className="px-4 py-3 font-medium">Turnaround</th>
                  <th className="px-4 py-3 font-medium">Start Date</th>
                  <th className="px-4 py-3 font-medium">Total Cost</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {tripsPagination.pageItems.map((t) => {
                  const m = machineMap.get(t.machine_id);
                  const d = t.driver_id ? driverMap.get(t.driver_id) : null;
                  const rt = calculateRoundtripDisplay(t);
                  const fuelCost = Number(t.cost) || 0;
                  const expCost = expenseSummaries.get(t.id)?.total || 0;
                  const grandTotal = fuelCost + expCost;

                  return (
                    <tr
                      key={t.id}
                      className="border-t border-border hover:bg-muted/30 transition-colors cursor-pointer"
                      onClick={() => setDetailTrip(t)}
                    >
                      <td className="px-4 py-3 font-medium" onClick={(e) => e.stopPropagation()}>
                        <div className="font-semibold text-foreground">{vehicleLabel(t.machine_id)}</div>
                        {(t.trailer_number || (m?.has_trailer && m.trailer_plate)) && (
                          <div className="text-[11px] text-primary font-medium font-mono">
                            Trailer: {t.trailer_number || m?.trailer_plate}
                          </div>
                        )}
                      </td>

                      <td className="px-4 py-3 text-muted-foreground" onClick={(e) => e.stopPropagation()}>
                        <div className="font-medium text-foreground flex items-center gap-1.5 flex-wrap">
                          <span>{d ? d.full_name : "—"}</span>
                          {d?.driver_code && (
                            <span className="font-mono text-[10px] font-semibold text-primary bg-primary/10 border border-primary/20 px-1 py-0.2 rounded">
                              {d.driver_code}
                            </span>
                          )}
                        </div>
                        {d?.phone && <div className="text-xs">{d.phone}</div>}
                        {(t.seal_number || t.container_number) && (
                          <div className="text-[10.5px] font-mono text-foreground mt-0.5 space-x-2">
                            {t.seal_number && <span className="text-emerald-700 dark:text-emerald-400">Seal: {t.seal_number}</span>}
                            {t.container_number && <span>Cntr: {t.container_number}</span>}
                          </div>
                        )}
                      </td>

                      <td className="px-4 py-3">
                        {t.client_name || t.client_order_no ? (
                          <div>
                            <div className="font-semibold text-foreground">
                              {t.client_name || "Client Order"}
                            </div>
                            {t.client_order_no && (
                              <div className="text-xs text-muted-foreground font-mono mt-0.5">
                                Order: {t.client_order_no}
                              </div>
                            )}
                            {t.cargo_description && !t.cargo_description.trim().startsWith("{") && (
                              <div className="text-[11px] text-muted-foreground line-clamp-1 italic">
                                {t.cargo_description}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-muted-foreground text-xs italic">Internal / Depot</span>
                        )}
                      </td>

                      <td className="px-4 py-3 text-muted-foreground">
                        {t.corridor_name && (
                          <Badge variant="outline" className="mb-1 text-[10px] px-1.5 py-0 bg-primary/10 text-primary border-primary/20 w-fit">
                            {t.corridor_name.split("–")[0]?.trim()}
                          </Badge>
                        )}
                        <div className="flex items-center gap-1.5 font-medium text-foreground">
                          <MapPin className="h-3.5 w-3.5 text-rose-500 shrink-0" />
                          <span>{t.origin || "Origin"}</span>
                          <ArrowRight className="h-3 w-3 text-muted-foreground shrink-0" />
                          <span className="text-primary font-bold">{t.destination || "Destination"}</span>
                        </div>
                        {t.purpose && <div className="text-xs text-muted-foreground mt-0.5">{t.purpose}</div>}
                      </td>

                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          <Clock className="h-3.5 w-3.5 text-muted-foreground" />
                          <span className={cn("font-semibold text-xs", rt.isDone ? "text-emerald-600 dark:text-emerald-400" : "text-foreground")}>
                            {rt.label}
                          </span>
                        </div>
                        <div className="text-[10px] text-muted-foreground">{rt.sub}</div>
                      </td>

                      <td className="px-4 py-3 text-muted-foreground text-xs">
                        {t.start_at ? formatDate(t.start_at) : "—"}
                      </td>

                      <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                        {grandTotal > 0 ? (
                          <div>
                            <span className="font-bold text-foreground text-xs">{formatMoney(grandTotal)}</span>
                            <div className="text-[10px] text-muted-foreground font-mono">
                              ≈ ${(grandTotal / 2600).toFixed(2)} USD
                            </div>
                            {expCost > 0 && (
                              <div className="text-[10px] text-primary">
                                Incl. {formatMoney(expCost)} expenses
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-muted-foreground text-xs">—</span>
                        )}
                      </td>

                      <td className="px-4 py-3">
                        <span className={`rounded-md px-2 py-0.5 text-xs font-medium capitalize ${STATUS_CLASS[t.status]}`}>
                          {String(t?.status || "scheduled").replace(/_/g, " ")}
                        </span>
                      </td>

                      <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="flex flex-wrap items-center justify-end gap-1">
                          <Button variant="outline" size="sm" className="h-7 px-2 text-xs font-medium" onClick={() => setDetailTrip(t)}>
                            View
                          </Button>

                          {canEditTrip && (
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-7 px-2 text-xs font-semibold border-indigo-500/30 text-indigo-700 dark:text-indigo-400 hover:bg-indigo-500/10"
                              onClick={() => {
                                setEditingTrip(t);
                                setNewOpen(true);
                              }}
                            >
                              Edit
                            </Button>
                          )}

                          <Button
                            variant="outline"
                            size="sm"
                            className="h-7 px-2 text-xs font-semibold border-primary/30 text-primary hover:bg-primary/10"
                            onClick={() => setReceiptTrip(t)}
                          >
                            Waybill
                          </Button>

                          {isRouteAllowedForScope("/finance/invoices", departmentScope) && (
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-7 px-2 text-xs font-semibold"
                              onClick={() => navigate(`/finance/invoices?tripId=${t.id}`)}
                            >
                              Invoice
                            </Button>
                          )}

                          <Button
                            variant="outline"
                            size="sm"
                            className="h-7 px-2 text-xs font-semibold border-emerald-500/30 text-emerald-600 hover:bg-emerald-500/10"
                            onClick={() => setFuelTrip(t)}
                          >
                            Add Fuel
                          </Button>

                          <Button
                            variant="outline"
                            size="sm"
                            className={cn(
                              "h-7 px-2 text-xs font-semibold",
                              t.safari_float?.surrendered
                                ? "border-emerald-500/30 text-emerald-700"
                                : t.safari_float
                                ? "border-amber-500/40 text-amber-700"
                                : ""
                            )}
                            onClick={() => setSurrenderTrip(t)}
                          >
                            Float
                          </Button>

                          <Button
                            variant="outline"
                            size="sm"
                            className="h-7 px-2 text-xs font-semibold"
                            onClick={() => setExpensesTrip(t)}
                          >
                            Expenses
                          </Button>

                          {canWrite && t.status === "planned" && (
                            <>
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-7 px-2 text-xs font-semibold border-emerald-500/40 text-emerald-700 hover:bg-emerald-500/10"
                                onClick={() => startTrip(t)}
                              >
                                Start
                              </Button>
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-7 px-2 text-xs font-semibold border-destructive/30 text-destructive hover:bg-destructive/10"
                                onClick={() => setConfirmCancel(t.id)}
                              >
                                Cancel
                              </Button>
                            </>
                          )}

                          {canWrite && t.status === "in_progress" && (
                            <>
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-7 px-2 text-xs font-semibold border-amber-500/40 text-amber-700 hover:bg-amber-500/10"
                                onClick={() => setCloseTrip(t)}
                              >
                                Close
                              </Button>
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-7 px-2 text-xs font-semibold border-destructive/30 text-destructive hover:bg-destructive/10"
                                onClick={() => setConfirmCancel(t.id)}
                              >
                                Cancel
                              </Button>
                            </>
                          )}

                          {canDeleteTrip && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 px-2 text-xs font-semibold text-destructive hover:bg-destructive/10"
                              onClick={() => setConfirmDeleteTrip(t)}
                            >
                              Delete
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
          page={tripsPagination.page}
          totalPages={tripsPagination.totalPages}
          pageSize={tripsPagination.pageSize}
          totalItems={tripsPagination.totalItems}
          startIndex={tripsPagination.startIndex}
          endIndex={tripsPagination.endIndex}
          onPageChange={tripsPagination.setPage}
          onPageSizeChange={tripsPagination.setPageSize}
          itemLabel="trips"
        />
        </div>
      )}

      <TripFormDialog
        open={newOpen}
        onOpenChange={(v) => {
          setNewOpen(v);
          if (!v) {
            setEditingTrip(null);
            setCatalogSelection(null);
          }
        }}
        machines={machines}
        drivers={drivers}
        editingTrip={editingTrip}
        isFinanceEditor={isFinanceUser}
        onSaved={handleTripSaved}
        onOpenReceipt={openReceiptById}
        catalogSelection={catalogSelection}
        initialVehicleId={preselectVehicleId}
        onOpenCatalog={() => setCatalogOpen(true)}
      />

      <CorridorExpenseCatalogDialog
        open={catalogOpen}
        onOpenChange={setCatalogOpen}
        onSelectCorridor={(c, details) => {
          const payload: CorridorSelectionPayload = details || { corridor: c };
          setCatalogSelection((prev) => ({
            payload,
            nonce: (prev?.nonce || 0) + 1,
          }));
          if (!newOpen) {
            setNewOpen(true);
          }
        }}
      />

      <CloseTripDialog
        trip={closeTrip}
        onOpenChange={(v) => !v && setCloseTrip(null)}
        onSaved={load}
        expensesSummary={closeTrip ? expenseSummaries.get(closeTrip.id) : undefined}
        onOpenSurrender={(t) => setSurrenderTrip(t)}
      />

      {expensesTrip && (
        <TripExpensesListDialog
          open={!!expensesTrip}
          onOpenChange={(v) => !v && setExpensesTrip(null)}
          tripId={expensesTrip.id}
          machineId={expensesTrip.machine_id}
          machineName={machineMap.get(expensesTrip.machine_id)?.name}
          driverName={driverMap.get(expensesTrip.driver_id ?? "")?.full_name}
          fuelCost={expensesTrip.cost}
          orgId={profile?.organisation_id}
          canManage={canEditTrip}
          onExpenseChanged={load}
        />
      )}

      {detailTrip && (
        <TripDetailDialog
          trip={detailTrip}
          machine={machineMap.get(detailTrip.machine_id)}
          driver={detailTrip.driver_id ? driverMap.get(detailTrip.driver_id) : undefined}
          expenseSummary={expenseSummaries.get(detailTrip.id)}
          open={!!detailTrip}
          onOpenChange={(v) => !v && setDetailTrip(null)}
          onOpenSurrender={(t) => setSurrenderTrip(t)}
          onEdit={canEditTrip ? () => {
            const t = detailTrip;
            setDetailTrip(null);
            setEditingTrip(t);
            setNewOpen(true);
          } : undefined}
          onStart={() => {
            const t = detailTrip;
            setDetailTrip(null);
            startTrip(t);
          }}
          onCloseTrip={() => {
            const t = detailTrip;
            setDetailTrip(null);
            setCloseTrip(t);
          }}
          onOpenReceipt={() => {
            const t = detailTrip;
            setDetailTrip(null);
            setReceiptTrip(t);
          }}
          canManage={canDeleteTrip}
          onDelete={() => {
            const t = detailTrip;
            setDetailTrip(null);
            setConfirmDeleteTrip(t);
          }}
        />
      )}

      {surrenderTrip && (
        <SafariFloatSurrenderDialog
          open={!!surrenderTrip}
          onOpenChange={(v) => !v && setSurrenderTrip(null)}
          trip={surrenderTrip}
          driver={surrenderTrip.driver_id ? driverMap.get(surrenderTrip.driver_id) : undefined}
          onSaved={async () => {
            await load();
            if (detailTrip && detailTrip.id === surrenderTrip.id) {
              const refreshed = (await supabase.from("trips").select("*").eq("id", surrenderTrip.id).maybeSingle()).data;
              if (refreshed) setDetailTrip(parseTripRecord(refreshed));
            }
          }}
        />
      )}

      <TripReceiptDialog
        open={!!receiptTrip}
        onOpenChange={(v) => !v && setReceiptTrip(null)}
        trip={receiptTrip}
        machine={receiptTrip ? machineMap.get(receiptTrip.machine_id) : undefined}
        driver={receiptTrip?.driver_id ? driverMap.get(receiptTrip.driver_id) : undefined}
        org={organisation || (profile as any)?.organisation}
        onPriceUpdated={load}
      />

      <RegisterCustomerModal
        open={registerCustomerOpen}
        onOpenChange={setRegisterCustomerOpen}
        onCustomerRegistered={(cust) => setSearch(cust.shortName)}
      />

      {fuelTrip && (
        <QuickFuelDialog
          open={!!fuelTrip}
          onOpenChange={(v) => !v && setFuelTrip(null)}
          machineId={fuelTrip.machine_id}
          initialTripId={fuelTrip.id}
          onSaved={load}
        />
      )}

      <ConfirmDialog
        open={!!confirmCancel}
        onOpenChange={(v) => !v && setConfirmCancel(null)}
        title="Cancel this trip?"
        description="The trip will be marked as cancelled."
        confirmLabel="Cancel trip"
        onConfirm={async () => { await cancelTrip(); }}
      />

      <ConfirmDialog
        open={!!confirmDeleteTrip}
        onOpenChange={(v) => !v && setConfirmDeleteTrip(null)}
        title="Delete this trip permanently?"
        description={`Are you sure you want to permanently delete this trip (${confirmDeleteTrip?.origin || 'Origin'} → ${confirmDeleteTrip?.destination || 'Destination'}) and all its associated expense records? This action cannot be undone.`}
        confirmLabel="Delete permanently"
        confirmVariant="destructive"
        onConfirm={deleteTrip}
      />
    </div>
  );
}

type NewTripForm = {
  machine_id: string;
  trailer_id: string;
  trailer_number: string;
  driver_id: string;
  seal_number: string;
  container_number: string;
  client_name: string;
  client_order_no: string;
  client_billing_amount: string;
  payment_terms: string;
  tax_percent: string;
  purpose: string;
  origin: string;
  destination: string;
  route_notes: string;
  cargo_description: string;
  is_round_trip: boolean;
  roundtrip_days_est: string;
  start_odo: string;
  start_now: boolean;
  status: "planned" | "in_progress" | "completed" | "cancelled";
  enable_safari_float: boolean;
  safari_float_amount: string;
  safari_float_currency: "TZS" | "USD";
  safari_float_method: "mpesa" | "tigo_pesa" | "airtel_money" | "cash" | "bank_transfer";
  safari_float_ref: string;
  safari_float_notes: string;
  create_invoice: boolean;
};

const EMPTY_NEW_TRIP: NewTripForm = {
  machine_id: "",
  trailer_id: "",
  trailer_number: "",
  driver_id: "",
  seal_number: "",
  container_number: "",
  client_name: "",
  client_order_no: "",
  client_billing_amount: "",
  payment_terms: "Upon Delivery & Offloading",
  tax_percent: "0",
  purpose: "",
  origin: "",
  destination: "",
  route_notes: "",
  cargo_description: "",
  is_round_trip: true,
  roundtrip_days_est: "2",
  start_odo: "",
  start_now: true,
  status: "in_progress",
  enable_safari_float: false,
  safari_float_amount: "",
  safari_float_currency: "TZS",
  safari_float_method: "mpesa",
  safari_float_ref: "",
  safari_float_notes: "",
  create_invoice: true,
};

interface EditableCorridorExpense {
  id: string;
  title: string;
  category: "toll" | "receipt" | "parking" | "fine" | "fuel" | "repair" | "other";
  amountUsd: number;
  amountTzs: number;
  rowCurrency: "USD" | "TZS";
  localCurrency?: string;
  defaultAmountLocal?: number;
  countryStage?: string;
  selected: boolean;
  isRequired: boolean;
  isAutoPosho?: boolean;
  notes?: string;
  isExistingSaved?: boolean;
}

export function TripFormDialog({
  open,
  onOpenChange,
  machines,
  drivers,
  editingTrip,
  isFinanceEditor = false,
  onSaved,
  onOpenReceipt,
  catalogSelection,
  initialVehicleId,
  onOpenCatalog,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  machines: Machine[];
  drivers: Driver[];
  editingTrip?: Trip | null;
  isFinanceEditor?: boolean;
  onSaved: (savedTripId?: string, wasEdit?: boolean) => void;
  onOpenReceipt?: (createdTripId: string) => void;
  catalogSelection?: { payload: CorridorSelectionPayload; nonce: number } | null;
  initialVehicleId?: string | null;
  onOpenCatalog?: () => void;
}) {
  const { profile, user, organisation } = useAuth();
  const isEditing = Boolean(editingTrip?.id);
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState<NewTripForm>(EMPTY_NEW_TRIP);
  const [corridorId, setCorridorId] = useState<string>("custom");
  const [selectedPoshoTzsOption, setSelectedPoshoTzsOption] = useState<number | null>(null);
  const [createRouteOpen, setCreateRouteOpen] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [, setCorridorsVersion] = useState(0);
  const [existingDbExpenses, setExistingDbExpenses] = useState<any[]>([]);

  useEffect(() => {
    const handleCorridorUpdate = () => setCorridorsVersion((v) => v + 1);
    const handleRatesUpdate = () => {
      if (!isEditing) {
        setExchangeRate(getActiveUsdToTzsRate());
      }
    };
    window.addEventListener("mc_corridors_updated", handleCorridorUpdate);
    window.addEventListener("mc_exchange_rates_updated", handleRatesUpdate);
    return () => {
      window.removeEventListener("mc_corridors_updated", handleCorridorUpdate);
      window.removeEventListener("mc_exchange_rates_updated", handleRatesUpdate);
    };
  }, [isEditing]);

  const allCorridors = getAllCorridors();
  const [currencyMode, setCurrencyMode] = useState<"USD" | "TZS">("USD");
  const [exchangeRate, setExchangeRate] = useState<number>(() => getActiveUsdToTzsRate());
  const [expenseItems, setExpenseItems] = useState<EditableCorridorExpense[]>([]);

  const fleetTrailers = useMemo(
    () => machines.filter((m) => String(m.category || "").toLowerCase().includes("trailer")),
    [machines]
  );

  // Initialize form for Create or Edit mode
  useEffect(() => {
    if (!open) return;

    if (editingTrip) {
      const rate = Number(editingTrip.exchange_rate) || DEFAULT_USD_TO_TZS_RATE;
      const curMode: "USD" | "TZS" =
        (editingTrip.billing_currency || editingTrip.currency || "USD").toUpperCase() === "TZS" ? "TZS" : "USD";
      const daysEst = editingTrip.roundtrip_hours_est
        ? String(Math.max(1, Math.round(Number(editingTrip.roundtrip_hours_est) / 24)))
        : "2";
      const matchedTrailer = editingTrip.trailer_id
        ? machines.find((m) => m.id === editingTrip.trailer_id)
        : editingTrip.trailer_number
        ? machines.find(
            (m) =>
              String(m.category || "").toLowerCase().includes("trailer") &&
              (m.plate_number || m.name || "").trim().toLowerCase() ===
                String(editingTrip.trailer_number || "").trim().toLowerCase()
          )
        : null;
      const sf = editingTrip.safari_float;
      setShowAdvanced(true);

      setForm({
        machine_id: editingTrip.machine_id || "",
        trailer_id: matchedTrailer?.id || editingTrip.trailer_id || "",
        trailer_number: matchedTrailer?.plate_number || matchedTrailer?.name || editingTrip.trailer_number || "",
        driver_id: editingTrip.driver_id || "",
        seal_number: editingTrip.seal_number || "",
        container_number: editingTrip.container_number || "",
        client_name: editingTrip.client_name || "",
        client_order_no: editingTrip.client_order_no || "",
        client_billing_amount: editingTrip.client_billing_amount != null ? String(editingTrip.client_billing_amount) : "",
        payment_terms: editingTrip.payment_terms || "Upon Delivery & Offloading",
        tax_percent: editingTrip.tax_percent != null ? String(editingTrip.tax_percent) : "0",
        purpose: editingTrip.purpose || "",
        origin: editingTrip.origin || "",
        destination: editingTrip.destination || "",
        route_notes: editingTrip.route_notes || "",
        cargo_description:
          editingTrip.cargo_description && !editingTrip.cargo_description.trim().startsWith("{")
            ? editingTrip.cargo_description
            : "",
        is_round_trip: editingTrip.is_round_trip !== false,
        roundtrip_days_est: daysEst,
        start_odo: editingTrip.start_odo != null ? String(editingTrip.start_odo) : "",
        start_now: editingTrip.status === "in_progress",
        status: editingTrip.status || "planned",
        enable_safari_float: Boolean(sf && Number(sf.dispatched_amount) > 0),
        safari_float_amount: sf?.dispatched_amount != null ? String(sf.dispatched_amount) : "",
        safari_float_currency: sf?.currency === "USD" ? "USD" : "TZS",
        safari_float_method: sf?.payment_method || "mpesa",
        safari_float_ref: sf?.reference_no || (sf as any)?.payment_ref || "",
        safari_float_notes: sf?.notes || "",
        create_invoice: false,
      });
      setCurrencyMode(curMode);
      setExchangeRate(rate);
      setCorridorId(editingTrip.corridor_id || "custom");
      setExpenseItems([]);

      // Fetch existing persisted trip_expenses so Finance & Fleet Ops see them clearly
      (supabase as any)
        .from("trip_expenses")
        .select("id, title, expense_type, amount, currency, notes, created_at")
        .eq("trip_id", editingTrip.id)
        .order("created_at", { ascending: false })
        .then(({ data }: any) => {
          setExistingDbExpenses(Array.isArray(data) ? data : []);
        })
        .catch(() => setExistingDbExpenses([]));
      return;
    }

    setExistingDbExpenses([]);
    setShowAdvanced(false);
    const initialM = initialVehicleId ? machines.find((x) => x.id === initialVehicleId) : null;
    const linkedTrailerPlate = initialM?.trailer_plate || "";
    const matchedTrailer = linkedTrailerPlate
      ? machines.find(
          (m) =>
            String(m.category || "").toLowerCase().includes("trailer") &&
            (m.plate_number || m.name || "").trim().toLowerCase() === linkedTrailerPlate.trim().toLowerCase()
        )
      : null;
    setForm({
      ...EMPTY_NEW_TRIP,
      machine_id: initialVehicleId || "",
      trailer_id: matchedTrailer?.id || "",
      trailer_number: matchedTrailer ? (matchedTrailer.plate_number || matchedTrailer.name || "") : "",
      start_odo:
        initialM?.current_odometer_km != null
          ? String(initialM.current_odometer_km)
          : initialM?.current_hours != null
          ? String(initialM.current_hours)
          : "",
    });
    const savedRate = getActiveUsdToTzsRate();
    setCurrencyMode("USD");
    setExchangeRate(savedRate);
    setCorridorId("custom");
    setExpenseItems([]);
  }, [open, editingTrip, initialVehicleId, machines]);

  const applyCorridor = (
    c: CrossBorderCorridor,
    rateOverride?: number,
    poshoTzsOverride?: number,
    selectedOptionalIds?: string[]
  ) => {
    const activeRate = rateOverride && rateOverride > 0 ? rateOverride : exchangeRate;
    if (rateOverride && rateOverride > 0) {
      setExchangeRate(rateOverride);
    }
    setCorridorId(c.id);
    const chosenTzs =
      typeof poshoTzsOverride === "number" && poshoTzsOverride > 0
        ? poshoTzsOverride
        : c.driverPosho?.tzsOptions?.[0] ?? c.driverPosho?.tzs ?? null;
    setSelectedPoshoTzsOption(chosenTzs);

    const activePoshoLabel = c.driverPosho
      ? [
          chosenTzs && chosenTzs > 0 ? `TZS ${chosenTzs.toLocaleString()}` : "",
          c.driverPosho.usd && c.driverPosho.usd > 0 ? `$${c.driverPosho.usd.toLocaleString()} USD` : "",
        ]
          .filter(Boolean)
          .join(" + ") || c.driverPosho.label
      : "";

    const estDays = Math.max(1, Math.round(Number(c.estimatedRoundtripHours || 48) / 24));
    if (c.defaultFreightAmount && c.defaultFreightAmount > 0 && c.defaultFreightCurrency) {
      setCurrencyMode((prevCur) => (form.client_billing_amount.trim() ? prevCur : c.defaultFreightCurrency!));
    }
    setForm((prev) => ({
      ...prev,
      origin: c.defaultOrigin,
      destination: c.defaultDestination,
      roundtrip_days_est: String(estDays),
      route_notes: `Via: ${c.borderPost}`,
      purpose: prev.purpose || `Transit Run: ${c.name}`,
      client_billing_amount:
        !prev.client_billing_amount.trim() && c.defaultFreightAmount && c.defaultFreightAmount > 0
          ? String(c.defaultFreightAmount)
          : prev.client_billing_amount,
      safari_float_notes: activePoshoLabel ? `Route Posho: ${activePoshoLabel}` : prev.safari_float_notes,
    }));

    // Always auto-add this route's Driver Posho line(s) + any explicitly ticked optional border fees,
    // while preserving any manual expenses the user already typed!
    const alreadyHasSavedPosho =
      isEditing &&
      existingDbExpenses.some((ex: any) =>
        String(ex.title || "").toLowerCase().includes("posho")
      );

    const poshoRows: EditableCorridorExpense[] = !alreadyHasSavedPosho
      ? buildCorridorPoshoExpenses(
          c,
          activeRate,
          chosenTzs ?? undefined
        ).map((e) => {
          const nativeCur: "USD" | "TZS" = String(e.localCurrency || "TZS").toUpperCase() === "USD" ? "USD" : "TZS";
          return {
            id: `posho_${e.id}`,
            title: e.title,
            category: e.category,
            amountUsd: e.defaultAmountUsd,
            amountTzs: e.defaultAmountTzs,
            rowCurrency: nativeCur,
            localCurrency: nativeCur,
            defaultAmountLocal: e.defaultAmountLocal,
            countryStage: "Driver Posho",
            selected: true,
            isRequired: true,
            isAutoPosho: true,
            notes: e.notes,
          };
        })
      : [];

    const chosenOptionalSet = new Set(selectedOptionalIds || []);
    const optionalRows: EditableCorridorExpense[] =
      chosenOptionalSet.size > 0
        ? getCorridorOptionalExpenses(c)
            .filter((opt) => chosenOptionalSet.has(opt.id))
            .map((opt) => {
              const resolved = resolveCorridorExpenseAmounts(opt, { TZS: activeRate });
              const rowCur: "USD" | "TZS" =
                String(opt.localCurrency || "USD").toUpperCase() === "TZS" ? "TZS" : "USD";
              return {
                id: `opt_${opt.id}`,
                title: opt.title,
                category: opt.category,
                amountUsd: resolved.amountUsd,
                amountTzs: resolved.amountTzs,
                rowCurrency: rowCur,
                localCurrency: opt.localCurrency || rowCur,
                defaultAmountLocal: opt.defaultAmountLocal,
                countryStage: opt.countryStage,
                selected: true,
                isRequired: false,
                isAutoPosho: false,
                notes: opt.notes,
              };
            })
        : [];

    setExpenseItems((prev) => {
      const keptUserExpenses = prev.filter(
        (item) =>
          !item.isAutoPosho &&
          item.countryStage !== "Driver Posho" &&
          !String(item.id || "").startsWith("opt_")
      );
      return [...poshoRows, ...optionalRows, ...keptUserExpenses];
    });
  };

  // Apply corridor selection coming from Cross-Border Corridors & Rates modal IN-PLACE
  // without resetting already-entered Vehicle, Driver, Trailer, Client, or Order fields!
  useEffect(() => {
    if (!open || !catalogSelection?.payload?.corridor) return;
    const { corridor, exchangeRateTzs, selectedPoshoTzs, selectedOptionalExpenseIds } =
      catalogSelection.payload;
    applyCorridor(
      corridor,
      exchangeRateTzs,
      selectedPoshoTzs ?? undefined,
      selectedOptionalExpenseIds
    );
  }, [open, catalogSelection?.nonce]);

  const handleSelectPoshoTier = (tierTzs: number) => {
    if (!selectedCorridor) return;
    setSelectedPoshoTzsOption(tierTzs);
    const activePoshoLabel = [
      `TZS ${tierTzs.toLocaleString()}`,
      selectedCorridor.driverPosho?.usd ? `$${selectedCorridor.driverPosho.usd.toLocaleString()} USD` : "",
    ]
      .filter(Boolean)
      .join(" + ");

    setForm((prev) => ({
      ...prev,
      safari_float_notes: `Route Posho: ${activePoshoLabel}`,
    }));

    const poshoRows: EditableCorridorExpense[] = buildCorridorPoshoExpenses(
      selectedCorridor,
      exchangeRate,
      tierTzs
    ).map((e) => {
      const nativeCur: "USD" | "TZS" = String(e.localCurrency || "TZS").toUpperCase() === "USD" ? "USD" : "TZS";
      return {
        id: `posho_${e.id}`,
        title: e.title,
        category: e.category,
        amountUsd: e.defaultAmountUsd,
        amountTzs: e.defaultAmountTzs,
        rowCurrency: nativeCur,
        localCurrency: nativeCur,
        defaultAmountLocal: e.defaultAmountLocal,
        countryStage: "Driver Posho",
        selected: true,
        isRequired: true,
        isAutoPosho: true,
        notes: e.notes,
      };
    });

    setExpenseItems((prev) => {
      const keptUserExpenses = prev.filter((item) => !item.isAutoPosho && item.countryStage !== "Driver Posho");
      return [...poshoRows, ...keptUserExpenses];
    });
  };

  const handleCorridorChange = (newId: string) => {
    if (newId === "__create_new__") {
      setCreateRouteOpen(true);
      return;
    }
    setCorridorId(newId);
    if (newId === "custom") {
      // Remove auto-added route Posho rows while preserving any manual expenses the user entered
      setExpenseItems((prev) => prev.filter((item) => !item.isAutoPosho && item.countryStage !== "Driver Posho"));
      return;
    }
    const c = allCorridors.find((x) => x.id === newId);
    if (c) {
      applyCorridor(c);
    }
  };

  const handleRateChange = (newRate: number) => {
    setExchangeRate(newRate);
    setExpenseItems((prev) =>
      prev.map((item) => {
        if (item.rowCurrency === "TZS") {
          return {
            ...item,
            amountUsd: convertTzsToUsd(item.amountTzs, newRate),
          };
        }
        return {
          ...item,
          amountTzs: Math.round(item.amountUsd * newRate),
        };
      })
    );
  };

  const toggleExpense = (id: string) => {
    setExpenseItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, selected: !item.selected } : item))
    );
  };

  const updateExpenseTitle = (id: string, title: string) => {
    setExpenseItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, title } : item))
    );
  };

  const updateExpenseCategory = (id: string, category: EditableCorridorExpense["category"]) => {
    setExpenseItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, category } : item))
    );
  };

  const updateExpenseCurrency = (id: string, nextCur: "USD" | "TZS") => {
    setExpenseItems((prev) =>
      prev.map((item) => {
        if (item.id !== id || item.rowCurrency === nextCur) return item;
        // Keep the typed numeric value cleanly in the newly chosen currency and recompute equivalent
        const currentTyped = item.rowCurrency === "USD" ? item.amountUsd : item.amountTzs;
        if (nextCur === "USD") {
          return {
            ...item,
            rowCurrency: "USD",
            localCurrency: "USD",
            amountUsd: currentTyped,
            amountTzs: Math.round(currentTyped * exchangeRate),
          };
        }
        return {
          ...item,
          rowCurrency: "TZS",
          localCurrency: "TZS",
          amountTzs: Math.round(currentTyped),
          amountUsd: convertTzsToUsd(currentTyped, exchangeRate),
        };
      })
    );
  };

  const removeExpenseRow = (id: string) => {
    setExpenseItems((prev) => prev.filter((item) => item.id !== id));
  };

  const updateExpenseAmount = (id: string, val: number) => {
    setExpenseItems((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        if (item.rowCurrency === "USD") {
          return {
            ...item,
            amountUsd: val,
            amountTzs: Math.round(val * exchangeRate),
          };
        }
        return {
          ...item,
          amountTzs: Math.round(val),
          amountUsd: convertTzsToUsd(val, exchangeRate),
        };
      })
    );
  };

  const addCustomExpenseRow = (
    presetTitle?: string,
    presetCategory: EditableCorridorExpense["category"] = "receipt",
    presetAmount?: number,
    presetCurrency: "USD" | "TZS" = "TZS",
    presetNotes?: string
  ) => {
    const customId = `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const amt = Number(presetAmount) || 0;
    setExpenseItems((prev) => [
      ...prev,
      {
        id: customId,
        title: presetTitle || (isFinanceEditor ? "Finance / Clearing Charge" : "Additional Road Expense"),
        category: presetCategory,
        rowCurrency: presetCurrency,
        localCurrency: presetCurrency,
        amountUsd: presetCurrency === "USD" ? amt : convertTzsToUsd(amt, exchangeRate),
        amountTzs: presetCurrency === "USD" ? Math.round(amt * exchangeRate) : Math.round(amt),
        selected: true,
        isRequired: false,
        isAutoPosho: false,
        notes: presetNotes || (isFinanceEditor ? "Added by Finance Department" : "Added by Fleet Operations"),
      },
    ]);
  };

  const selectedCorridor = allCorridors.find((c) => c.id === corridorId);
  const optionalCorridorExpenses = useMemo(
    () => (selectedCorridor ? getCorridorOptionalExpenses(selectedCorridor) : []),
    [selectedCorridor]
  );
  const activeSelectedExpenses = expenseItems.filter((e) => e.selected && (e.amountUsd > 0 || e.amountTzs > 0));
  const totalNewTzs = activeSelectedExpenses.reduce((sum, e) => sum + e.amountTzs, 0);

  const existingExpensesTzs = useMemo(() => {
    return existingDbExpenses.reduce((sum, e) => {
      const isUsd = String(e.currency || "").toUpperCase() === "USD";
      return sum + (isUsd ? Number(e.amount || 0) * exchangeRate : Number(e.amount || 0));
    }, 0);
  }, [existingDbExpenses, exchangeRate]);

  const previewBillingTzs = useMemo(() => {
    const amt = Number(form.client_billing_amount) || 0;
    if (amt <= 0) return 0;
    return currencyMode === "USD" ? Math.round(amt * exchangeRate) : amt;
  }, [form.client_billing_amount, currencyMode, exchangeRate]);

  const previewTotalCostsTzs = Math.round(existingExpensesTzs + totalNewTzs + (Number(editingTrip?.cost) || 0));
  const previewMarginTzs = previewBillingTzs - previewTotalCostsTzs;

  const onMachineChange = (machineId: string) => {
    const m = machines.find((x) => x.id === machineId);
    const linkedPlate = m?.trailer_plate || "";
    const matchedTrailer = linkedPlate
      ? fleetTrailers.find(
          (tr) =>
            (tr.plate_number || tr.name || "").trim().toLowerCase() ===
            linkedPlate.trim().toLowerCase()
        )
      : undefined;
    setForm((prev) => ({
      ...prev,
      machine_id: machineId,
      trailer_id: matchedTrailer?.id || prev.trailer_id,
      trailer_number: matchedTrailer ? (matchedTrailer.plate_number || matchedTrailer.name || "") : prev.trailer_number,
      start_odo: prev.start_odo || (m?.current_odometer_km != null ? String(m.current_odometer_km) : ""),
    }));
  };

  const onTrailerSelect = (trailerId: string) => {
    if (!trailerId) {
      setForm((prev) => ({ ...prev, trailer_id: "", trailer_number: "" }));
      return;
    }
    const tr = fleetTrailers.find((t) => t.id === trailerId);
    const trPlate = tr?.plate_number || tr?.name || "";
    setForm((prev) => ({
      ...prev,
      trailer_id: trailerId,
      trailer_number: trPlate,
    }));
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    if (!form.machine_id) return toast.error("Please pick a vehicle");
    if (!form.destination.trim()) return toast.error("Please enter a destination");
    setSubmitting(true);

    const now = new Date();
    const estDaysNum = Math.max(0, Number(form.roundtrip_days_est) || 0);
    const estHours = estDaysNum > 0 ? estDaysNum * 24 : null;
    let estReturnAt: string | null = editingTrip?.estimated_return_at || null;
    if (estHours && (form.start_now || editingTrip?.start_at)) {
      const baseTime = editingTrip?.start_at ? new Date(editingTrip.start_at).getTime() : now.getTime();
      estReturnAt = new Date(baseTime + estHours * 3600 * 1000).toISOString();
    }

    const cleanNewExpensesPayload = activeSelectedExpenses.map((exp) => {
      const itemCurrency: "USD" | "TZS" = exp.rowCurrency === "USD" ? "USD" : "TZS";
      return {
        id: exp.id,
        title: exp.title.trim() || "Trip Expense",
        category: exp.category,
        amountUsd: exp.amountUsd,
        amountTzs: exp.amountTzs,
        amount: itemCurrency === "USD" ? exp.amountUsd : exp.amountTzs,
        currency: itemCurrency,
        localCurrency: exp.localCurrency || itemCurrency,
        defaultAmountLocal: exp.defaultAmountLocal || null,
        countryStage: exp.countryStage || null,
        notes: exp.notes || null,
      };
    });

    const billingAmountNum = form.client_billing_amount.trim() ? Number(form.client_billing_amount) : null;
    const taxPercentNum = form.tax_percent.trim() ? Number(form.tax_percent) : 0;
    const totalBillingWithTax =
      billingAmountNum && billingAmountNum > 0
        ? billingAmountNum + (billingAmountNum * taxPercentNum) / 100
        : 0;
    const resolvedPaymentTerms = form.payment_terms.trim() || "Upon Delivery & Offloading";
    const paymentPlan = buildPaymentPlanMetadata(resolvedPaymentTerms, {
      totalAmount: totalBillingWithTax,
      currency: currencyMode,
      startDate: editingTrip?.start_at || now,
      estimatedReturnDate: estReturnAt,
      estimatedTurnaroundDays: estDaysNum,
    });

    let safariFloatPayload: SafariFloatRecord | null = editingTrip?.safari_float || null;
    if (form.enable_safari_float && Number(form.safari_float_amount) > 0) {
      const floatAmt = Number(form.safari_float_amount);
      const effectivePoshoTzs = selectedPoshoTzsOption ?? selectedCorridor?.driverPosho?.tzs ?? 0;
      const routePoshoTzs = selectedCorridor?.driverPosho
        ? effectivePoshoTzs + Math.round((selectedCorridor.driverPosho.usd || 0) * exchangeRate)
        : 0;
      const effectivePoshoLabel = selectedCorridor?.driverPosho
        ? [
            effectivePoshoTzs > 0 ? `TZS ${effectivePoshoTzs.toLocaleString()}` : "",
            selectedCorridor.driverPosho.usd ? `$${selectedCorridor.driverPosho.usd.toLocaleString()} USD` : "",
          ]
            .filter(Boolean)
            .join(" + ") || selectedCorridor.driverPosho.label
        : (editingTrip?.safari_float as any)?.posho_route_label;

      safariFloatPayload = {
        ...(editingTrip?.safari_float || {}),
        dispatched_amount: floatAmt,
        currency: form.safari_float_currency,
        payment_method: form.safari_float_method,
        reference_no: form.safari_float_ref.trim() || undefined,
        disbursed_at: editingTrip?.safari_float?.disbursed_at || now.toISOString(),
        driver_id: form.driver_id || null,
        driver_name: drivers.find((d) => d.id === form.driver_id)?.full_name || null,
        posho_amount: routePoshoTzs > 0 ? routePoshoTzs : undefined,
        posho_route_label: effectivePoshoLabel,
        emergency_float: floatAmt,
        notes: form.safari_float_notes.trim() || (effectivePoshoLabel ? `Route Posho: ${effectivePoshoLabel}` : undefined),
        surrendered: editingTrip?.safari_float?.surrendered ?? false,
        surrender_status: editingTrip?.safari_float?.surrender_status ?? "pending",
        receipts: editingTrip?.safari_float?.receipts ?? [],
      } as SafariFloatRecord;
    } else if (!form.enable_safari_float) {
      safariFloatPayload = null;
    }

    // Preserve ALL prior metadata fields on Edit (invoice_id, invoice_number, POD verification, custom logo, expenses)
    const prevMeta: Record<string, any> = editingTrip
      ? parseCargoMeta(
          (editingTrip as any).raw_cargo_description || (editingTrip as any).cargo_description
        ) || {}
      : {};
    const mergedExpensesForMeta = isEditing
      ? [...(Array.isArray(prevMeta.expenses) ? prevMeta.expenses : []), ...cleanNewExpensesPayload]
      : cleanNewExpensesPayload;

    const cargoMeta = {
      ...prevMeta,
      client: form.client_name.trim() || null,
      order_no: form.client_order_no.trim() || null,
      client_billing_amount: billingAmountNum,
      billing_currency: currencyMode,
      payment_terms: resolvedPaymentTerms,
      payment_plan: paymentPlan,
      tax_percent: taxPercentNum,
      include_statutory_tolls: true,
      est_hours: estHours,
      is_round_trip: form.is_round_trip,
      purpose: form.purpose.trim() || null,
      cargo: form.cargo_description.trim() || null,
      route_notes: form.route_notes.trim() || null,
      estimated_return_at: estReturnAt,
      corridor_id: selectedCorridor?.id || null,
      corridor_name: selectedCorridor?.name || null,
      border_post: selectedCorridor?.borderPost || null,
      trailer_id: form.trailer_id || null,
      trailer_number: form.trailer_number.trim() ? form.trailer_number.trim().toUpperCase() : null,
      seal_number: form.seal_number.trim() ? form.seal_number.trim().toUpperCase() : null,
      container_number: form.container_number.trim() ? form.container_number.trim().toUpperCase() : null,
      currency: currencyMode,
      exchange_rate: exchangeRate,
      expenses: mergedExpensesForMeta,
      safari_float: safariFloatPayload,
    };

    const resolvedPurpose =
      form.purpose.trim() ||
      (selectedCorridor ? selectedCorridor.name : null) ||
      (form.client_name.trim() ? `Client: ${form.client_name.trim()}` : null);

    if (isEditing && editingTrip) {
      const updatePayload: any = {
        machine_id: form.machine_id,
        driver_id: form.driver_id || null,
        purpose: resolvedPurpose,
        origin: form.origin.trim() || null,
        destination: form.destination.trim() || null,
        cargo_description: JSON.stringify(cargoMeta),
        start_odo: form.start_odo === "" ? null : Number(form.start_odo),
        status: form.status,
      };
      if (form.status === "in_progress" && !editingTrip.start_at) {
        updatePayload.start_at = now.toISOString();
      }

      const { error: updErr } = await supabase
        .from("trips")
        .update(updatePayload)
        .eq("id", editingTrip.id);

      if (updErr) {
        setSubmitting(false);
        return toast.error(updErr.message);
      }

      if (cleanNewExpensesPayload.length > 0) {
        const expenseInsertRows = cleanNewExpensesPayload.map((exp) => ({
          trip_id: editingTrip.id,
          machine_id: form.machine_id,
          organisation_id: profile.organisation_id,
          driver_id: form.driver_id || null,
          expense_type: exp.category,
          title: exp.title,
          amount: exp.amount,
          currency: exp.currency || currencyMode,
          notes: exp.notes || (isFinanceEditor ? "Added by Finance Department" : "Added during trip edit"),
          occurred_at: now.toISOString(),
          created_by: user?.id ?? null,
        }));
        const { error: expErr } = await (supabase as any)
          .from("trip_expenses")
          .insert(expenseInsertRows);
        if (expErr) {
          console.warn("Trip expense insert error during edit:", expErr);
        }
      }

      setSubmitting(false);
      toast.success(
        cleanNewExpensesPayload.length > 0
          ? `Trip updated with ${cleanNewExpensesPayload.length} new financial expense(s)!`
          : "Trip details updated successfully!"
      );
      onOpenChange(false);
      onSaved(editingTrip.id, true);
      return;
    }

    // CREATE NEW TRIP
    const safePayload: any = {
      organisation_id: profile.organisation_id,
      machine_id: form.machine_id,
      driver_id: form.driver_id || null,
      purpose: resolvedPurpose,
      origin: form.origin.trim() || null,
      destination: form.destination.trim() || null,
      cargo_description: JSON.stringify(cargoMeta),
      start_odo: form.start_odo === "" ? null : Number(form.start_odo),
      status: form.start_now ? "in_progress" : "planned",
      start_at: form.start_now ? now.toISOString() : null,
      created_by: user?.id,
      cost: null,
    };

    const { data: newTrip, error } = await supabase
      .from("trips")
      .insert(safePayload)
      .select("id")
      .single();

    if (error) {
      setSubmitting(false);
      return toast.error(error.message);
    }

    if (newTrip?.id && cleanNewExpensesPayload.length > 0) {
      const expenseInsertRows = cleanNewExpensesPayload.map((exp) => ({
        trip_id: newTrip.id,
        machine_id: form.machine_id,
        organisation_id: profile.organisation_id,
        driver_id: form.driver_id || null,
        expense_type: exp.category,
        title: exp.title,
        amount: exp.amount,
        currency: exp.currency || currencyMode,
        notes: exp.notes
          ? `${exp.notes}${selectedCorridor ? ` · [${selectedCorridor.name}]` : ""}`
          : selectedCorridor
          ? `[${selectedCorridor.name}]`
          : null,
        occurred_at: now.toISOString(),
        created_by: user?.id ?? null,
      }));

      const { error: expErr } = await (supabase as any)
        .from("trip_expenses")
        .insert(expenseInsertRows);

      if (expErr) {
        console.warn("Direct trip_expenses insert error (safely retained in trip dossier):", expErr);
      }
    }

    if (form.start_now && safePayload.start_odo != null) {
      await supabase
        .from("machines")
        .update({
          current_odometer_km: safePayload.start_odo,
          current_hours: safePayload.start_odo,
        })
        .eq("id", form.machine_id);
    }

    let createdInvoiceId: string | undefined;
    if (newTrip?.id && form.create_invoice && form.client_name.trim() && billingAmountNum && billingAmountNum > 0) {
      try {
        const amountInTzs = currencyMode === "USD"
          ? Math.round(billingAmountNum * exchangeRate)
          : billingAmountNum;
        const totalInTzsWithTax = Math.round(amountInTzs + (amountInTzs * taxPercentNum) / 100);
        const invoiceSchedule = parsePaymentTerms(resolvedPaymentTerms, {
          totalAmount: totalInTzsWithTax,
          currency: "TZS",
          startDate: now,
          estimatedReturnDate: estReturnAt,
          estimatedTurnaroundDays: estDaysNum,
        });

        const invRes = await createFinanceInvoice(profile.organisation_id, {
          client_name: form.client_name.trim(),
          trip_id: newTrip.id,
          machine_id: form.machine_id,
          due_date: invoiceSchedule.dueDate,
          tax_rate_percent: taxPercentNum,
          notes: `Auto-generated commercial freight invoice for Trip dispatch.\nOrigin: ${form.origin || "N/A"} ➔ Destination: ${form.destination || "N/A"}\nClient Order: ${form.client_order_no || "N/A"}${form.container_number ? `\nContainer No: ${form.container_number.toUpperCase()}` : ""}${form.seal_number ? `\nSeal No: ${form.seal_number.toUpperCase()}` : ""}\nPayment Terms: ${resolvedPaymentTerms}\nPayment Schedule: ${formatPaymentScheduleSummary(invoiceSchedule, "TZS")}${currencyMode === "USD" ? `\nOriginal Freight Value: $${billingAmountNum.toLocaleString()} USD (Exch. Rate: ${exchangeRate} TZS/USD)` : ""}`,
          items: [
            {
              description: `Freight Carriage Services: ${form.origin || "Origin"} ➔ ${form.destination || "Destination"}${form.cargo_description ? ` (${form.cargo_description})` : ""}`,
              quantity: 1,
              unit_price: amountInTzs,
            },
          ],
        });

        if (invRes.success && invRes.invoice?.id) {
          createdInvoiceId = invRes.invoice.id;
          // Link created invoice metadata back onto the trip so Finance Trips & Unbilled Queue stay 100% synced
          await supabase
            .from("trips")
            .update({
              cargo_description: JSON.stringify({
                ...cargoMeta,
                invoice_id: invRes.invoice.id,
                invoice_number: invRes.invoice.invoice_number,
              }),
            })
            .eq("id", newTrip.id);
        }
      } catch (invErr) {
        console.warn("Auto-invoice creation error:", invErr);
      }
    }

    setSubmitting(false);
    toast.success(
      form.start_now
        ? `Trip dispatched${cleanNewExpensesPayload.length ? ` with ${cleanNewExpensesPayload.length} expenses` : ""}${createdInvoiceId ? " & commercial invoice generated" : ""}!`
        : `Trip scheduled${cleanNewExpensesPayload.length ? ` with ${cleanNewExpensesPayload.length} expenses` : ""}${createdInvoiceId ? " & commercial invoice generated" : ""}!`,
      {
        action: {
          label: "View Waybill",
          onClick: () => {
            if (newTrip?.id) onOpenReceipt?.(newTrip.id);
          },
        },
      }
    );
    onOpenChange(false);
    onSaved(newTrip?.id, false);
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl p-0 gap-0">
          <DialogHeader className="px-5 py-3.5 border-b border-border bg-card sticky top-0 z-10">
            <div className="flex items-center justify-between gap-2 pr-6">
              <div>
                <DialogTitle className="flex items-center gap-2 text-base sm:text-lg font-bold">
                  {isEditing ? (
                    <Pencil className="h-4 w-4 text-primary" />
                  ) : (
                    <Route className="h-5 w-5 text-primary" />
                  )}
                  {isEditing ? "Edit Trip & Financials" : "New Trip"}
                </DialogTitle>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {isEditing
                    ? "Update dispatch details, freight rate, or add expenses."
                    : "Pick vehicle, driver, route preset, and client — route Posho is added automatically."}
                </p>
              </div>
              {isFinanceEditor && (
                <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 text-[11px] font-semibold">
                  Finance Access
                </Badge>
              )}
            </div>
          </DialogHeader>

          <form onSubmit={submit} className="p-5 space-y-4">
            {isFinanceEditor && isEditing && (
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 px-3.5 py-2.5 text-xs text-emerald-900 dark:text-emerald-200 flex items-center gap-2">
                <DollarSign className="h-4 w-4 text-emerald-600 shrink-0" />
                <span>
                  <strong>Finance Editing:</strong> Update freight price, currency, VAT, or add accounting/clearing expenses below.
                </span>
              </div>
            )}

            {/* SECTION 1: VEHICLE, TRAILER, DRIVER & SEAL/CONTAINER */}
            <div className="rounded-xl border border-border bg-card p-4 space-y-3">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">
                <Truck className="h-3.5 w-3.5 text-primary" />
                <span>1. Fleet, Driver &amp; Container</span>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label className="text-xs font-semibold">Vehicle *</Label>
                  <SearchableVehicleSelect
                    vehicles={machines}
                    value={form.machine_id ?? ""}
                    onChange={onMachineChange}
                    placeholder="Select truck / plate..."
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs font-semibold">Trailer (Optional)</Label>
                    {(form.trailer_id || form.trailer_number) && (
                      <button
                        type="button"
                        onClick={() => setForm({ ...form, trailer_id: "", trailer_number: "" })}
                        className="text-[11px] text-muted-foreground hover:text-destructive underline cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  {fleetTrailers.length > 0 ? (
                    <SearchableVehicleSelect
                      vehicles={fleetTrailers}
                      value={form.trailer_id ?? ""}
                      onChange={onTrailerSelect}
                      placeholder="Select trailer (optional)..."
                    />
                  ) : (
                    <a
                      href="/fleet/vehicles?tab=trailers"
                      className="h-10 rounded-md border border-dashed border-border bg-muted/20 px-3 text-xs text-primary font-medium flex items-center justify-between hover:bg-muted/40"
                    >
                      <span>No trailers registered</span>
                      <span>Add / Import →</span>
                    </a>
                  )}
                </div>

                <div className="space-y-1 sm:col-span-2">
                  <Label className="text-xs font-semibold">Assigned Driver</Label>
                  <SearchableDriverSelect
                    drivers={drivers}
                    value={form.driver_id ?? ""}
                    onChange={(v) => setForm({ ...form, driver_id: v })}
                    placeholder="Select assigned driver..."
                  />
                </div>

                <div className="space-y-1">
                  <Label htmlFor="trip_seal_number" className="text-xs font-semibold flex items-center gap-1">
                    <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" /> Seal Number
                  </Label>
                  <Input
                    id="trip_seal_number"
                    value={form.seal_number}
                    onChange={(e) => setForm({ ...form, seal_number: e.target.value.toUpperCase() })}
                    placeholder="e.g. SL-884920"
                    className="h-9 text-xs font-mono uppercase"
                  />
                </div>

                <div className="space-y-1">
                  <Label htmlFor="trip_container_number" className="text-xs font-semibold flex items-center gap-1">
                    <Container className="h-3.5 w-3.5 text-primary" /> Container Number
                  </Label>
                  <Input
                    id="trip_container_number"
                    value={form.container_number}
                    onChange={(e) => setForm({ ...form, container_number: e.target.value.toUpperCase() })}
                    placeholder="e.g. MSKU 904821-0"
                    className="h-9 text-xs font-mono uppercase"
                  />
                </div>
              </div>
            </div>

            {/* SECTION 2: ROUTE PRESET, TURNAROUND & CLIENT BILLING */}
            <div className="rounded-xl border border-border bg-card p-4 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  <MapPin className="h-3.5 w-3.5 text-primary" />
                  <span>2. Route &amp; Client</span>
                </div>
                <div className="flex items-center gap-2 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setCreateRouteOpen(true)}
                    className="text-primary hover:underline font-semibold flex items-center gap-0.5 cursor-pointer"
                  >
                    <Plus className="h-3 w-3" /> New Route
                  </button>
                  {onOpenCatalog && (
                    <>
                      <span className="text-muted-foreground/50">·</span>
                      <button
                        type="button"
                        onClick={onOpenCatalog}
                        className="text-primary hover:underline font-semibold cursor-pointer"
                      >
                        Routes &amp; Rates
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-6">
                {/* Corridor / Route Preset */}
                <div className="space-y-1 sm:col-span-6">
                  <Label className="text-xs font-semibold">Route / Corridor Preset (Auto-sets Route &amp; Posho Expense)</Label>
                  <Select value={corridorId} onValueChange={handleCorridorChange}>
                    <SelectTrigger className="bg-background h-9 text-xs font-medium">
                      <SelectValue placeholder="Choose route preset..." />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="custom">Custom Route (Enter manually)</SelectItem>
                      {allCorridors.map((c) => (
                        <SelectItem key={c.id} value={c.id}>
                          {c.name} {c.driverPosho ? `— Posho: ${c.driverPosho.label}` : ""}
                        </SelectItem>
                      ))}
                      <SelectItem value="__create_new__" className="text-xs text-primary font-bold border-t border-border mt-1">
                        + Create New Route...
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  {selectedCorridor && (
                    <div className="rounded-lg bg-primary/5 border border-primary/20 px-3 py-2 text-[11px] space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-muted-foreground">
                          Pass: <strong className="text-foreground">{selectedCorridor.borderPost}</strong>
                        </span>
                        {selectedCorridor.driverPosho && (
                          <span className="font-bold text-emerald-700 dark:text-emerald-400">
                            Route Posho:{" "}
                            {selectedCorridor.driverPosho.tzsOptions?.length
                              ? [
                                  `TZS ${(selectedPoshoTzsOption ?? selectedCorridor.driverPosho.tzs).toLocaleString()}`,
                                  selectedCorridor.driverPosho.usd ? `$${selectedCorridor.driverPosho.usd.toLocaleString()} USD` : "",
                                ]
                                  .filter(Boolean)
                                  .join(" + ")
                              : selectedCorridor.driverPosho.label}{" "}
                            (auto-added to Expenses)
                          </span>
                        )}
                      </div>
                      {selectedCorridor.driverPosho?.tzsOptions &&
                        selectedCorridor.driverPosho.tzsOptions.length > 1 && (
                          <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-primary/15">
                            <span className="text-[10.5px] font-semibold text-muted-foreground">
                              Select Local Posho Tier:
                            </span>
                            {selectedCorridor.driverPosho.tzsOptions.map((opt) => {
                              const active = (selectedPoshoTzsOption ?? selectedCorridor.driverPosho!.tzs) === opt;
                              return (
                                <button
                                  key={opt}
                                  type="button"
                                  onClick={() => handleSelectPoshoTier(opt)}
                                  className={`px-2 py-0.5 rounded-md border text-[10.5px] font-bold transition-colors ${
                                    active
                                      ? "bg-emerald-600 text-white border-emerald-600"
                                      : "bg-background text-foreground border-border hover:border-emerald-500/50"
                                  }`}
                                >
                                  TZS {opt.toLocaleString()}
                                  {selectedCorridor.driverPosho?.usd
                                    ? ` + $${selectedCorridor.driverPosho.usd.toLocaleString()} USD`
                                    : ""}
                                </button>
                              );
                            })}
                          </div>
                        )}
                    </div>
                  )}
                </div>

                {/* Origin, Destination, Turnaround (Days only) */}
                <div className="space-y-1 sm:col-span-2">
                  <Label className="text-xs font-semibold">Origin *</Label>
                  <Input
                    value={form.origin}
                    onChange={(e) => setForm({ ...form, origin: e.target.value })}
                    placeholder="Dar es Salaam"
                    className="h-9 text-xs"
                  />
                </div>

                <div className="space-y-1 sm:col-span-2">
                  <Label className="text-xs font-bold text-primary">Destination *</Label>
                  <Input
                    value={form.destination}
                    onChange={(e) => setForm({ ...form, destination: e.target.value })}
                    placeholder="e.g. Lubumbashi, Congo"
                    className="h-9 text-xs border-primary/40"
                  />
                </div>

                <div className="space-y-1 sm:col-span-2">
                  <Label className="text-xs font-semibold">Turnaround (Days)</Label>
                  <div className="relative">
                    <Input
                      type="number"
                      min={1}
                      value={form.roundtrip_days_est}
                      onChange={(e) => setForm({ ...form, roundtrip_days_est: e.target.value })}
                      className="h-9 pr-12 text-xs font-semibold"
                      placeholder="4"
                    />
                    <span className="absolute right-2.5 top-2.5 text-[11px] text-muted-foreground pointer-events-none">
                      Days
                    </span>
                  </div>
                </div>

                {/* Client Select */}
                <div className="space-y-1 sm:col-span-6 pt-1 border-t border-border/60">
                  <Label className="text-xs font-semibold">Client *</Label>
                  <CustomerSelect
                    value={form.client_name}
                    onChange={(name) => setForm((prev) => ({ ...prev, client_name: name }))}
                    organisation={organisation}
                    placeholder="Select client or type custom name..."
                    onAutoFillCargo={(suggestedCargo, suggestedTerms) => {
                      setForm((prev) => ({
                        ...prev,
                        cargo_description: prev.cargo_description || suggestedCargo,
                        payment_terms:
                          !prev.payment_terms || prev.payment_terms === "Upon Delivery & Offloading"
                            ? suggestedTerms || prev.payment_terms || "Upon Delivery & Offloading"
                            : prev.payment_terms,
                      }));
                    }}
                  />
                </div>

                <div className="space-y-1 sm:col-span-2">
                  <Label className="text-xs">Order / DO No.</Label>
                  <Input
                    value={form.client_order_no}
                    onChange={(e) => setForm({ ...form, client_order_no: e.target.value })}
                    placeholder="e.g. DO-9021"
                    className="h-9 text-xs font-mono"
                  />
                </div>

                <div className="space-y-1 sm:col-span-2">
                  <Label className="text-xs">Cargo</Label>
                  <Input
                    value={form.cargo_description}
                    onChange={(e) => setForm({ ...form, cargo_description: e.target.value })}
                    placeholder="e.g. Container / Diesel"
                    className="h-9 text-xs"
                  />
                </div>

                {/* Freight Price + Currency Toggle */}
                <div className="space-y-1 sm:col-span-2">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs font-bold">Freight Price</Label>
                    <div className="flex rounded bg-muted p-0.5 text-[10px]">
                      <button
                        type="button"
                        onClick={() => setCurrencyMode("USD")}
                        className={`px-1.5 py-0.5 rounded font-semibold cursor-pointer ${
                          currencyMode === "USD" ? "bg-primary text-primary-foreground" : "text-muted-foreground"
                        }`}
                      >
                        USD
                      </button>
                      <button
                        type="button"
                        onClick={() => setCurrencyMode("TZS")}
                        className={`px-1.5 py-0.5 rounded font-semibold cursor-pointer ${
                          currencyMode === "TZS" ? "bg-primary text-primary-foreground" : "text-muted-foreground"
                        }`}
                      >
                        TZS
                      </button>
                    </div>
                  </div>
                  <Input
                    type="number"
                    step="any"
                    value={form.client_billing_amount}
                    onChange={(e) => setForm({ ...form, client_billing_amount: e.target.value })}
                    placeholder={currencyMode === "USD" ? "e.g. 2800" : "e.g. 7200000"}
                    className="h-9 text-xs font-mono font-bold"
                  />
                </div>

                {/* Payment Terms Model — Directly Visible & Live-Calculated for Fleet Ops & Finance */}
                <div className="sm:col-span-6 pt-2 border-t border-border/60">
                  <PaymentTermsInput
                    label="Payment Terms Model (Synced to Fleet Operations, Waybill & Finance Invoice)"
                    value={form.payment_terms}
                    onChange={(val) => setForm({ ...form, payment_terms: val })}
                    freightAmount={
                      (Number(form.client_billing_amount) || 0) *
                      (1 + (Number(form.tax_percent) || 0) / 100)
                    }
                    currency={currencyMode}
                    exchangeRate={exchangeRate}
                    startDate={editingTrip?.start_at || undefined}
                    estimatedDays={Math.max(1, Number(form.roundtrip_days_est) || 2)}
                    showSchedulePreview={true}
                  />
                </div>
              </div>

              {/* Clean Expandable More Options */}
              <div className="pt-1 border-t border-border/60">
                <button
                  type="button"
                  onClick={() => setShowAdvanced((v) => !v)}
                  className="text-[11px] font-semibold text-muted-foreground hover:text-primary flex items-center gap-1 cursor-pointer"
                >
                  <SlidersHorizontal className="h-3 w-3" />
                  <span>{showAdvanced ? "Hide extra dispatch & billing options" : "More options (Odometer, VAT, Exchange Rate, Route Notes)"}</span>
                </button>

                {showAdvanced && (
                  <div className="grid gap-3 sm:grid-cols-3 pt-3">
                    <div className="space-y-1">
                      <Label className="text-xs">Start Odometer (km)</Label>
                      <Input
                        type="number"
                        min={0}
                        value={form.start_odo}
                        onChange={(e) => setForm({ ...form, start_odo: e.target.value })}
                        placeholder="Current km"
                        className="h-8 text-xs font-mono"
                      />
                    </div>

                    <div className="space-y-1">
                      <Label className="text-xs">VAT Rate</Label>
                      <div className="flex gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant={form.tax_percent === "0" ? "default" : "outline"}
                          className="h-8 text-xs flex-1"
                          onClick={() => setForm({ ...form, tax_percent: "0" })}
                        >
                          0%
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant={form.tax_percent === "18" ? "default" : "outline"}
                          className="h-8 text-xs flex-1"
                          onClick={() => setForm({ ...form, tax_percent: "18" })}
                        >
                          18% VAT
                        </Button>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <Label className="text-xs">Exchange Rate (1 USD)</Label>
                      <Input
                        type="number"
                        value={exchangeRate}
                        onChange={(e) => handleRateChange(Number(e.target.value) || DEFAULT_USD_TO_TZS_RATE)}
                        className="h-8 text-xs font-mono"
                      />
                    </div>

                    <div className="space-y-1 sm:col-span-2">
                      <Label className="text-xs">Route Notes &amp; Checkpoints</Label>
                      <Input
                        value={form.route_notes}
                        onChange={(e) => setForm({ ...form, route_notes: e.target.value })}
                        placeholder="Via Tunduma, Kasumbalesa..."
                        className="h-8 text-xs"
                      />
                    </div>

                    {isEditing && (
                      <div className="space-y-1">
                        <Label className="text-xs">Trip Status</Label>
                        <Select value={form.status} onValueChange={(v: any) => setForm({ ...form, status: v })}>
                          <SelectTrigger className="h-8 text-xs font-semibold">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="planned">Planned</SelectItem>
                            <SelectItem value="in_progress">In Progress</SelectItem>
                            <SelectItem value="completed">Completed</SelectItem>
                            <SelectItem value="cancelled">Cancelled</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* SECTION 3: ROUTE EXPENSES (AUTO ROUTE POSHO + ANY EXTRA EXPENSES) + OPTIONAL SAFARI FLOAT */}
            <div className="rounded-xl border border-border bg-card p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    <Coins className="h-3.5 w-3.5 text-primary" />
                    <span>3. Route Expenses (Auto Posho &amp; Extra Costs)</span>
                  </div>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    Driver Posho is automatically added when you pick a route. Add any additional road, border, or clearing expenses below.
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => addCustomExpenseRow()}
                  className="h-7 text-xs gap-1 border-primary/30 text-primary hover:bg-primary/5 font-semibold"
                >
                  <Plus className="h-3 w-3" /> Add Expense
                </Button>
              </div>

              {/* Existing Saved Expenses in Edit Mode */}
              {isEditing && existingDbExpenses.length > 0 && (
                <div className="rounded-lg border border-border bg-muted/20 p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-foreground">
                      Saved Expenses ({existingDbExpenses.length})
                    </span>
                    <span className="font-mono font-bold text-primary">
                      {formatMoney(Math.round(existingExpensesTzs))}
                    </span>
                  </div>
                  <div className="max-h-28 overflow-y-auto space-y-1 divide-y divide-border/50 text-xs">
                    {existingDbExpenses.map((ex: any) => (
                      <div key={ex.id} className="pt-1 first:pt-0 flex items-center justify-between gap-2">
                        <span className="truncate font-medium text-foreground">{ex.title || ex.expense_type}</span>
                        <span className="font-mono font-semibold shrink-0">
                          {String(ex.currency || "").toUpperCase() === "USD"
                            ? `$${Number(ex.amount || 0).toFixed(2)} USD`
                            : formatMoney(Number(ex.amount || 0))}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Quick Add Extra Expenses (Standard Road/Border Fees + Optional Selected Route Checkpoints) */}
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground mr-0.5">
                  Quick Add:
                </span>
                {[
                  { label: "+ Customs / Border", title: "Customs & Border Clearance", cat: "receipt" as const, cur: "TZS" as const },
                  { label: "+ Toll / Weighbridge", title: "Road Toll / Weighbridge", cat: "toll" as const, cur: "TZS" as const },
                  { label: "+ Parking / Escort", title: "Parking / Border Escort", cat: "parking" as const, cur: "TZS" as const },
                  { label: "+ Clearing Agent", title: "Clearing & Forwarding Fee", cat: "receipt" as const, cur: "TZS" as const },
                ].map((q) => (
                  <button
                    key={q.label}
                    type="button"
                    onClick={() => addCustomExpenseRow(q.title, q.cat, 0, q.cur)}
                    className="px-2 py-0.5 rounded border border-border bg-muted/30 hover:bg-primary/10 hover:border-primary/40 hover:text-primary cursor-pointer font-medium"
                  >
                    {q.label}
                  </button>
                ))}
                {optionalCorridorExpenses.slice(0, 4).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      const isUsdOpt = String(opt.localCurrency || "USD").toUpperCase() !== "TZS";
                      addCustomExpenseRow(
                        opt.title,
                        opt.category,
                        isUsdOpt ? opt.defaultAmountUsd : opt.defaultAmountTzs,
                        isUsdOpt ? "USD" : "TZS",
                        opt.notes
                      );
                    }}
                    className="px-2 py-0.5 rounded border border-primary/25 bg-primary/5 hover:bg-primary/15 text-primary cursor-pointer font-medium"
                    title={opt.notes || `Add ${opt.title}`}
                  >
                    + {opt.title.length > 26 ? `${opt.title.slice(0, 26)}…` : opt.title}
                  </button>
                ))}
              </div>

              {/* Active Route Posho & Extra Expense Lines */}
              {expenseItems.length > 0 ? (
                <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1 border border-border rounded-lg p-2.5 bg-muted/10 divide-y divide-border/40">
                  {expenseItems.map((item) => {
                    const rowCurrency = item.rowCurrency;
                    const isPoshoRow = Boolean(item.isAutoPosho || item.countryStage === "Driver Posho");

                    return (
                      <div
                        key={item.id}
                        className={`pt-1.5 first:pt-0 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 text-xs ${
                          item.selected ? "opacity-100" : "opacity-50"
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <input
                            type="checkbox"
                            checked={item.selected}
                            onChange={() => toggleExpense(item.id)}
                            className="rounded border-input text-primary shrink-0 h-4 w-4"
                          />
                          {!isPoshoRow ? (
                            <div className="flex flex-1 items-center gap-1.5 min-w-0">
                              <Input
                                value={item.title}
                                onChange={(e) => updateExpenseTitle(item.id, e.target.value)}
                                placeholder="Expense description..."
                                className="h-7 text-xs flex-1 min-w-[130px]"
                              />
                              <select
                                value={item.category}
                                onChange={(e) => updateExpenseCategory(item.id, e.target.value as any)}
                                className="h-7 rounded border border-input bg-background px-1.5 text-[11px]"
                              >
                                <option value="receipt">Receipt / Fee</option>
                                <option value="toll">Toll</option>
                                <option value="parking">Parking</option>
                                <option value="fuel">Fuel</option>
                                <option value="repair">Repair</option>
                                <option value="fine">Fine</option>
                                <option value="other">Other</option>
                              </select>
                            </div>
                          ) : (
                            <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                              <span className="font-semibold text-foreground truncate">{item.title}</span>
                              <Badge className="text-[9px] px-1.5 py-0 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                                Auto Route Posho
                              </Badge>
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {!isPoshoRow ? (
                            <select
                              value={rowCurrency}
                              onChange={(e) => updateExpenseCurrency(item.id, e.target.value as "USD" | "TZS")}
                              className="h-7 rounded border border-input bg-background px-1 text-[11px] font-mono font-semibold"
                              aria-label="Expense currency"
                            >
                              <option value="TZS">TZS</option>
                              <option value="USD">USD</option>
                            </select>
                          ) : (
                            <span className="font-mono text-[11px] text-emerald-700 dark:text-emerald-400 font-bold px-1">
                              {rowCurrency === "USD" ? "USD $" : "TZS"}
                            </span>
                          )}
                          <input
                            type="number"
                            min={0}
                            step={rowCurrency === "USD" ? "1" : "1000"}
                            value={rowCurrency === "USD" ? item.amountUsd : item.amountTzs}
                            onChange={(e) => updateExpenseAmount(item.id, Number(e.target.value) || 0)}
                            className="w-24 h-7 text-xs font-mono font-semibold text-right px-1.5 rounded border border-input bg-background"
                          />
                          {!isPoshoRow && (
                            <button
                              type="button"
                              onClick={() => removeExpenseRow(item.id)}
                              className="p-1 text-muted-foreground hover:text-destructive cursor-pointer"
                              title="Remove"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="rounded-lg border border-dashed border-border bg-muted/15 px-3 py-2.5 text-[11px] text-muted-foreground">
                  Pick a <strong>Route / Corridor Preset</strong> above and the route&apos;s Driver Posho will be added here automatically. Click <strong>+ Add Expense</strong> or any quick pill above for extra trip expenses.
                </div>
              )}

              {/* Optional Safari Float (Extra Road Cash — NO Daily Rate Posho) */}
              <div className="rounded-lg border border-amber-500/25 bg-amber-500/[0.04] p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Wallet className="h-3.5 w-3.5 text-amber-600" />
                    <span className="text-xs font-semibold text-foreground">
                      Optional Road Cash / Safari Float Advance
                    </span>
                  </div>
                  <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.enable_safari_float}
                      onChange={(e) => setForm({ ...form, enable_safari_float: e.target.checked })}
                      className="rounded border-input text-primary h-4 w-4"
                    />
                    <span>Disburse Road Float</span>
                  </label>
                </div>

                {form.enable_safari_float && (
                  <div className="grid gap-2.5 sm:grid-cols-3 pt-2 border-t border-border/60">
                    <div className="space-y-1">
                      <Label className="text-[11px] font-semibold">Float Amount *</Label>
                      <div className="flex gap-1.5">
                        <Input
                          type="number"
                          min={0}
                          step="any"
                          value={form.safari_float_amount}
                          onChange={(e) => setForm({ ...form, safari_float_amount: e.target.value })}
                          placeholder={form.safari_float_currency === "USD" ? "e.g. 500" : "e.g. 1000000"}
                          className="h-8 text-xs font-mono font-bold flex-1 bg-background"
                        />
                        <Select
                          value={form.safari_float_currency}
                          onValueChange={(v: "TZS" | "USD") => setForm({ ...form, safari_float_currency: v })}
                        >
                          <SelectTrigger className="w-20 h-8 text-xs font-semibold bg-background"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="TZS">TZS</SelectItem>
                            <SelectItem value="USD">USD</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <Label className="text-[11px] font-semibold">Payment Channel</Label>
                      <Select
                        value={form.safari_float_method}
                        onValueChange={(v: any) => setForm({ ...form, safari_float_method: v })}
                      >
                        <SelectTrigger className="h-8 text-xs bg-background"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="mpesa">M-Pesa</SelectItem>
                          <SelectItem value="tigo_pesa">Tigo Pesa</SelectItem>
                          <SelectItem value="airtel_money">Airtel Money</SelectItem>
                          <SelectItem value="cash">Cash in Hand</SelectItem>
                          <SelectItem value="bank_transfer">Bank Transfer</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-1">
                      <Label className="text-[11px]">Reference / Voucher #</Label>
                      <Input
                        value={form.safari_float_ref}
                        onChange={(e) => setForm({ ...form, safari_float_ref: e.target.value })}
                        placeholder="e.g. QK847291"
                        className="h-8 text-xs font-mono bg-background"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Sticky Bottom Live Summary & Actions */}
            <div className="rounded-xl border border-border bg-muted/30 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-4 text-xs">
                <div>
                  <span className="text-[10px] uppercase font-semibold text-muted-foreground block">Freight</span>
                  <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
                    {formatMoney(previewBillingTzs)}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-semibold text-muted-foreground block">Expenses</span>
                  <span className="font-mono font-bold text-foreground">
                    {formatMoney(previewTotalCostsTzs)}
                  </span>
                </div>
                {previewBillingTzs > 0 && (
                  <div>
                    <span className="text-[10px] uppercase font-semibold text-muted-foreground block">Est. Margin</span>
                    <span className={cn("font-mono font-bold", previewMarginTzs >= 0 ? "text-primary" : "text-rose-600")}>
                      {formatMoney(previewMarginTzs)}
                    </span>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 ml-auto">
                {!isEditing && (
                  <>
                    <label className="flex items-center gap-1.5 text-xs font-medium text-foreground cursor-pointer mr-1">
                      <input
                        type="checkbox"
                        checked={form.create_invoice}
                        onChange={(e) => setForm({ ...form, create_invoice: e.target.checked })}
                        className="rounded border-input text-primary h-4 w-4"
                      />
                      <span>Auto-Invoice</span>
                    </label>
                    <label className="flex items-center gap-1.5 text-xs font-semibold text-primary cursor-pointer mr-1">
                      <input
                        type="checkbox"
                        checked={form.start_now}
                        onChange={(e) => setForm({ ...form, start_now: e.target.checked })}
                        className="rounded border-input text-primary h-4 w-4"
                      />
                      <span>Dispatch now</span>
                    </label>
                  </>
                )}
                <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
                  Cancel
                </Button>
                <Button type="submit" size="sm" disabled={submitting} className="gap-1.5 font-semibold">
                  {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {isEditing ? "Save Changes" : form.start_now ? "Create & Dispatch" : "Save Planned Trip"}
                </Button>
              </div>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <CreateCrossBorderRouteModal
        open={createRouteOpen}
        onOpenChange={setCreateRouteOpen}
        onCorridorCreated={(newC) => {
          applyCorridor(newC);
        }}
      />
    </>
  );
}

type CloseTripForm = { end_odo: string | number; fuel_used_l: string; cost: string };

function CloseTripDialog({
  trip,
  onOpenChange,
  onSaved,
  expensesSummary,
  onOpenSurrender,
}: {
  trip: Trip | null;
  onOpenChange: (v: boolean) => void;
  onSaved: () => void;
  expensesSummary?: ExpenseSummary;
  onOpenSurrender?: (t: Trip) => void;
}) {
  const { user } = useAuth();
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState<CloseTripForm>({ end_odo: "", fuel_used_l: "", cost: "" });

  useEffect(() => {
    if (trip) {
      setForm({ end_odo: trip.start_odo ?? "", fuel_used_l: "", cost: "" });
    }
  }, [trip]);

  if (!trip) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const endOdo = form.end_odo === "" ? null : Number(form.end_odo);
    if (endOdo == null) return toast.error("Enter closing odometer reading");
    if (trip.start_odo != null && endOdo < trip.start_odo) return toast.error("End odometer must be at or greater than start reading");

    setSubmitting(true);
    const addedFuelUsed = form.fuel_used_l === "" ? 0 : Number(form.fuel_used_l) || 0;
    const addedCost = form.cost === "" ? 0 : Number(form.cost) || 0;

    let fuelLogId: string | null = null;
    if (addedFuelUsed > 0) {
      const { data: fl, error: flErr } = await (supabase as any)
        .from("fuel_logs")
        .insert({
          machine_id: trip.machine_id,
          trip_id: trip.id,
          recorded_at: new Date().toISOString().slice(0, 10),
          odometer: endOdo,
          fuel_litres: addedFuelUsed,
          fuel_cost: addedCost,
          currency: "TZS",
          notes: `[Trip: ${trip.origin || "Origin"} → ${trip.destination || "Destination"} #${trip.id.slice(0, 8)}] Logged on trip close`,
          created_by: user?.id ?? null,
        })
        .select("id")
        .single();
      if (flErr) {
        setSubmitting(false);
        return toast.error(`Failed to log fuel: ${flErr.message}`);
      }
      fuelLogId = fl.id;
      window.dispatchEvent(new Event("mc_fuel_updated"));
    }

    const tripUpdate: Record<string, any> = {
      status: "completed",
      end_at: new Date().toISOString(),
      end_odo: endOdo,
    };
    if (fuelLogId) tripUpdate.fuel_log_id = fuelLogId;

    const { error } = await supabase
      .from("trips")
      .update(tripUpdate)
      .eq("id", trip.id);

    if (error) {
      setSubmitting(false);
      return toast.error(error.message);
    }

    // Recalculate canonical trip fuel_used_l and cost from all linked fuel_logs (zero drift / zero duplicates)
    if (addedFuelUsed > 0) {
      await syncTripFuelAccount(trip.id).catch((err) => {
        console.warn("Trip close fuel sync notice:", err);
      });
    }

    await supabase
      .from("machines")
      .update({ current_odometer_km: endOdo, current_hours: endOdo })
      .eq("id", trip.machine_id);

    setSubmitting(false);
    toast.success(fuelLogId ? "Trip closed and fuel logged" : "Trip successfully completed");
    onOpenChange(false);
    onSaved();
  };

  return (
    <Dialog open={!!trip} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>Complete & Close Trip</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>End odometer (km) *</Label>
              <Input type="number" min={trip.start_odo ?? 0} value={form.end_odo ?? ""} onChange={(e) => setForm({ ...form, end_odo: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label>Fuel used (litres)</Label>
              <Input type="number" min={0} step="0.01" value={form.fuel_used_l ?? ""} onChange={(e) => setForm({ ...form, fuel_used_l: e.target.value })} />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label>Fuel cost (TZS)</Label>
              <Input type="number" min={0} step="0.01" value={form.cost ?? ""} onChange={(e) => setForm({ ...form, cost: e.target.value })} />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            If fuel used is greater than 0, an automated fuel log is generated for the vehicle.
          </p>

          {/* Safari Float Surrender Notice */}
          {trip.safari_float && (
            <div className={cn(
              "rounded-xl border p-3 text-xs space-y-1.5",
              trip.safari_float.surrendered
                ? "border-emerald-500/30 bg-emerald-500/5 text-emerald-800 dark:text-emerald-300"
                : "border-amber-500/30 bg-amber-500/5 text-amber-800 dark:text-amber-300"
            )}>
              <div className="flex items-center justify-between font-semibold">
                <span className="flex items-center gap-1.5">
                  <Wallet className="h-3.5 w-3.5 text-primary" />
                  Safari Float: {formatMoney(trip.safari_float.dispatched_amount, trip.safari_float.currency)}
                </span>
                <span className="capitalize text-[10px] px-1.5 py-0.5 rounded border bg-background/50">
                  {trip.safari_float.surrender_status?.replace(/_/g, " ") || (trip.safari_float.surrendered ? "Reconciled" : "Pending Surrender")}
                </span>
              </div>
              <div className="flex items-center justify-between text-[11px] text-muted-foreground pt-1 border-t border-border/40">
                <span>
                  {trip.safari_float.surrendered
                    ? `Settlement Balance: ${formatMoney(trip.safari_float.balance_amount || 0)}`
                    : "Receipts not yet surrendered by driver."}
                </span>
                {onOpenSurrender && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-6 text-[10px] px-2 gap-1"
                    onClick={() => onOpenSurrender(trip)}
                  >
                    <Receipt className="h-3 w-3" />
                    {trip.safari_float.surrendered ? "Review Receipts" : "Reconcile Float Now"}
                  </Button>
                )}
              </div>
            </div>
          )}

          {/* Driver Cost Calculation Breakdown */}
          <div className="rounded-xl border border-border bg-muted/40 p-3 space-y-1.5 text-xs">
            <div className="flex justify-between text-muted-foreground">
              <span>Fuel cost:</span>
              <span className="font-medium text-foreground">{formatMoney(Number(form.cost) || 0)}</span>
            </div>
            {expensesSummary && expensesSummary.total > 0 ? (
              <>
                <div className="flex justify-between text-muted-foreground">
                  <span className="flex items-center gap-1">
                    <Receipt className="h-3 w-3 text-blue-500" /> Receipts & other:
                  </span>
                  <span className="font-medium text-blue-600 dark:text-blue-400">
                    {formatMoney(expensesSummary.receipts)}
                  </span>
                </div>
                <div className="flex justify-between text-muted-foreground">
                  <span className="flex items-center gap-1">
                    <AlertOctagon className="h-3 w-3 text-rose-500" /> Traffic fines:
                  </span>
                  <span className="font-medium text-rose-600 dark:text-rose-400">
                    {formatMoney(expensesSummary.fines)}
                  </span>
                </div>
              </>
            ) : null}
            <div className="flex justify-between border-t border-border pt-1.5 font-semibold text-sm">
              <span className="text-foreground">Total Driver Cost Used:</span>
              <span className="text-primary font-bold">
                {formatMoney((Number(form.cost) || 0) + (expensesSummary?.total || 0))}
              </span>
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={submitting}>
              {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Close trip
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function TripDetailDialog({
  trip,
  machine,
  driver,
  expenseSummary,
  open,
  onOpenChange,
  onEdit,
  onStart,
  onCloseTrip,
  onOpenReceipt,
  canManage,
  onDelete,
  onOpenSurrender,
}: {
  trip: Trip;
  machine?: Machine;
  driver?: Driver;
  expenseSummary?: ExpenseSummary;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onEdit?: () => void;
  onStart: () => void;
  onCloseTrip: () => void;
  onOpenReceipt?: () => void;
  canManage?: boolean;
  onDelete?: () => void;
  onOpenSurrender?: (t: Trip) => void;
}) {
  const rt = calculateRoundtripDisplay(trip);
  const totalCost = (Number(trip.cost) || 0) + (expenseSummary?.total || 0);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <div className="flex items-center justify-between gap-3 pr-6">
            <DialogTitle className="flex items-center gap-2 text-lg">
              <Route className="h-5 w-5 text-primary" /> Trip Dossier
            </DialogTitle>
            <span className={`rounded-md px-2.5 py-0.5 text-xs font-semibold capitalize ${STATUS_CLASS[trip.status]}`}>
              {String(trip?.status || "scheduled").replace(/_/g, " ")}
            </span>
          </div>
        </DialogHeader>

        <div className="space-y-4 pt-2">
          {/* Cross-Border Corridor Banner (if present) */}
          {trip.corridor_name && (
            <div className="rounded-xl border border-primary/25 bg-gradient-to-r from-primary/10 via-primary/5 to-background p-4 flex flex-wrap items-center justify-between gap-3 shadow-xs">
              <div className="space-y-1">
                <span className="font-bold text-sm text-foreground">{trip.corridor_name}</span>
                {trip.border_post && (
                  <div className="text-xs text-muted-foreground flex items-center gap-1.5">
                    <MapPin className="h-3 w-3 text-rose-500" />
                    <span>Border Post: <strong className="text-foreground">{trip.border_post}</strong></span>
                    {trip.exchange_rate && (
                      <>
                        <span>·</span>
                        <span>Rate: 1 USD = <strong>{trip.exchange_rate} TZS</strong></span>
                      </>
                    )}
                  </div>
                )}
              </div>
              {trip.expenses && trip.expenses.length > 0 && (
                <Badge className="bg-primary text-primary-foreground text-xs px-2.5 py-1">
                  {trip.expenses.length} Corridor Fees Pre-loaded
                </Badge>
              )}
            </div>
          )}

          {/* Route & Destination (Where Car Go) Banner */}
          <div className="rounded-xl border border-border bg-muted/40 p-4">
            <div className="flex items-center justify-between text-xs text-muted-foreground pb-2 border-b border-border">
              <span className="font-semibold uppercase tracking-wider text-primary">Where Car Go (Route & Turnaround)</span>
              <span>{trip.is_round_trip !== false ? "Roundtrip Run" : "One-Way"}</span>
            </div>
            <div className="flex items-center gap-2 mt-3 text-base font-bold text-foreground">
              <MapPin className="h-5 w-5 text-rose-500 shrink-0" />
              <span>{trip.origin || "Origin Depot"}</span>
              <ArrowRight className="h-4 w-4 text-muted-foreground shrink-0" />
              <span className="text-primary">{trip.destination || "Destination Client"}</span>
            </div>
            {trip.route_notes && (
              <p className="text-xs text-muted-foreground mt-2 bg-background p-2 rounded border border-border">
                {trip.route_notes}
              </p>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mt-3 pt-3 border-t border-border text-xs">
              <div>
                <span className="text-muted-foreground block">Roundtrip Turnaround:</span>
                <span className="font-bold text-foreground text-sm flex items-center gap-1 mt-0.5">
                  <Clock className="h-3.5 w-3.5 text-primary" /> {rt.label}
                </span>
                <span className="text-[10px] text-muted-foreground">{rt.sub}</span>
              </div>
              <div>
                <span className="text-muted-foreground block">Departure Time:</span>
                <span className="font-medium text-foreground">
                  {trip.start_at ? formatDate(trip.start_at) : "Pending start"}
                </span>
              </div>
              <div>
                <span className="text-muted-foreground block">Closing / Return Time:</span>
                <span className="font-medium text-foreground">
                  {trip.end_at ? formatDate(trip.end_at) : (trip.estimated_return_at ? `Est: ${formatDate(trip.estimated_return_at)}` : "In progress")}
                </span>
              </div>
            </div>
          </div>

          {/* Client Order Card */}
          <div className="rounded-xl border border-primary/20 bg-primary/5 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="text-xs font-semibold uppercase tracking-wider text-primary">
                Client Order & Billing
              </div>
              <Button
                size="sm"
                className="h-7 text-xs gap-1.5 bg-primary text-primary-foreground hover:bg-primary/90 shadow-2xs font-semibold px-2.5"
                onClick={() => {
                  onOpenChange(false);
                  onOpenReceipt?.();
                }}
              >
                <FileText className="h-3.5 w-3.5" /> Official Waybill & Invoice
              </Button>
            </div>

            <div className="grid sm:grid-cols-2 gap-3 text-sm">
              <div>
                <span className="text-xs text-muted-foreground block">Client / Customer:</span>
                <span className="font-bold text-foreground">{trip.client_name || "Internal Operational Movement"}</span>
              </div>
              <div>
                <span className="text-xs text-muted-foreground block">Order / DO Reference:</span>
                <span className="font-mono font-semibold text-foreground">{trip.client_order_no || "—"}</span>
              </div>
              {trip.cargo_description && !trip.cargo_description.trim().startsWith("{") && (
                <div className="sm:col-span-2">
                  <span className="text-xs text-muted-foreground block">Cargo Description:</span>
                  <span className="text-foreground">{trip.cargo_description}</span>
                </div>
              )}
              {trip.client_billing_amount != null && trip.client_billing_amount > 0 && (() => {
                const detailPlan = parsePaymentTerms(trip.payment_terms, {
                  totalAmount: trip.client_billing_amount * (1 + (Number(trip.tax_percent) || 0) / 100),
                  currency: (trip.billing_currency || trip.currency || "USD") === "TZS" ? "TZS" : "USD",
                  startDate: trip.start_at,
                  estimatedReturnDate: trip.estimated_return_at,
                  estimatedTurnaroundDays: trip.roundtrip_hours_est ? Math.round(trip.roundtrip_hours_est / 24) : 2,
                });
                return (
                  <div className="sm:col-span-2 rounded-lg bg-background p-3 border border-primary/20 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-[10px] text-muted-foreground block uppercase font-semibold">Agreed Freight Price</span>
                        <span className="font-black text-sm text-primary font-mono">
                          {trip.billing_currency === "USD"
                            ? `$${trip.client_billing_amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD`
                            : `${Math.round(trip.client_billing_amount).toLocaleString()} TZS`}
                        </span>
                        <span className="text-[10px] text-muted-foreground ml-2 font-mono">
                          {trip.billing_currency === "USD"
                            ? `(≈ ${Math.round(trip.client_billing_amount * (trip.exchange_rate || 2600)).toLocaleString()} TZS)`
                            : `(≈ $${(trip.client_billing_amount / (trip.exchange_rate || 2600)).toFixed(2)} USD)`}
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="text-[10px] text-muted-foreground block uppercase font-semibold">Payment Terms</span>
                        <span className="text-xs font-semibold text-foreground">{detailPlan.rawTerms}</span>
                      </div>
                    </div>
                    <div className="pt-2 border-t border-border/60 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="font-semibold text-primary">
                        {formatPaymentScheduleSummary(detailPlan)}
                      </span>
                      <Badge variant="outline" className="font-mono text-[10px] text-primary border-primary/30">
                        {detailPlan.shortBadge} · Due {detailPlan.dueDate}
                      </Badge>
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>

          {/* Vehicle & Trailer Card */}
          <div className="rounded-xl border border-border bg-card p-4 space-y-2">
            <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
              <Truck className="h-4 w-4 text-primary" /> Vehicle & Equipment
            </div>
            <div className="grid sm:grid-cols-2 gap-3 text-sm">
              <div>
                <span className="text-xs text-muted-foreground block">Vehicle Head:</span>
                <span className="font-bold text-foreground">{machine?.name || "—"} ({machine?.plate_number || "—"})</span>
              </div>
              <div>
                <span className="text-xs text-muted-foreground block">Attached Trailer:</span>
                {trip.trailer_number || (machine?.has_trailer && machine.trailer_plate) ? (
                  <span className="font-semibold text-primary font-mono">
                    {trip.trailer_number || machine?.trailer_plate}
                    {machine?.trailer_make_model && (!trip.trailer_number || trip.trailer_number === machine?.trailer_plate)
                      ? ` (${machine.trailer_make_model})`
                      : ""}
                  </span>
                ) : (
                  <span className="text-muted-foreground">No trailer hitched</span>
                )}
              </div>
              {(trip.seal_number || trip.container_number) && (
                <>
                  <div>
                    <span className="text-xs text-muted-foreground block">Seal Number:</span>
                    <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
                      {trip.seal_number || "—"}
                    </span>
                  </div>
                  <div>
                    <span className="text-xs text-muted-foreground block">Container Number:</span>
                    <span className="font-mono font-bold text-foreground">
                      {trip.container_number || "—"}
                    </span>
                  </div>
                </>
              )}
              {machine?.total_tank_capacity_l ? (
                <div className="sm:col-span-2 text-xs text-muted-foreground">
                  Tank Capacity: <strong className="text-foreground">{formatNumber(machine.total_tank_capacity_l)} L Total</strong>
                  {machine.head_tank_capacity_l ? ` (Head: ${formatNumber(machine.head_tank_capacity_l)}L` : ""}
                  {machine.trailer_tank_capacity_l ? ` · Trailer: ${formatNumber(machine.trailer_tank_capacity_l)}L)` : ")"}
                </div>
              ) : null}
            </div>
          </div>

          {/* Driver & Emergency Contact Card */}
          <div className="rounded-xl border border-border bg-card p-4 space-y-2">
            <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
              <User className="h-4 w-4 text-primary" /> Driver & Safety Contact
            </div>
            <div className="grid sm:grid-cols-2 gap-3 text-sm">
              <div>
                <span className="text-xs text-muted-foreground block">Driver Name:</span>
                <span className="font-bold text-foreground">{driver?.full_name || "Not assigned"}</span>
                {driver?.phone && (
                  <a href={`tel:${driver.phone}`} className="text-xs text-primary font-medium flex items-center gap-1 mt-0.5 hover:underline">
                    <Phone className="h-3 w-3" /> {driver.phone}
                  </a>
                )}
              </div>

              {driver?.next_of_kin_name && (
                <div className="rounded-lg bg-rose-500/10 p-2.5 border border-rose-500/20 text-xs">
                  <span className="font-semibold text-rose-700 dark:text-rose-400 flex items-center gap-1">
                    <HeartHandshake className="h-3.5 w-3.5" /> Next of Kin Emergency:
                  </span>
                  <div className="font-bold text-foreground mt-0.5">{driver.next_of_kin_name}</div>
                  {driver.next_of_kin_phone && (
                    <a href={`tel:${driver.next_of_kin_phone}`} className="text-primary font-medium hover:underline flex items-center gap-1 mt-0.5">
                      <Phone className="h-3 w-3" /> {driver.next_of_kin_phone}
                    </a>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Safari Float & Road Cash Card */}
          <div className="rounded-xl border border-amber-500/30 bg-gradient-to-r from-amber-500/10 via-amber-500/5 to-background p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="text-xs font-semibold uppercase tracking-wider text-amber-800 dark:text-amber-400 flex items-center gap-1.5">
                <Wallet className="h-4 w-4" /> Safari Float & Posho (Safari Allowance)
              </div>
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs gap-1.5 border-amber-500/30 text-amber-800 dark:text-amber-300 hover:bg-amber-500/10 font-semibold px-2.5"
                onClick={() => {
                  onOpenChange(false);
                  onOpenSurrender?.(trip);
                }}
              >
                <Banknote className="h-3.5 w-3.5" />
                {trip.safari_float?.surrendered ? "Review Surrendered Receipts" : "Reconcile Float (Surrender)"}
              </Button>
            </div>

            {trip.safari_float ? (
              <div className="space-y-2 text-xs">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                  <div>
                    <span className="text-muted-foreground block text-[11px]">Dispatched Float:</span>
                    <span className="font-bold text-foreground text-sm font-mono">
                      {formatMoney(trip.safari_float.dispatched_amount, trip.safari_float.currency)}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground block text-[11px]">Disbursed Via:</span>
                    <span className="font-semibold text-foreground uppercase">
                      {trip.safari_float.payment_method?.replace(/_/g, " ")}
                    </span>
                    {trip.safari_float.payment_ref && (
                      <div className="text-[10px] font-mono text-muted-foreground truncate">
                        Ref: {trip.safari_float.payment_ref}
                      </div>
                    )}
                  </div>
                  <div>
                    <span className="text-muted-foreground block text-[11px]">Route Driver Posho:</span>
                    <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                      {trip.safari_float.posho_route_label ||
                        getAllCorridors().find((c) => c.id === trip.corridor_id)?.driverPosho?.label ||
                        (trip.safari_float.posho_amount
                          ? formatMoney(trip.safari_float.posho_amount)
                          : "Route Expense")}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground block text-[11px]">Status:</span>
                    <Badge
                      variant="outline"
                      className={cn(
                        "text-[10px] font-semibold px-2 py-0.5",
                        trip.safari_float.surrendered
                          ? "bg-emerald-500/15 text-emerald-700 border-emerald-500/30"
                          : "bg-amber-500/15 text-amber-700 border-amber-500/30"
                      )}
                    >
                      {trip.safari_float.surrender_status === "reconciled"
                        ? "Settled & Reconciled"
                        : trip.safari_float.surrendered
                        ? "Surrendered (Discrepancy)"
                        : "Pending Driver Surrender"}
                    </Badge>
                  </div>
                </div>

                {trip.safari_float.surrendered && (
                  <div className={cn(
                    "rounded-lg p-2.5 border text-xs flex flex-wrap items-center justify-between gap-2 mt-2",
                    (trip.safari_float.balance_amount || 0) > 0
                      ? "bg-blue-500/10 border-blue-500/30 text-blue-900 dark:text-blue-300"
                      : (trip.safari_float.balance_amount || 0) < 0
                      ? "bg-amber-500/10 border-amber-500/30 text-amber-900 dark:text-amber-300"
                      : "bg-emerald-500/10 border-emerald-500/30 text-emerald-900 dark:text-emerald-300"
                  )}>
                    <div className="flex items-center gap-2">
                      <Coins className="h-4 w-4 shrink-0" />
                      <div>
                        <span className="font-bold">
                          {(trip.safari_float.balance_amount || 0) > 0
                            ? `Driver Refund Due to Company: ${formatMoney(trip.safari_float.balance_amount || 0)}`
                            : (trip.safari_float.balance_amount || 0) < 0
                            ? `Reimbursement Due to Driver: ${formatMoney(Math.abs(trip.safari_float.balance_amount || 0))}`
                            : "Safari Float Fully Balanced (0 TZS Discrepancy)"}
                        </span>
                        <div className="text-[10px] opacity-80">
                          {trip.safari_float.verified_receipts?.length || 0} road receipts surrendered on {trip.safari_float.surrendered_at ? formatDate(trip.safari_float.surrendered_at) : "surrender"}
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex items-center justify-between text-xs text-muted-foreground pt-1">
                <span>No advance safari float logged for this run.</span>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-6 text-[11px] text-primary hover:underline px-1 font-semibold"
                  onClick={() => {
                    onOpenChange(false);
                    onOpenSurrender?.(trip);
                  }}
                >
                  + Add Road Float
                </Button>
              </div>
            )}
          </div>

          {/* Financials & Fuel Card */}
          <div className="rounded-xl border border-border bg-muted/20 p-4 space-y-2 text-xs">
            <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
              <Receipt className="h-4 w-4 text-primary" /> Mileage & Operational Expenses
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
              <div>
                <span className="text-muted-foreground block">Distance:</span>
                <span className="font-bold text-foreground text-sm">
                  {trip.start_odo != null && trip.end_odo != null ? `${formatNumber(trip.end_odo - trip.start_odo)} km` : "—"}
                </span>
              </div>
              <div>
                <span className="text-muted-foreground block">Fuel Litres:</span>
                <span className="font-bold text-foreground text-sm">
                  {trip.fuel_used_l != null ? `${formatNumber(trip.fuel_used_l)} L` : "—"}
                </span>
              </div>
              <div>
                <span className="text-muted-foreground block">Fuel Cost:</span>
                <span className="font-bold text-foreground text-sm">
                  {trip.cost != null ? formatMoney(trip.cost) : "—"}
                </span>
              </div>
              <div>
                <span className="text-muted-foreground block">Total Trip Cost:</span>
                <span className="font-bold text-primary text-sm">
                  {totalCost > 0 ? formatMoney(totalCost) : "—"}
                </span>
              </div>
            </div>
          </div>

          {/* Statutory Corridor Expense Breakdown (if present) */}
          {trip.expenses && trip.expenses.length > 0 && (
            <div className="rounded-xl border border-border bg-card p-4 space-y-2.5">
              <div className="flex items-center justify-between text-xs pb-1 border-b border-border">
                <span className="font-bold text-foreground uppercase tracking-wider flex items-center gap-1.5">
                  <Receipt className="h-4 w-4 text-primary" /> Statutory Corridor Fees ({trip.expenses.length})
                </span>
                <span className="text-[11px] text-muted-foreground font-mono">
                  Standard Pre-loaded Transit Costs
                </span>
              </div>
              <div className="max-h-52 overflow-y-auto space-y-1.5 divide-y divide-border/40 pr-1 text-xs">
                {trip.expenses.map((e: any, idx: number) => {
                  const isUsd = (e.currency || trip.currency || "").toUpperCase() === "USD";
                  const amt = Number(e.amount ?? e.amountUsd ?? e.amountTzs) || 0;
                  const rate = trip.exchange_rate || 2600;
                  return (
                    <div key={e.id || idx} className="pt-1.5 first:pt-0 flex items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-medium text-foreground">{e.title}</span>
                          {e.category && (
                            <Badge variant="outline" className="text-[9px] px-1 py-0 capitalize">
                              {e.category}
                            </Badge>
                          )}
                        </div>
                        {e.notes && (
                          <div className="text-[10px] text-muted-foreground line-clamp-1">{e.notes}</div>
                        )}
                      </div>
                      <div className="text-right font-mono shrink-0">
                        <span className="font-bold text-foreground">
                          {isUsd ? `$${amt.toFixed(2)} USD` : `${Math.round(amt).toLocaleString()} TZS`}
                        </span>
                        <span className="text-[10px] text-muted-foreground ml-1.5 hidden sm:inline">
                          ({isUsd ? `≈ ${Math.round(amt * rate).toLocaleString()} TZS` : `≈ $${(amt / rate).toFixed(2)} USD`})
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <DialogFooter className="flex sm:justify-between items-center gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {onEdit && (
              <Button
                variant="outline"
                size="sm"
                onClick={onEdit}
                className="gap-1.5 border-indigo-500/30 text-indigo-700 dark:text-indigo-400 hover:bg-indigo-500/10 font-semibold"
              >
                <Pencil className="h-3.5 w-3.5" /> Edit Trip
              </Button>
            )}
            {trip.status === "planned" && (
              <Button onClick={onStart} size="sm" className="gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white">
                <Play className="h-3.5 w-3.5" /> Start Trip
              </Button>
            )}
            {trip.status === "in_progress" && (
              <Button onClick={onCloseTrip} size="sm" className="gap-1.5 bg-amber-600 hover:bg-amber-700 text-white">
                <Square className="h-3.5 w-3.5" /> Close & Complete Trip
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                onOpenChange(false);
                onOpenReceipt?.();
              }}
              className="gap-1.5 border-primary/30 text-primary hover:bg-primary/10"
            >
              <FileText className="h-4 w-4" /> Client Receipt
            </Button>
            {canManage && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  onOpenChange(false);
                  onDelete?.();
                }}
                className="gap-1.5 text-destructive hover:bg-destructive/10"
              >
                <Trash2 className="h-4 w-4" /> Delete Trip
              </Button>
            )}
          </div>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function SafariFloatSurrenderDialog({
  open,
  onOpenChange,
  trip,
  driver,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  trip: Trip;
  driver?: Driver;
  onSaved: () => void;
}) {
  const { organisation, profile, user } = useAuth();
  const [submitting, setSubmitting] = useState(false);
  const [printVoucherOpen, setPrintVoucherOpen] = useState(false);

  const [corridorListTick, setCorridorListTick] = useState(0);
  useEffect(() => {
    const onCorridorsChanged = () => setCorridorListTick((v) => v + 1);
    window.addEventListener("mc_corridors_updated", onCorridorsChanged);
    return () => window.removeEventListener("mc_corridors_updated", onCorridorsChanged);
  }, []);
  const allCorridors = useMemo(() => getAllCorridors(), [corridorListTick]);
  const resolveDefaultCorridorId = (t: Trip): string => {
    if (t.safari_float?.posho_corridor_id) return t.safari_float.posho_corridor_id;
    if (t.corridor_id && allCorridors.some((c) => c.id === t.corridor_id)) return t.corridor_id;
    const dest = String(t.destination || "").toLowerCase();
    const orig = String(t.origin || "").toLowerCase();
    const matched = allCorridors.find(
      (c) =>
        (dest && c.defaultDestination.toLowerCase().includes(dest)) ||
        (orig && dest && c.name.toLowerCase().includes(orig) && c.name.toLowerCase().includes(dest))
    );
    return matched?.id || "none";
  };

  // Dispatched Float info
  const [dispatchedAmount, setDispatchedAmount] = useState<string>(
    trip.safari_float?.dispatched_amount != null ? String(trip.safari_float.dispatched_amount) : "0"
  );
  const [currency, setCurrency] = useState<"TZS" | "USD">(
    trip.safari_float?.currency || "TZS"
  );
  const [paymentMethod, setPaymentMethod] = useState<
    "m_pesa" | "tigo_pesa" | "airtel_money" | "cash" | "bank_transfer"
  >(
    (trip.safari_float?.payment_method as any) || "m_pesa"
  );
  const [paymentRef, setPaymentRef] = useState<string>(
    trip.safari_float?.payment_ref || (trip.safari_float as any)?.reference_no || ""
  );
  const [selectedPoshoCorridorId, setSelectedPoshoCorridorId] = useState<string>(
    resolveDefaultCorridorId(trip)
  );
  const [reconciliationNotes, setReconciliationNotes] = useState<string>(
    trip.safari_float?.reconciliation_notes || (trip.safari_float as any)?.notes || ""
  );

  // Receipts list
  const [receipts, setReceipts] = useState<SafariFloatReceipt[]>(
    trip.safari_float?.verified_receipts || (trip.safari_float as any)?.receipts || []
  );

  // New item form
  const [newTitle, setNewTitle] = useState("");
  const [newCategory, setNewCategory] = useState<SafariFloatReceipt["category"]>("parking");
  const [newAmount, setNewAmount] = useState("");
  const [newCurrency, setNewCurrency] = useState<"TZS" | "USD">("TZS");
  const [newReceiptNo, setNewReceiptNo] = useState("");
  const [newNotes, setNewNotes] = useState("");

  const exchangeRate = trip.exchange_rate || 2600;
  const selectedPoshoCorridor = allCorridors.find((c) => c.id === selectedPoshoCorridorId);

  // Sync state whenever trip changes
  useEffect(() => {
    if (trip) {
      setDispatchedAmount(
        trip.safari_float?.dispatched_amount != null ? String(trip.safari_float.dispatched_amount) : "0"
      );
      setCurrency(trip.safari_float?.currency || "TZS");
      setPaymentMethod((trip.safari_float?.payment_method as any) || "m_pesa");
      setPaymentRef(
        trip.safari_float?.payment_ref || (trip.safari_float as any)?.reference_no || ""
      );
      setSelectedPoshoCorridorId(resolveDefaultCorridorId(trip));
      setReconciliationNotes(
        trip.safari_float?.reconciliation_notes || (trip.safari_float as any)?.notes || ""
      );
      setReceipts(
        trip.safari_float?.verified_receipts || (trip.safari_float as any)?.receipts || []
      );
    }
  }, [trip, allCorridors]);

  // Conversion calculations
  const numDispatched = Number(dispatchedAmount) || 0;
  const dispatchedTzs = currency === "USD" ? numDispatched * exchangeRate : numDispatched;

  const totalReceiptsTzs = receipts.reduce((sum, r) => {
    const amt = Number(r.amount) || 0;
    return sum + (r.currency === "USD" ? amt * exchangeRate : amt);
  }, 0);

  // Net Balance: Dispatched - Expenses
  // If > 0: Driver owes company (Refund due to company / Chenji)
  // If < 0: Company owes driver (Reimbursement due to driver)
  // If == 0: Balanced
  const balanceTzs = dispatchedTzs - totalReceiptsTzs;

  const addReceipt = () => {
    const amt = Number(newAmount);
    if (!amt || amt <= 0) return toast.error("Enter a valid expense amount");
    if (!newTitle.trim()) return toast.error("Enter an expense description or station name");

    const newRec: SafariFloatReceipt = {
      id: "rec-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
      title: newTitle.trim(),
      category: newCategory,
      amount: amt,
      currency: newCurrency,
      receipt_no: newReceiptNo.trim() || undefined,
      notes: newNotes.trim() || undefined,
      created_at: new Date().toISOString(),
    };

    setReceipts([...receipts, newRec]);
    setNewTitle("");
    setNewAmount("");
    setNewReceiptNo("");
    setNewNotes("");
    toast.success(`Added receipt: ${newRec.title}`);
  };

  const removeReceipt = (id: string) => {
    setReceipts(receipts.filter((r) => r.id !== id));
  };

  const quickAdd = (
    title: string,
    category: SafariFloatReceipt["category"],
    amount: number,
    curr: "TZS" | "USD" = "TZS"
  ) => {
    const newRec: SafariFloatReceipt = {
      id: "rec-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
      title,
      category,
      amount,
      currency: curr,
      created_at: new Date().toISOString(),
    };
    setReceipts((prev) => [...prev, newRec]);
    toast.success(`Added ${title} (${formatMoney(amount, curr)})`);
  };

  const addPoshoReceipt = () => {
    if (!selectedPoshoCorridor?.driverPosho) {
      return toast.error("Select a Route Posho preset first");
    }
    const { tzs, usd, label } = selectedPoshoCorridor.driverPosho;
    const nowIso = new Date().toISOString();
    const added: SafariFloatReceipt[] = [];
    if (tzs > 0) {
      added.push({
        id: "rec-" + Date.now() + "-tzs-" + Math.random().toString(36).slice(2, 5),
        title: `Driver Posho (${selectedPoshoCorridor.name})`,
        category: "driver_allowance",
        amount: tzs,
        currency: "TZS",
        notes: `Fixed Route Posho: ${label}`,
        created_at: nowIso,
      });
    }
    if (usd && usd > 0) {
      added.push({
        id: "rec-" + Date.now() + "-usd-" + Math.random().toString(36).slice(2, 5),
        title: `Driver Posho USD (${selectedPoshoCorridor.name})`,
        category: "driver_allowance",
        amount: usd,
        currency: "USD",
        notes: `Fixed Route Posho: ${label}`,
        created_at: nowIso,
      });
    }
    if (added.length === 0) return;
    setReceipts((prev) => [...prev, ...added]);
    toast.success(`Added Route Posho: ${label}`);
  };

  const handleSaveReconciliation = async (markSurrendered: boolean) => {
    setSubmitting(true);
    try {
      const routePoshoTzs = selectedPoshoCorridor?.driverPosho
        ? selectedPoshoCorridor.driverPosho.tzs +
          Math.round((selectedPoshoCorridor.driverPosho.usd || 0) * exchangeRate)
        : trip.safari_float?.posho_amount || 0;

      const updatedFloat: SafariFloatRecord = {
        dispatched_amount: numDispatched,
        currency,
        disbursed_at: trip.safari_float?.disbursed_at || new Date().toISOString(),
        payment_method: paymentMethod,
        payment_ref: paymentRef.trim() || undefined,
        reference_no: paymentRef.trim() || undefined,
        posho_amount: routePoshoTzs > 0 ? routePoshoTzs : undefined,
        posho_route_label: selectedPoshoCorridor?.driverPosho?.label || trip.safari_float?.posho_route_label,
        posho_corridor_id: selectedPoshoCorridor?.id || undefined,
        surrendered: markSurrendered,
        surrendered_at: markSurrendered
          ? trip.safari_float?.surrendered_at || new Date().toISOString()
          : undefined,
        surrender_status: markSurrendered
          ? balanceTzs === 0
            ? "reconciled"
            : balanceTzs > 0
            ? "refund_due_company"
            : "reimbursement_due_driver"
          : "pending",
        verified_receipts: receipts,
        receipts,
        balance_amount: balanceTzs,
        total_receipts_amount: totalReceiptsTzs,
        reconciliation_notes: reconciliationNotes.trim() || undefined,
      };

      // 1. Fetch current raw trip cargo_description
      const { data: currentTrip } = await supabase
        .from("trips")
        .select("cargo_description, organisation_id")
        .eq("id", trip.id)
        .maybeSingle();

      let meta: Record<string, any> = {};
      if (currentTrip?.cargo_description) {
        const parsed = parseCargoMeta(currentTrip.cargo_description);
        if (parsed) meta = parsed;
      }
      meta.safari_float = updatedFloat;

      const { error: tripErr } = await supabase
        .from("trips")
        .update({
          cargo_description: JSON.stringify(meta),
        })
        .eq("id", trip.id);

      if (tripErr) throw tripErr;

      // 2. If reconciling and there are receipts, synchronize into trip_expenses table
      const targetOrgId = currentTrip?.organisation_id || (trip as any).organisation_id || organisation?.id || profile?.organisation_id;
      if (targetOrgId) {
        // Clean up previous float surrender rows to avoid duplicate rows on re-save
        await (supabase as any)
          .from("trip_expenses")
          .delete()
          .eq("trip_id", trip.id)
          .ilike("notes", "Surrender ya Safari (Float)%");

        if (receipts.length > 0 && markSurrendered) {
          const nowIso = new Date().toISOString();
          const expenseRows = receipts.map((r) => {
            // Map category strictly into DB allowed enum: 'fine', 'receipt', 'toll', 'parking', 'fuel', 'repair', 'other'
            let expenseType: "fine" | "receipt" | "toll" | "parking" | "fuel" | "repair" | "other" = "other";
            if (r.category === "fuel") expenseType = "fuel";
            else if (r.category === "toll") expenseType = "toll";
            else if (r.category === "parking") expenseType = "parking";
            else if (r.category === "fine") expenseType = "fine";
            else if (r.category === "repair" || r.category === "repair_puncture") expenseType = "repair";
            else expenseType = "other";

            return {
              trip_id: trip.id,
              machine_id: trip.machine_id,
              organisation_id: targetOrgId,
              driver_id: trip.driver_id || null,
              expense_type: expenseType,
              title: r.title,
              amount: r.amount,
              currency: r.currency || "TZS",
              reference_number: r.receipt_no || null,
              notes: `Surrender ya Safari (Float) · [${r.category}] ${r.notes || ""}`.trim(),
              occurred_at: r.created_at || (r as any).occurred_at || nowIso,
              created_by: user?.id || null,
            };
          });

          try {
            await (supabase as any).from("trip_expenses").insert(expenseRows);
          } catch (e) {
            console.warn("Notice: trip_expenses sync retained in metadata", e);
          }
        }
      }

      toast.success(
        markSurrendered
          ? balanceTzs > 0
            ? `Surrender complete! Driver owes TZS ${Math.round(balanceTzs).toLocaleString()} refund to company.`
            : balanceTzs < 0
            ? `Surrender complete! Company owes TZS ${Math.round(Math.abs(balanceTzs)).toLocaleString()} reimbursement to driver.`
            : "Surrender complete! Float is perfectly balanced (0 TZS)."
          : "Safari float details saved."
      );
      onOpenChange(false);
      onSaved();
    } catch (err: any) {
      toast.error(`Failed to reconcile safari float: ${err?.message || "Unknown error"}`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <div className="flex items-center justify-between pr-6">
            <DialogTitle className="flex items-center gap-2 text-lg">
              <Wallet className="h-5 w-5 text-amber-600" />
              Safari Float & Road Expense Surrender (Surrender ya Safari)
            </DialogTitle>
          </div>
          <p className="text-xs text-muted-foreground">
            Reconcile advance road money (petty cash & M-Pesa float) with physical receipts surrendered by{" "}
            <strong className="text-foreground">{driver?.full_name || "the driver"}</strong> for route{" "}
            <span className="font-semibold text-foreground">
              {trip.origin || "Origin"} → {trip.destination || "Destination"}
            </span>.
          </p>
        </DialogHeader>

        <div className="space-y-4 pt-2">
          {/* Section 1: Dispatched Float Details */}
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 space-y-3">
            <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-amber-800 dark:text-amber-400">
              <span className="flex items-center gap-1.5">
                <Banknote className="h-4 w-4" /> Dispatched Road Float Advance
              </span>
              <Badge variant="outline" className="text-[10px] bg-background">
                Exchange: 1 USD = {exchangeRate} TZS
              </Badge>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="space-y-1">
                <Label className="text-[11px]">Dispatched Amount</Label>
                <div className="flex items-center gap-1">
                  <Input
                    type="number"
                    min="0"
                    step="1000"
                    value={dispatchedAmount}
                    onChange={(e) => setDispatchedAmount(e.target.value)}
                    className="font-mono font-bold"
                  />
                  <Select value={currency} onValueChange={(v: "TZS" | "USD") => setCurrency(v)}>
                    <SelectTrigger className="w-20 font-bold shrink-0">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="TZS">TZS</SelectItem>
                      <SelectItem value="USD">USD</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="space-y-1">
                <Label className="text-[11px]">Payment Channel</Label>
                <Select value={paymentMethod} onValueChange={(v: any) => setPaymentMethod(v)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="m_pesa">M-Pesa (Vodacom)</SelectItem>
                    <SelectItem value="tigo_pesa">Tigo Pesa (Mixx)</SelectItem>
                    <SelectItem value="airtel_money">Airtel Money</SelectItem>
                    <SelectItem value="cash">Depot Petty Cash</SelectItem>
                    <SelectItem value="bank_transfer">Bank Transfer / Card</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <Label className="text-[11px]">M-Pesa / Cash Ref No</Label>
                <Input
                  placeholder="e.g. QK8912LX4"
                  value={paymentRef}
                  onChange={(e) => setPaymentRef(e.target.value)}
                  className="font-mono text-xs"
                />
              </div>

              <div className="space-y-1">
                <Label className="text-[11px]">Route Posho Model</Label>
                <Select value={selectedPoshoCorridorId} onValueChange={setSelectedPoshoCorridorId}>
                  <SelectTrigger className="text-xs">
                    <SelectValue placeholder="Pick route..." />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No preset route</SelectItem>
                    {allCorridors
                      .filter((c) => c.driverPosho)
                      .map((c) => (
                        <SelectItem key={c.id} value={c.id}>
                          {c.name} ({c.driverPosho?.label})
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>

          {/* Section 2: Real-time Settlement Balance Banner */}
          <div
            className={cn(
              "rounded-xl border p-4 text-sm shadow-xs transition-colors",
              balanceTzs > 0
                ? "border-blue-500/40 bg-blue-500/10 text-blue-900 dark:text-blue-200"
                : balanceTzs < 0
                ? "border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200"
                : "border-emerald-500/40 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200"
            )}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="rounded-full p-2 bg-background/60 shadow-xs">
                  {balanceTzs === 0 ? (
                    <CheckCheck className="h-6 w-6 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Coins className="h-6 w-6 text-primary" />
                  )}
                </div>
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wider opacity-80">
                    Net Settlement Balance (Hali ya Chenji)
                  </div>
                  <div className="text-lg font-black font-mono">
                    {balanceTzs > 0
                      ? `Driver Refund Due to Company: ${formatMoney(balanceTzs)}`
                      : balanceTzs < 0
                      ? `Reimbursement Due to Driver: ${formatMoney(Math.abs(balanceTzs))}`
                      : "Safari Float Fully Reconciled & Balanced (0 TZS)"}
                  </div>
                  <div className="text-xs opacity-90 mt-0.5">
                    {balanceTzs > 0
                      ? "Driver returned with excess cash. Driver must surrender this balance to fleet treasury."
                      : balanceTzs < 0
                      ? "Driver incurred out-of-pocket expenses beyond initial float. Fleet office owes reimbursement."
                      : "Total surrendered road receipts match the advance float perfectly."}
                  </div>
                </div>
              </div>

              <div className="text-right font-mono text-xs border-l border-border/30 pl-4 space-y-1">
                <div>
                  <span className="opacity-70">Dispatched Float: </span>
                  <strong className="text-foreground">{formatMoney(dispatchedTzs)}</strong>
                </div>
                <div>
                  <span className="opacity-70">Road Expenses: </span>
                  <strong className="text-foreground">{formatMoney(totalReceiptsTzs)}</strong>
                </div>
                <div className="text-[10px] opacity-75">
                  ({receipts.length} verified receipts)
                </div>
              </div>
            </div>
          </div>

          {/* Section 3: Quick Add Common Road Expenses */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-muted-foreground uppercase tracking-wider">
                Quick-Add Route Posho &amp; Road Expenses
              </span>
              {selectedPoshoCorridor?.driverPosho && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={addPoshoReceipt}
                  className="h-7 text-xs gap-1 border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 font-semibold"
                >
                  <Plus className="h-3 w-3" /> Add Route Posho ({selectedPoshoCorridor.driverPosho.label})
                </Button>
              )}
            </div>
            <div className="flex flex-wrap gap-2 text-xs">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 text-xs gap-1 border-border hover:border-primary/40"
                onClick={() => quickAdd("Boma Truck Parking (Manyoni / Morogoro)", "parking", 15000, "TZS")}
              >
                + Boma Parking (15,000 TZS)
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 text-xs gap-1 border-border hover:border-primary/40"
                onClick={() => quickAdd("Kuziba Pancha / Tyre Puncture", "repair_puncture", 20000, "TZS")}
              >
                + Tyre Puncture / Pancha (20,000 TZS)
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 text-xs gap-1 border-border hover:border-primary/40"
                onClick={() => quickAdd("Ushuru wa Halmashauri / Municipal Gate", "toll", 10000, "TZS")}
              >
                + Council Gate Ushuru (10,000 TZS)
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 text-xs gap-1 border-border hover:border-primary/40"
                onClick={() => quickAdd("Border Escort / Clearing Agent Fee", "other", 50000, "TZS")}
              >
                + Border Escort Agent (50,000 TZS)
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 text-xs gap-1 border-border hover:border-primary/40"
                onClick={() => quickAdd("Gari Osha / Truck Wash", "other", 25000, "TZS")}
              >
                + Truck Wash (25,000 TZS)
              </Button>
            </div>
          </div>

          {/* Section 4: Add New Receipt Form */}
          <div className="rounded-xl border border-border bg-muted/30 p-3 space-y-3">
            <span className="text-xs font-semibold uppercase tracking-wider text-primary flex items-center gap-1.5">
              <Receipt className="h-3.5 w-3.5" /> Add Individual Surrendered Receipt / Ticket
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-6 gap-2 text-xs">
              <div className="sm:col-span-2 space-y-1">
                <Label className="text-[11px]">Expense Description *</Label>
                <Input
                  placeholder="e.g. Weighbridge re-weigh / TAZARA parking"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                />
              </div>

              <div className="space-y-1">
                <Label className="text-[11px]">Category</Label>
                <Select value={newCategory} onValueChange={(v: any) => setNewCategory(v)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="parking">Parking</SelectItem>
                    <SelectItem value="toll">Road Toll / Ushuru</SelectItem>
                    <SelectItem value="repair_puncture">Tyre / Puncture</SelectItem>
                    <SelectItem value="driver_allowance">Posho / Food</SelectItem>
                    <SelectItem value="weighbridge">Weighbridge</SelectItem>
                    <SelectItem value="fine">Traffic Fine</SelectItem>
                    <SelectItem value="other">Other Misc</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <Label className="text-[11px]">Amount *</Label>
                <div className="flex items-center gap-1">
                  <Input
                    type="number"
                    min="0"
                    placeholder="Amount"
                    value={newAmount}
                    onChange={(e) => setNewAmount(e.target.value)}
                    className="font-mono"
                  />
                  <Select value={newCurrency} onValueChange={(v: "TZS" | "USD") => setNewCurrency(v)}>
                    <SelectTrigger className="w-16 font-bold shrink-0">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="TZS">TZS</SelectItem>
                      <SelectItem value="USD">USD</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="space-y-1">
                <Label className="text-[11px]">Receipt / Voucher #</Label>
                <Input
                  placeholder="Ticket #"
                  value={newReceiptNo}
                  onChange={(e) => setNewReceiptNo(e.target.value)}
                  className="font-mono text-xs"
                />
              </div>

              <div className="flex items-end">
                <Button
                  type="button"
                  onClick={addReceipt}
                  className="w-full h-9 text-xs gap-1 font-semibold"
                >
                  <Plus className="h-3.5 w-3.5" /> Add
                </Button>
              </div>
            </div>
          </div>

          {/* Section 5: List of Surrendered Receipts */}
          <div className="rounded-xl border border-border bg-card p-3 space-y-2">
            <div className="flex items-center justify-between text-xs pb-1 border-b border-border">
              <span className="font-bold text-foreground uppercase tracking-wider flex items-center gap-1.5">
                <Receipt className="h-4 w-4 text-primary" /> Surrendered Receipts & Vouchers ({receipts.length})
              </span>
              <span className="font-mono font-semibold text-foreground">
                Total: {formatMoney(totalReceiptsTzs)}
              </span>
            </div>

            {receipts.length === 0 ? (
              <div className="text-center py-6 text-xs text-muted-foreground">
                No receipts recorded yet. Click quick-add buttons above or type receipt details to begin reconciliation.
              </div>
            ) : (
              <div className="max-h-60 overflow-y-auto space-y-1.5 divide-y divide-border/40 pr-1 text-xs">
                {receipts.map((r, idx) => {
                  const isUsd = r.currency === "USD";
                  const amtTzs = isUsd ? r.amount * exchangeRate : r.amount;
                  return (
                    <div key={r.id || idx} className="pt-1.5 first:pt-0 flex items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-semibold text-foreground">{r.title}</span>
                          <Badge variant="outline" className="text-[9px] px-1 py-0 capitalize">
                            {String(r?.category || "other").replace(/_/g, " ")}
                          </Badge>
                          {r.receipt_no && (
                            <span className="text-[10px] font-mono bg-muted px-1 py-0.5 rounded text-muted-foreground">
                              #{r.receipt_no}
                            </span>
                          )}
                        </div>
                        {r.notes && (
                          <div className="text-[10px] text-muted-foreground line-clamp-1">{r.notes}</div>
                        )}
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <div className="text-right font-mono">
                          <span className="font-bold text-foreground">
                            {isUsd ? `$${r.amount.toFixed(2)} USD` : `${Math.round(r.amount).toLocaleString()} TZS`}
                          </span>
                          {isUsd && (
                            <span className="text-[10px] text-muted-foreground block">
                              ≈ {Math.round(amtTzs).toLocaleString()} TZS
                            </span>
                          )}
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                          onClick={() => removeReceipt(r.id)}
                          title="Remove receipt"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Section 6: Reconciliation Notes */}
          <div className="space-y-1">
            <Label className="text-xs">Reconciliation / Surrender Remarks (Maoni ya Surrender)</Label>
            <Input
              placeholder="e.g. Driver surrendered 15,000 TZS balance to cashier Jane / Discrepancy explained by detour"
              value={reconciliationNotes}
              onChange={(e) => setReconciliationNotes(e.target.value)}
              className="text-xs"
            />
          </div>
        </div>

        <DialogFooter className="flex sm:justify-between items-center gap-2 pt-2 border-t border-border">
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
              disabled={submitting}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="outline"
              className="gap-1.5"
              onClick={() => setPrintVoucherOpen(true)}
            >
              <Printer className="h-4 w-4" />
              Print Cashier Voucher
            </Button>
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={submitting}
              onClick={() => handleSaveReconciliation(false)}
            >
              Save Draft
            </Button>
            <Button
              type="button"
              disabled={submitting}
              className={cn(
                "gap-1.5 font-bold shadow-xs",
                balanceTzs === 0
                  ? "bg-emerald-600 hover:bg-emerald-700 text-white"
                  : "bg-primary text-primary-foreground hover:bg-primary/90"
              )}
              onClick={() => handleSaveReconciliation(true)}
            >
              {submitting && <Loader2 className="h-4 w-4 animate-spin mr-1" />}
              <CheckCheck className="h-4 w-4" />
              Complete & Reconcile Surrender
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>

      {/* Printable Safari Float Settlement Voucher Dialog */}
      {printVoucherOpen && (
        <Dialog open={printVoucherOpen} onOpenChange={setPrintVoucherOpen}>
          <DialogContent className="sm:max-w-3xl max-h-[92vh] overflow-y-auto p-4 sm:p-6">
            <div id="printable-safari-voucher" className="space-y-5 bg-white text-slate-900 p-2">
              {/* Header */}
              <div className="border-b-2 border-slate-900 pb-3 flex justify-between items-start gap-3">
                <div className="flex items-start gap-3">
                  <CompanyBrandLogo
                    logoUrl={organisation?.logo_url}
                    companyName={organisation?.name || "LOGISTIXWARE LOGISTICS LIMITED"}
                    className="h-14 w-14 rounded-lg border border-slate-200"
                  />
                  <div>
                    <h2 className="text-xl font-black uppercase tracking-wider text-slate-900">
                      {organisation?.name || "LOGISTIXWARE LOGISTICS LIMITED"}
                    </h2>
                    <p className="text-xs text-slate-600 font-medium">
                      Commercial Fleet Operations · Road Cash &amp; Safari Float Reconciliation
                    </p>
                    <p className="text-[11px] text-slate-600 mt-0.5">
                      {resolveCompanyContactDetails(organisation).address}
                    </p>
                    <p className="text-[10.5px] text-slate-500 font-mono mt-0.5">
                      Tel: {resolveCompanyContactDetails(organisation).phone} · Email:{" "}
                      {resolveCompanyContactDetails(organisation).email} · Official Settlement Voucher
                    </p>
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-xs font-mono font-bold bg-slate-900 text-white px-2.5 py-1 rounded">
                    VOUCHER #{trip.id ? `VCH-${trip.id.slice(0, 8).toUpperCase()}` : "VCH-FLOAT"}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1 font-mono">
                    Date: {formatDate(new Date().toISOString())}
                  </div>
                </div>
              </div>

              {/* Trip & Driver Assignment Info */}
              <div className="grid grid-cols-2 gap-4 text-xs bg-slate-50 p-3 rounded-lg border border-slate-200">
                <div>
                  <div className="text-[10px] uppercase font-bold text-slate-500 tracking-wider">Trip Particulars</div>
                  <div className="mt-1 font-semibold text-slate-900">
                    Route: <span className="font-bold">{trip.origin || "Dar es Salaam"} ➔ {trip.destination || "Destination"}</span>
                  </div>
                  <div className="text-slate-600 mt-0.5">
                    Vehicle: <strong className="font-mono">{trip.machine?.plate_number || trip.machine?.name || "Truck"}</strong>
                  </div>
                  {trip.corridor_name && (
                    <div className="text-slate-600 mt-0.5">
                      Corridor: <span className="font-medium">{trip.corridor_name}</span>
                    </div>
                  )}
                </div>
                <div>
                  <div className="text-[10px] uppercase font-bold text-slate-500 tracking-wider">Driver &amp; Cashier Details</div>
                  <div className="mt-1 font-semibold text-slate-900">
                    Driver: <span className="font-bold">{driver?.full_name || "Assigned Driver"}</span>
                  </div>
                  <div className="text-slate-600 mt-0.5">
                    Disbursed Via: <span className="capitalize">{String(paymentMethod || "cash").replace(/_/g, " ")}</span>
                    {paymentRef && <span className="font-mono text-[11px]"> ({paymentRef})</span>}
                  </div>
                  <div className="text-slate-600 mt-0.5 font-mono">
                    Dispatched Float: <strong>{formatMoney(dispatchedTzs)}</strong>
                  </div>
                  {selectedPoshoCorridor?.driverPosho && (
                    <div className="text-emerald-700 mt-0.5 font-semibold">
                      Route Posho: {selectedPoshoCorridor.driverPosho.label}
                    </div>
                  )}
                </div>
              </div>

              {/* Receipts Table */}
              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5 flex justify-between items-center">
                  <span>Surrendered Road Receipts &amp; Allowances</span>
                  <span className="font-mono text-[11px] text-slate-500">{receipts.length} verified item(s)</span>
                </div>
                <table className="w-full text-xs text-left border border-slate-200 rounded">
                  <thead className="bg-slate-100 text-slate-700 font-bold uppercase text-[10px] tracking-wider">
                    <tr>
                      <th className="p-2 w-8 text-center">#</th>
                      <th className="p-2">Description / Expense Item</th>
                      <th className="p-2 w-28">Category</th>
                      <th className="p-2 w-24">Receipt #</th>
                      <th className="p-2 text-right w-32">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {receipts.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="p-4 text-center text-slate-400 italic">
                          No receipts surrendered for this trip.
                        </td>
                      </tr>
                    ) : (
                      receipts.map((r, idx) => (
                        <tr key={r.id || idx}>
                          <td className="p-2 text-center text-slate-400 font-mono text-[11px]">{idx + 1}</td>
                          <td className="p-2 font-medium text-slate-900">{r.title}</td>
                          <td className="p-2 capitalize text-slate-600 text-[11px]">{String(r?.category || "other").replace(/_/g, " ")}</td>
                          <td className="p-2 font-mono text-slate-600 text-[11px]">{r.receipt_no || "—"}</td>
                          <td className="p-2 text-right font-mono font-semibold text-slate-900">
                            {formatMoney(r.amount, r.currency)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {/* Financial Settlement Box */}
              <div className="flex justify-end text-xs">
                <div className="w-80 rounded-xl border border-slate-300 bg-slate-50 p-3.5 space-y-2">
                  <div className="flex justify-between text-slate-600">
                    <span>Initial Safari Advance:</span>
                    <span className="font-mono font-bold text-slate-900">{formatMoney(dispatchedTzs)}</span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>Approved Road Receipts:</span>
                    <span className="font-mono font-bold text-slate-900">-{formatMoney(totalReceiptsTzs)}</span>
                  </div>
                  <div className="border-t-2 border-slate-900 pt-2 flex justify-between font-bold text-sm">
                    <span>
                      {balanceTzs > 0
                        ? "Cash Returned to Office:"
                        : balanceTzs < 0
                        ? "Office Reimbursement Due:"
                        : "Net Balance Due:"}
                    </span>
                    <span className="font-mono text-base font-black">
                      {balanceTzs !== 0 ? formatMoney(Math.abs(balanceTzs)) : "0 TZS (Balanced)"}
                    </span>
                  </div>
                </div>
              </div>

              {/* Signatures & Stamps */}
              <div className="grid grid-cols-3 gap-4 pt-6 border-t border-slate-200 text-xs">
                <div className="border border-slate-200 rounded-lg p-3 bg-slate-50/50 space-y-10">
                  <div className="text-[10px] font-bold uppercase text-slate-500">1. Commercial Driver Sign-off</div>
                  <div className="border-t border-dashed border-slate-400 pt-1 text-[10px] text-slate-600">
                    Name: <strong>{driver?.full_name || "Driver"}</strong>
                    <br />Date: ________________________
                  </div>
                </div>
                <div className="border border-slate-200 rounded-lg p-3 bg-slate-50/50 space-y-10">
                  <div className="text-[10px] font-bold uppercase text-slate-500">2. Fleet Cashier / Accountant</div>
                  <div className="border-t border-dashed border-slate-400 pt-1 text-[10px] text-slate-600">
                    Received &amp; Verified By
                    <br />Date: ________________________
                  </div>
                </div>
                <div className="border border-slate-200 rounded-lg p-3 bg-slate-50/50 space-y-10">
                  <div className="text-[10px] font-bold uppercase text-slate-500">3. Operations Manager Stamp</div>
                  <div className="border-t border-dashed border-slate-400 pt-1 text-[10px] text-slate-600">
                    Approved for Trip Close
                    <br />Date: ________________________
                  </div>
                </div>
              </div>
            </div>

            <DialogFooter className="gap-2 pt-3 print:hidden">
              <Button variant="outline" onClick={() => setPrintVoucherOpen(false)}>
                Close
              </Button>
              <Button
                onClick={() =>
                  printDomElementCleanly(document.getElementById("printable-safari-voucher"), {
                    title: `Safari_Float_Voucher_${trip.id?.slice(0, 8) || "FLOAT"}`,
                    orientation: "portrait",
                  })
                }
                className="gap-1.5 shadow-xs"
              >
                <Printer className="h-4 w-4" /> Print / Save Voucher PDF
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </Dialog>
  );
}
