import { ConsolidatedInvoiceModal } from "@/components/fleet/ConsolidatedInvoiceModal";
import { useEffect, useState, useMemo } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { PageLoader, EmptyState } from "@/components/PageLoader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatMoney, formatDate, formatNumber } from "@/lib/format";
import { convertToTzs } from "@/services/crossBorderCorridors";
import {
  parsePaymentTerms,
  formatPaymentScheduleSummary,
  type ParsedPaymentTerms,
} from "@/lib/payment-terms";
import {
  parseCargoMeta,
  extractCleanCargo,
  SAFE_MACHINE_COLUMNS,
  SAFE_DRIVER_COLUMNS,
  parseMachine,
  parseDriver,
  type FleetVehicle,
  type FleetDriver,
} from "@/lib/fleet-metadata";
import { FinanceNavHeader } from "./FinanceNavHeader";
import {
  Route,
  Search,
  Filter,
  DollarSign,
  TrendingUp,
  TrendingDown,
  Truck,
  ArrowUpRight,
  FileSpreadsheet,
  CheckCircle2,
  Clock,
  FileText,
  Layers,
  Wallet,
  ShieldCheck,
  FileCheck2,
  Pencil,
  Coins,
  CreditCard,
  Fuel,
} from "lucide-react";
import { toast } from "sonner";
import {
  SafariFloatSurrenderDialog,
  TripFormDialog,
  parseTripRecord,
  type Trip,
} from "@/pages/fleet/Trips";
import { TripExpensesListDialog } from "@/components/TripExpensesListDialog";
import { getOrganisationFuelLedger } from "@/services/financeService";
import {
  listFuelRequisitions,
  computeFuelRequisitionFinanceSummary,
  parseFuelOrderMetaFromNotes,
} from "@/services/fuelRequisitionService";
import { isEnterpriseFleet } from "@/lib/fleetTiers";

interface TripFinancialRecord {
  id: string;
  origin: string;
  destination: string;
  cargo: string;
  startDate: string;
  vehiclePlate: string;
  vehicleName: string;
  status: string;
  revenue: number;
  fuelCost: number;
  expenses: number;
  totalCost: number;
  netMargin: number;
  marginPct: number;
  kmDriven: number;
  isInvoiced: boolean;
  paymentTerms: string;
  paymentPlan: ParsedPaymentTerms;
  safariFloat?: any;
  podStatus?: "verified" | "submitted" | "pending";
  driverName?: string;
  driverPhone?: string;
  rawTrip?: any;
}

export default function FinanceTrips() {
  const { organisation } = useAuth();
  const [loading, setLoading] = useState(true);
  const [records, setRecords] = useState<TripFinancialRecord[]>([]);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [selectedTripIds, setSelectedTripIds] = useState<string[]>([]);
  const [consolidatedModalOpen, setConsolidatedModalOpen] = useState(false);
  const [rawTrips, setRawTrips] = useState<any[]>([]);
  const [activeInvoices, setActiveInvoices] = useState<any[]>([]);

  // Safari Float Surrender Dialog state
  const [surrenderTrip, setSurrenderTrip] = useState<Trip | null>(null);
  const [surrenderDriver, setSurrenderDriver] = useState<any>(null);

  // Finance Trip Edit & Expenses state
  const [machines, setMachines] = useState<FleetVehicle[]>([]);
  const [drivers, setDrivers] = useState<FleetDriver[]>([]);
  const [editingTrip, setEditingTrip] = useState<Trip | null>(null);
  const [expensesTrip, setExpensesTrip] = useState<Trip | null>(null);
  const [pendingFuelAlloc, setPendingFuelAlloc] = useState<{ count: number; totalTzs: number }>({
    count: 0,
    totalTzs: 0,
  });

  const isEnterprise = isEnterpriseFleet(organisation);

  const loadData = async () => {
    if (!organisation?.id) return;
    setLoading(true);
    try {
      const [
        { data: trips },
        { data: tripExps },
        { data: invoices },
        { data: machRows },
        { data: drvRows },
        fuelLedger,
        fuelReqs,
      ] = await Promise.all([
        (supabase as any)
          .from("trips")
          .select(`
            id,
            origin,
            destination,
            purpose,
            cargo_description,
            start_at,
            end_at,
            status,
            cost,
            start_odo,
            end_odo,
            fuel_used_l,
            machine_id,
            driver_id,
            machines:machines(id, name, plate_number),
            drivers:drivers(id, full_name, phone)
          `)
          .eq("organisation_id", organisation.id)
          .order("start_at", { ascending: false }),

        (supabase as any)
          .from("trip_expenses")
          .select("trip_id, amount, expense_type, currency")
          .eq("organisation_id", organisation.id),

        (supabase as any)
          .from("finance_invoices")
          .select("id, invoice_number, trip_id, total_amount, paid_amount, currency, status, notes")
          .eq("organisation_id", organisation.id),

        supabase
          .from("machines")
          .select(SAFE_MACHINE_COLUMNS)
          .eq("organisation_id", organisation.id)
          .order("name"),

        supabase
          .from("drivers")
          .select(SAFE_DRIVER_COLUMNS)
          .eq("organisation_id", organisation.id)
          .eq("status", "active")
          .order("full_name"),

        getOrganisationFuelLedger(organisation.id).catch(() => ({ logs: [], machines: [], stats: null })),
        isEnterprise ? listFuelRequisitions(organisation.id).catch(() => []) : Promise.resolve([]),
      ]);

      setMachines((machRows ?? []).map(parseMachine));
      setDrivers((drvRows ?? []).map(parseDriver));

      const reqFinSummary = computeFuelRequisitionFinanceSummary(fuelReqs || []);
      setPendingFuelAlloc({
        count: reqFinSummary.pendingAllocationCount,
        totalTzs: reqFinSummary.pendingAllocationTzs,
      });

      // Aggregate canonical fuel_logs cost (TZS) per trip so FinanceTrips matches FuelAccounts & FinanceFuel 1:1
      const tripByShortId = new Map<string, string>();
      (trips || []).forEach((t: any) => {
        if (t?.id) tripByShortId.set(String(t.id).slice(0, 8).toLowerCase(), t.id);
      });
      const reqByLogId = new Map<string, any>();
      (fuelReqs || []).forEach((r) => {
        if (r.fuel_log_id) reqByLogId.set(r.fuel_log_id, r);
      });
      const canonicalTripFuelCostMap = new Map<string, number>();
      const seenFuelLogIds = new Set<string>();
      (fuelLedger.logs || []).forEach((log: any) => {
        if (!log?.id || seenFuelLogIds.has(log.id)) return;
        seenFuelLogIds.add(log.id);
        const linkedReq = reqByLogId.get(log.id);
        const parsedNotes = parseFuelOrderMetaFromNotes(log.notes);
        const resolvedTripId =
          linkedReq?.allocated_trip_id ||
          log.trip_id ||
          (parsedNotes.tripTagId ? tripByShortId.get(parsedNotes.tripTagId) : null) ||
          null;
        if (resolvedTripId) {
          const tzs = convertToTzs(Number(log.fuel_cost || 0), log.currency);
          canonicalTripFuelCostMap.set(
            resolvedTripId,
            (canonicalTripFuelCostMap.get(resolvedTripId) || 0) + tzs
          );
        }
      });

      // Map trip expenses with multi-currency conversion (-> TZS)
      const expenseMap = new Map<string, number>();
      (tripExps || []).forEach((e: any) => {
        if (e.trip_id) {
          const amtTzs = convertToTzs(Number(e.amount || 0), e.currency);
          expenseMap.set(e.trip_id, (expenseMap.get(e.trip_id) || 0) + amtTzs);
        }
      });

      setRawTrips(trips || []);

      // Map invoice revenues linked to trips (normalized to TZS, excluding cancelled, splitting consolidated invoices)
      const activeInvoicesList = (invoices || []).filter((inv: any) => inv && inv.status !== "cancelled");
      setActiveInvoices(activeInvoicesList);
      const invoiceRevMap = new Map<string, number>();
      const invoicedTripSet = new Set<string>();
      const activeInvoiceIds = new Set<string>();
      const activeInvoiceNumbers = new Set<string>();
      activeInvoicesList.forEach((inv: any) => {
        if (inv.id) activeInvoiceIds.add(String(inv.id));
        if (inv.invoice_number) activeInvoiceNumbers.add(String(inv.invoice_number).trim().toUpperCase());
        const invTotalTzs = convertToTzs(Number(inv.total_amount || 0), inv.currency);

        if (inv.notes?.includes("[CONSOLIDATED_TRIPS:")) {
          try {
            const match = inv.notes.match(/\[CONSOLIDATED_TRIPS:(.*?)\]/);
            if (match && match[1]) {
              const ids = JSON.parse(match[1]);
              if (Array.isArray(ids) && ids.length > 0) {
                const perTripShare = Math.round(invTotalTzs / ids.length);
                ids.forEach((id: string) => {
                  invoicedTripSet.add(id);
                  invoiceRevMap.set(id, (invoiceRevMap.get(id) || 0) + perTripShare);
                });
                return;
              }
            }
          } catch {
            // Ignore malformed consolidated trip metadata
          }
        }
        if (inv.trip_id) {
          invoicedTripSet.add(inv.trip_id);
          invoiceRevMap.set(inv.trip_id, (invoiceRevMap.get(inv.trip_id) || 0) + invTotalTzs);
        }
      });

      const parsed: TripFinancialRecord[] = (trips || []).map((t: any) => {
        const meta = parseCargoMeta(t.cargo_description);
        const cargoText = extractCleanCargo(t.cargo_description, t.purpose || meta?.purpose);
        const rate = Number(meta?.exchange_rate) || 2600;
        const sFloat: any = meta?.safari_float;

        // Sub-expenses from expenseMap or fallback to metadata expenses & safari_float
        let subExpenses = expenseMap.get(t.id) || 0;
        if (subExpenses === 0) {
          if (Array.isArray(meta?.expenses) && meta.expenses.length > 0) {
            subExpenses = meta.expenses.reduce((sum: number, exp: any) => {
              const isExpUsd = (exp.currency || meta?.currency || "").toUpperCase() === "USD";
              const amt = Number(exp.amount ?? exp.amountUsd ?? exp.amountTzs) || 0;
              return sum + (isExpUsd ? amt * rate : amt);
            }, 0);
          }
          // Also factor in Safari Float road expenses if not yet in trip_expenses
          if (sFloat) {
            const floatReceipts = sFloat.verified_receipts || sFloat.receipts || [];
            if (Array.isArray(floatReceipts) && floatReceipts.length > 0) {
              const receiptsTotal = floatReceipts.reduce((sum: number, r: any) => {
                const isRUsd = (r.currency || "").toUpperCase() === "USD";
                const amt = Number(r.amount) || 0;
                return sum + (isRUsd ? amt * rate : amt);
              }, 0);
              subExpenses += receiptsTotal;
            } else if (Number(sFloat.dispatched_amount) > 0) {
              const isFUsd = (sFloat.currency || "").toUpperCase() === "USD";
              const amt = Number(sFloat.dispatched_amount) || 0;
              subExpenses += (isFUsd ? amt * rate : amt);
            }
          }
        }

        // Fuel cost calculation: prefer canonical fuel_logs linked to this trip (1:1 with FuelAccounts & FinanceFuel)
        const fuelL = Number(t.fuel_used_l || 0);
        const canonicalFuelCost = canonicalTripFuelCostMap.get(t.id) || 0;
        let fuelCost = 0;
        if (canonicalFuelCost > 0) {
          fuelCost = canonicalFuelCost;
        } else if (Number(t.cost || 0) > 0) {
          fuelCost = Number(t.cost);
        } else if (fuelL > 0) {
          fuelCost = fuelL * 3100;
        }

        // Total operational expenses
        const totalExpenses = Math.round(fuelCost + subExpenses);

        // Revenue: linked invoice or contracted client freight price (no artificial estimates)
        let revenue = invoiceRevMap.get(t.id) || 0;
        if (!revenue && meta?.client_billing_amount) {
          const cur = meta.billing_currency || meta.currency || "TZS";
          revenue = convertToTzs(Number(meta.client_billing_amount), cur, rate);
        }

        const km = (t.end_odo && t.start_odo && t.end_odo > t.start_odo) ? (t.end_odo - t.start_odo) : 0;
        const netMargin = revenue - totalExpenses;
        const marginPct = revenue > 0 ? Math.round((netMargin / revenue) * 100) : 0;

        const driverObj = Array.isArray(t.drivers) ? t.drivers[0] : t.drivers;

        // POD status determination
        let podStatus: "verified" | "submitted" | "pending" = "pending";
        if (meta?.pod_verified || meta?.pod_status === "verified" || t.cargo_description?.includes("[POD_VERIFIED]")) {
          podStatus = "verified";
        } else if (meta?.pod_submitted || meta?.pod_url || meta?.pod_status === "submitted" || t.cargo_description?.includes("[POD_SUBMITTED]")) {
          podStatus = "submitted";
        }

        const paymentTermsStr = meta?.payment_terms || "Upon Delivery & Offloading";
        const paymentPlan = parsePaymentTerms(paymentTermsStr, {
          totalAmount: revenue,
          currency: "TZS",
          startDate: t.start_at || new Date().toISOString(),
          estimatedReturnDate: meta?.estimated_return_at || null,
          estimatedTurnaroundDays: meta?.est_hours ? Math.max(1, Math.round(Number(meta.est_hours) / 24)) : 2,
        });

        return {
          id: t.id,
          origin: t.origin || "Origin",
          destination: t.destination || "Destination",
          cargo: cargoText,
          startDate: t.start_at || new Date().toISOString(),
          vehiclePlate: t.machines?.plate_number || t.machines?.name || "Fleet Vehicle",
          vehicleName: t.machines?.name || "Vehicle",
          status: t.status || "completed",
          revenue,
          fuelCost: Math.round(fuelCost),
          expenses: Math.round(subExpenses),
          totalCost: totalExpenses,
          netMargin,
          marginPct,
          kmDriven: km,
          isInvoiced:
            invoicedTripSet.has(t.id) ||
            (Boolean(meta?.invoice_id) && activeInvoiceIds.has(String(meta.invoice_id))) ||
            (Boolean(meta?.invoice_number) &&
              activeInvoiceNumbers.has(String(meta.invoice_number).trim().toUpperCase())),
          paymentTerms: paymentPlan.rawTerms,
          paymentPlan,
          safariFloat: sFloat || (t as any).safari_float || null,
          podStatus,
          driverName: driverObj?.full_name || undefined,
          driverPhone: driverObj?.phone || undefined,
          rawTrip: t,
        };
      });

      setRecords(parsed);
    } catch (err) {
      console.error("Failed to load trip financials:", err);
      toast.error("Failed to load trip financials");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    const handleSync = () => void loadData();
    window.addEventListener("mc_fuel_updated", handleSync);
    return () => window.removeEventListener("mc_fuel_updated", handleSync);
  }, [organisation?.id, isEnterprise]);

  const metrics = useMemo(() => {
    let totalRevenue = 0;
    let totalCost = 0;
    let netProfit = 0;
    let unbilledCount = 0;

    records.forEach((r) => {
      totalRevenue += r.revenue;
      totalCost += r.totalCost;
      netProfit += r.netMargin;
      if (!r.isInvoiced) unbilledCount++;
    });

    const avgMarginPct = totalRevenue > 0 ? Math.round((netProfit / totalRevenue) * 100) : 0;

    return { totalRevenue, totalCost, netProfit, avgMarginPct, count: records.length, unbilledCount };
  }, [records]);

  const filtered = useMemo(() => {
    return records.filter((r) => {
      if (statusFilter === "unbilled" && r.isInvoiced) return false;
      if (statusFilter === "invoiced" && !r.isInvoiced) return false;
      if (
        statusFilter !== "all" &&
        statusFilter !== "unbilled" &&
        statusFilter !== "invoiced" &&
        r.status !== statusFilter
      ) {
        return false;
      }
      if (search.trim()) {
        const q = search.toLowerCase();
        const matchRoute = `${r.origin} ${r.destination}`.toLowerCase().includes(q);
        const matchPlate = r.vehiclePlate.toLowerCase().includes(q);
        const matchCargo = r.cargo.toLowerCase().includes(q);
        const matchTerms = r.paymentTerms.toLowerCase().includes(q);
        if (!matchRoute && !matchPlate && !matchCargo && !matchTerms) return false;
      }
      return true;
    });
  }, [records, statusFilter, search]);

  const handleExportCSV = () => {
    if (!filtered.length) {
      toast.info("No records to export.");
      return;
    }

    const headers = [
      "Date",
      "Route",
      "Vehicle",
      "Cargo",
      "Revenue (TZS)",
      "Payment Terms",
      "Advance Due (TZS)",
      "Balance Due (TZS)",
      "Due Date",
      "Total Cost (TZS)",
      "Net Margin (TZS)",
      "Margin %",
      "Status",
    ];
    const rows = filtered.map((r) => [
      r.startDate.slice(0, 10),
      `"${r.origin} -> ${r.destination}"`,
      `"${r.vehiclePlate}"`,
      `"${r.cargo.replace(/"/g, '""')}"`,
      r.revenue,
      `"${r.paymentTerms.replace(/"/g, '""')}"`,
      r.paymentPlan.advanceAmount,
      r.paymentPlan.balanceAmount,
      r.paymentPlan.dueDate,
      r.totalCost,
      r.netMargin,
      `${r.marginPct}%`,
      r.status,
    ]);

    const csvContent = "data:text/csv;charset=utf-8," + [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `trip_profitability_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success("Trip profitability exported to CSV");
  };

  if (loading) return <PageLoader />;

  return (
    <div className="space-y-6 p-6">
      <FinanceNavHeader
        title="Trip Revenue & Profitability"
        subtitle="Freight contract earnings, en-route disbursements, driver per diems, and trip operating margins."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={handleExportCSV} className="gap-1.5">
              <FileSpreadsheet className="h-4 w-4" />
              Export CSV
            </Button>
            <Button size="sm" asChild className="gap-1.5">
              <Link to="/fleet/trips">
                <Route className="h-4 w-4" />
                Manage Trips
              </Link>
            </Button>
          </>
        }
      />

      {/* Pending Fuel Allocation Alert (prevents artificially inflated trip margins) */}
      {isEnterprise && pendingFuelAlloc.count > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-500/30 bg-sky-500/5 px-4 py-3 text-xs shadow-sm">
          <div className="flex items-center gap-2.5 text-foreground">
            <Fuel className="h-4 w-4 text-sky-600 shrink-0" />
            <span>
              <strong>{pendingFuelAlloc.count} confirmed fuel transaction(s)</strong> totalling{" "}
              <strong className="font-mono text-sky-700 dark:text-sky-400">
                {formatMoney(pendingFuelAlloc.totalTzs)}
              </strong>{" "}
              are posted to Truck Accounts but still awaiting Trip Allocation — allocate them so Trip P&amp;L margins reflect actual fuel burn.
            </span>
          </div>
          <Button size="sm" variant="outline" asChild className="h-7 text-xs border-sky-500/40 text-sky-700">
            <Link to="/fleet/fuel-requisition?tab=pending-allocation">Allocate Pending Fuel →</Link>
          </Button>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-medium uppercase tracking-wider">Freight Revenue</span>
            <DollarSign className="h-4 w-4 text-emerald-500" />
          </div>
          <p className="mt-2 text-2xl font-bold tracking-tight text-emerald-600">
            {formatMoney(metrics.totalRevenue)}
          </p>
          <p className="text-xs text-muted-foreground mt-1">
            Across {metrics.count} commercial dispatches
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-medium uppercase tracking-wider">Trip Operating Costs</span>
            <TrendingDown className="h-4 w-4 text-rose-500" />
          </div>
          <p className="mt-2 text-2xl font-bold tracking-tight text-rose-600">
            {formatMoney(metrics.totalCost)}
          </p>
          <p className="text-xs text-muted-foreground mt-1">
            Fuel, road tolls, driver allowances & border fees
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-medium uppercase tracking-wider">Net Freight Margin</span>
            <TrendingUp className="h-4 w-4 text-primary" />
          </div>
          <p className="mt-2 text-2xl font-bold tracking-tight text-primary">
            {formatMoney(metrics.netProfit)}
          </p>
          <p className="text-xs text-muted-foreground mt-1">
            Gross freight operating profit
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-medium uppercase tracking-wider">Average Margin %</span>
            <ArrowUpRight className="h-4 w-4 text-teal-500" />
          </div>
          <p className="mt-2 text-2xl font-bold tracking-tight text-teal-600">
            {metrics.avgMarginPct}%
          </p>
          <p className="text-xs text-muted-foreground mt-1">
            {metrics.unbilledCount > 0 ? (
              <span className="text-amber-600 dark:text-amber-400 font-medium">
                {metrics.unbilledCount} pending commercial invoice
              </span>
            ) : (
              "All trips invoiced & accounted"
            )}
          </p>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4 shadow-sm">
        <div className="flex flex-1 flex-wrap items-center gap-3 min-w-[280px]">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search by route, vehicle, cargo..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9"
            />
          </div>

          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-[200px]">
              <Filter className="h-4 w-4 mr-2 text-muted-foreground" />
              <SelectValue placeholder="Trip Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Trips</SelectItem>
              <SelectItem value="unbilled">Pending Invoice (Unbilled)</SelectItem>
              <SelectItem value="invoiced">Invoiced Trips</SelectItem>
              <SelectItem value="completed">Status: Completed</SelectItem>
              <SelectItem value="in_transit">Status: In Transit</SelectItem>
              <SelectItem value="planned">Status: Planned</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="text-xs font-medium text-muted-foreground">
          Showing {filtered.length} of {records.length} trips
        </div>
      </div>

      {/* Trips Profitability Table */}
      {filtered.length === 0 ? (
        <EmptyState
          icon={<Route className="h-6 w-6 text-muted-foreground" />}
          title="No trip records found"
          description={
            search || statusFilter !== "all"
              ? "Try adjusting your filters or search keywords."
              : "No freight trips have been dispatched yet. Dispatch trips to analyze voyage margins."
          }
          action={
            <Button size="sm" asChild>
              <Link to="/fleet/trips">
                <Route className="h-4 w-4 mr-1.5" />
                Go to Trips Manager
              </Link>
            </Button>
          }
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="py-3 px-3 w-10 text-center">
                    <input
                      type="checkbox"
                      checked={selectedTripIds.length > 0 && selectedTripIds.length === filtered.filter(f => !f.isInvoiced).length}
                      onChange={() => {
                        const unbilled = filtered.filter(f => !f.isInvoiced).map(f => f.id);
                        if (selectedTripIds.length === unbilled.length) {
                          setSelectedTripIds([]);
                        } else {
                          setSelectedTripIds(unbilled);
                        }
                      }}
                      className="h-4 w-4 rounded text-primary focus:ring-primary"
                    />
                  </th>
                  <th className="py-3 px-4 font-semibold">Date</th>
                  <th className="py-3 px-4 font-semibold">Transit Route</th>
                  <th className="py-3 px-4 font-semibold">Vehicle</th>
                  <th className="py-3 px-4 font-semibold text-right">Freight Revenue</th>
                  <th className="py-3 px-4 font-semibold text-right">Est Fuel</th>
                  <th className="py-3 px-4 font-semibold text-right">Disbursements</th>
                  <th className="py-3 px-4 font-semibold text-right">Net Margin</th>
                  <th className="py-3 px-4 font-semibold text-right">Margin %</th>
                  <th className="py-3 px-3 font-semibold text-center">Float Imprest</th>
                  <th className="py-3 px-3 font-semibold text-center">POD Status</th>
                  <th className="py-3 px-4 font-semibold text-center">Billing</th>
                  <th className="py-3 px-4 font-semibold text-center">Status</th>
                  <th className="py-3 px-4 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filtered.map((r) => {
                  const isProfitable = r.netMargin >= 0;
                  return (
                    <tr key={r.id} className={`hover:bg-muted/30 transition-colors ${selectedTripIds.includes(r.id) ? "bg-primary/5" : ""}`}>
                      <td className="py-3.5 px-3 text-center">
                        <input
                          type="checkbox"
                          checked={selectedTripIds.includes(r.id)}
                          onChange={() => {
                            setSelectedTripIds(prev =>
                              prev.includes(r.id) ? prev.filter(id => id !== r.id) : [...prev, r.id]
                            );
                          }}
                          className="h-4 w-4 rounded text-primary focus:ring-primary"
                        />
                      </td>
                      <td className="py-3.5 px-4 text-xs font-medium text-muted-foreground whitespace-nowrap">
                        {formatDate(r.startDate)}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-foreground flex items-center gap-1.5">
                          <span>{r.origin}</span>
                          <span className="text-muted-foreground">→</span>
                          <span>{r.destination}</span>
                        </div>
                        <div className="text-xs text-muted-foreground">{r.cargo}</div>
                      </td>
                      <td className="py-3.5 px-4 text-xs font-medium whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-muted text-foreground border border-border">
                          <Truck className="h-3 w-3 text-muted-foreground" />
                          {r.vehiclePlate}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div className="font-semibold text-emerald-600">{formatMoney(r.revenue)}</div>
                        <div
                          className="mt-0.5 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium bg-primary/10 text-primary border border-primary/20"
                          title={`${r.paymentTerms} · ${formatPaymentScheduleSummary(r.paymentPlan, "TZS")}`}
                        >
                          <CreditCard className="h-2.5 w-2.5 shrink-0" />
                          <span>{r.paymentPlan.shortBadge}</span>
                        </div>
                        {r.revenue > 0 && r.paymentPlan.model === "split" && (
                          <div className="text-[10px] text-muted-foreground font-mono mt-0.5">
                            Adv: {formatMoney(r.paymentPlan.advanceAmount)} · Bal: {formatMoney(r.paymentPlan.balanceAmount)}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right text-xs text-muted-foreground whitespace-nowrap">
                        {formatMoney(r.fuelCost)}
                      </td>
                      <td className="py-3.5 px-4 text-right text-xs text-muted-foreground whitespace-nowrap">
                        {formatMoney(r.expenses)}
                      </td>
                      <td
                        className={`py-3.5 px-4 text-right font-bold whitespace-nowrap ${
                          isProfitable ? "text-primary" : "text-rose-600"
                        }`}
                      >
                        {formatMoney(r.netMargin)}
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold ${
                            isProfitable
                              ? "bg-emerald-500/10 text-emerald-600"
                              : "bg-rose-500/10 text-rose-600"
                          }`}
                        >
                          {r.marginPct}%
                        </span>
                      </td>

                      {/* Safari Float / Imprest Status & Action */}
                      <td className="py-3.5 px-3 text-center whitespace-nowrap">
                        {r.safariFloat ? (
                          r.safariFloat.surrendered ? (
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-6 px-2 text-[10px] font-semibold gap-1 border-emerald-500/30 text-emerald-700 dark:text-emerald-300 bg-emerald-500/5 hover:bg-emerald-500/15"
                              title="Safari Float Reconciled - Click to view liquidation voucher"
                              onClick={() => {
                                setSurrenderTrip(parseTripRecord(r.rawTrip));
                                setSurrenderDriver({ id: r.rawTrip?.driver_id || "", full_name: r.driverName || "Driver", phone: r.driverPhone || "" });
                              }}
                            >
                              <Wallet className="h-3 w-3 text-emerald-600" />
                              Reconciled
                            </Button>
                          ) : (
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-6 px-2 text-[10px] font-bold gap-1 border-amber-500/40 text-amber-700 dark:text-amber-400 bg-amber-500/10 hover:bg-amber-500/20"
                              title="Float Dispatched - Driver Surrender & Reconciliation Due"
                              onClick={() => {
                                setSurrenderTrip(parseTripRecord(r.rawTrip));
                                setSurrenderDriver({ id: r.rawTrip?.driver_id || "", full_name: r.driverName || "Driver", phone: r.driverPhone || "" });
                              }}
                            >
                              <Wallet className="h-3 w-3 text-amber-600" />
                              Surrender Due
                            </Button>
                          )
                        ) : (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-6 px-1.5 text-[10px] text-muted-foreground hover:text-foreground gap-1"
                            title="Manage or dispatch safari trip float"
                            onClick={() => {
                              setSurrenderTrip(parseTripRecord(r.rawTrip));
                              setSurrenderDriver({ id: r.rawTrip?.driver_id || "", full_name: r.driverName || "Driver", phone: r.driverPhone || "" });
                            }}
                          >
                            <Wallet className="h-2.5 w-2.5" />
                            No Float
                          </Button>
                        )}
                      </td>

                      {/* Proof of Delivery (POD) Status */}
                      <td className="py-3.5 px-3 text-center whitespace-nowrap">
                        {r.podStatus === "verified" ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/10 text-emerald-600 border border-emerald-500/20" title="Signed Proof of Delivery Verified & Approved">
                            <ShieldCheck className="h-3 w-3" />
                            POD Verified
                          </span>
                        ) : r.podStatus === "submitted" ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-sky-500/10 text-sky-600 border border-sky-500/20" title="Physical POD Attached - Pending Final Audit">
                            <FileCheck2 className="h-3 w-3" />
                            POD Attached
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-muted text-muted-foreground border border-border" title="Awaiting Physical / Stamped Delivery Note">
                            <Clock className="h-3 w-3" />
                            Awaiting POD
                          </span>
                        )}
                      </td>

                      <td className="py-3.5 px-4 text-center whitespace-nowrap">
                        {r.isInvoiced ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-emerald-500/10 text-emerald-600 border border-emerald-500/20">
                            <CheckCircle2 className="h-3 w-3" />
                            Invoiced
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-amber-500/10 text-amber-600 border border-amber-500/20">
                            <Clock className="h-3 w-3" />
                            Unbilled
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-center whitespace-nowrap">
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-muted text-muted-foreground border border-border">
                          {r.status.toUpperCase()}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs px-2 gap-1 font-semibold border-indigo-500/30 text-indigo-700 dark:text-indigo-400 hover:bg-indigo-500/10"
                            title="Edit trip freight billing, financial details, or add accounting costs"
                            onClick={() => setEditingTrip(parseTripRecord(r.rawTrip))}
                          >
                            <Pencil className="h-3 w-3" />
                            Edit Trip
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs px-2 gap-1 font-semibold"
                            title="Add or manage financial & road expenses for this trip"
                            onClick={() => setExpensesTrip(parseTripRecord(r.rawTrip))}
                          >
                            <Coins className="h-3 w-3 text-primary" />
                            Expenses
                          </Button>
                          {!r.isInvoiced ? (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 text-xs px-2 gap-1 font-medium border-primary/30 text-primary hover:bg-primary/10"
                              asChild
                            >
                              <Link to={`/finance/invoices?tripId=${r.id}`}>
                                <FileText className="h-3 w-3" />
                                Bill Trip
                              </Link>
                            </Button>
                          ) : (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 text-xs px-2 gap-1 text-muted-foreground hover:text-foreground"
                              asChild
                            >
                              <Link to="/finance/invoices">
                                <FileText className="h-3 w-3" />
                                View Invoice
                              </Link>
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 text-xs px-2 gap-1 text-muted-foreground hover:text-foreground"
                            asChild
                          >
                            <Link to="/fleet/trips">
                              <Route className="h-3 w-3" />
                              Waybill
                            </Link>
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

      {/* Floating Batch Invoicing Action Bar */}
      {selectedTripIds.length > 0 && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 bg-card text-foreground px-5 py-3 rounded-xl shadow-2xl border border-border flex items-center gap-4 animate-in fade-in slide-in-from-bottom-4">
          <div className="flex items-center gap-2 text-xs font-semibold">
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary text-primary-foreground font-bold text-xs">
              {selectedTripIds.length}
            </span>
            <span>{selectedTripIds.length === 1 ? "Trip Selected" : "Trips Selected for Invoicing"}</span>
          </div>

          <div className="flex items-center gap-2">
            <Button
              size="sm"
              onClick={() => setConsolidatedModalOpen(true)}
              className="h-8 text-xs font-semibold gap-1.5 shadow-xs"
            >
              <Layers className="h-3.5 w-3.5" />
              Consolidate Into 1 Master Invoice
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setSelectedTripIds([])}
              className="h-8 text-xs text-muted-foreground hover:text-foreground"
            >
              Clear
            </Button>
          </div>
        </div>
      )}

      {/* Consolidated Invoice Modal */}
      <ConsolidatedInvoiceModal
        open={consolidatedModalOpen}
        onOpenChange={setConsolidatedModalOpen}
        availableTrips={rawTrips}
        existingInvoices={activeInvoices}
        onInvoiceCreated={() => {
          setSelectedTripIds([]);
          loadData();
        }}
        preselectedTripIds={selectedTripIds}
      />

      {/* Safari Float / Trip Imprest Surrender & Liquidation Dialog */}
      {surrenderTrip && (
        <SafariFloatSurrenderDialog
          open={!!surrenderTrip}
          onOpenChange={(v) => !v && setSurrenderTrip(null)}
          trip={surrenderTrip}
          driver={surrenderDriver}
          onSaved={async () => {
            await loadData();
          }}
        />
      )}

      {/* Finance Trip Edit Modal (Update Freight Rate, Currency, VAT & Add Accounting Expenses) */}
      <TripFormDialog
        open={Boolean(editingTrip)}
        onOpenChange={(v) => !v && setEditingTrip(null)}
        machines={machines}
        drivers={drivers}
        editingTrip={editingTrip}
        isFinanceEditor={true}
        onSaved={async () => {
          setEditingTrip(null);
          await loadData();
        }}
      />

      {/* Finance Trip Expenses Manager Modal */}
      {expensesTrip && (
        <TripExpensesListDialog
          open={Boolean(expensesTrip)}
          onOpenChange={(v) => !v && setExpensesTrip(null)}
          tripId={expensesTrip.id}
          machineId={expensesTrip.machine_id}
          machineName={machines.find((m) => m.id === expensesTrip.machine_id)?.name}
          driverName={drivers.find((d) => d.id === expensesTrip.driver_id)?.full_name}
          fuelCost={expensesTrip.cost}
          orgId={organisation?.id}
          canManage={true}
          onExpenseChanged={loadData}
        />
      )}
    </div>
  );
}
