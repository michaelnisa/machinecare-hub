import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { PageLoader } from "@/components/PageLoader";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";
import { FinanceNavHeader } from "./FinanceNavHeader";
import { FuelCostReportDialog } from "@/components/fleet/FuelCostReportDialog";
import { convertToTzs } from "@/services/crossBorderCorridors";
import { isEnterpriseFleet } from "@/lib/fleetTiers";
import {
  getOrganisationFuelLedger,
  type FuelFinanceStats,
} from "@/services/financeService";
import {
  listFuelRequisitions,
  computeFuelRequisitionFinanceSummary,
  createStationApBillFromRequisitions,
  getFuelPaymentModeMeta,
  parseFuelOrderMetaFromNotes,
  type FuelRequisitionRecord,
  type UnbilledStationCreditGroup,
} from "@/services/fuelRequisitionService";
import {
  Fuel,
  Gauge,
  TrendingDown,
  Building2,
  Truck,
  Plus,
  FileSpreadsheet,
  FileDown,
  ArrowRight,
  Droplet,
  Receipt,
  Calendar,
  ShieldCheck,
  AlertTriangle,
  Clock,
  CheckCircle2,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";

export default function FinanceFuel() {
  const { organisation, profile, user } = useAuth();
  const activeOrgId = organisation?.id || profile?.organisation_id || "";
  const isEnterprise = isEnterpriseFleet(organisation);
  const [loading, setLoading] = useState(true);
  const [stats, setStats] = useState<FuelFinanceStats | null>(null);
  const [rawLogs, setRawLogs] = useState<any[]>([]);
  const [requisitions, setRequisitions] = useState<FuelRequisitionRecord[]>([]);
  const [machines, setMachines] = useState<{ id: string; name: string; plate_number?: string | null }[]>([]);
  const [reportOpen, setReportOpen] = useState(false);

  // 1-click Station Credit AP Bill modal
  const [apGroup, setApGroup] = useState<UnbilledStationCreditGroup | null>(null);
  const [apBillNumber, setApBillNumber] = useState("");
  const [apBillDate, setApBillDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [apDueDate, setApDueDate] = useState(() => new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10));
  const [apNotes, setApNotes] = useState("");
  const [creatingAp, setCreatingAp] = useState(false);

  const loadData = async () => {
    if (!activeOrgId) return;
    setLoading(true);
    try {
      const [ledger, reqs] = await Promise.all([
        getOrganisationFuelLedger(activeOrgId),
        isEnterprise ? listFuelRequisitions(activeOrgId).catch(() => []) : Promise.resolve([]),
      ]);
      setStats(ledger.stats);
      setMachines(ledger.machines);
      setRawLogs(ledger.logs);
      setRequisitions(reqs);
    } catch (err) {
      console.error("Failed to load fuel finance:", err);
      toast.error("Failed to load fuel finance statistics");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!activeOrgId) return;
    void loadData();

    const handleSync = () => void loadData();
    window.addEventListener("mc_fuel_updated", handleSync);
    window.addEventListener("focus", handleSync);

    let channel: any = null;
    try {
      channel = supabase
        .channel(`fuel-logs-finance-${activeOrgId}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "fuel_logs" }, () => {
          void loadData();
        })
        .on("postgres_changes", { event: "*", schema: "public", table: "fuel_requisitions", filter: `organisation_id=eq.${activeOrgId}` }, () => {
          void loadData();
        })
        .subscribe();
    } catch {
      // non-fatal if realtime unavailable
    }

    return () => {
      window.removeEventListener("mc_fuel_updated", handleSync);
      window.removeEventListener("focus", handleSync);
      if (channel) supabase.removeChannel(channel);
    };
  }, [activeOrgId, isEnterprise]);

  const reqSummary = useMemo(
    () => computeFuelRequisitionFinanceSummary(requisitions),
    [requisitions]
  );

  const reqByLogId = useMemo(() => {
    const map = new Map<string, FuelRequisitionRecord>();
    requisitions.forEach((r) => {
      if (r.fuel_log_id) map.set(r.fuel_log_id, r);
    });
    return map;
  }, [requisitions]);

  const openGenerateApModal = (grp: UnbilledStationCreditGroup) => {
    setApGroup(grp);
    const slug = grp.station.replace(/[^A-Za-z0-9]/g, "").slice(0, 6).toUpperCase() || "FUEL";
    const seq = String(Date.now()).slice(-4);
    setApBillNumber(`AP-${slug}-${new Date().toISOString().slice(2, 10).replace(/-/g, "")}-${seq}`);
    setApBillDate(new Date().toISOString().slice(0, 10));
    setApDueDate(new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10));
    setApNotes("");
  };

  const handleGenerateApBill = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!apGroup || !activeOrgId || !apBillNumber.trim()) return;
    setCreatingAp(true);
    try {
      const res = await createStationApBillFromRequisitions(
        activeOrgId,
        {
          stationName: apGroup.station,
          requisitions: apGroup.requisitions,
          billNumber: apBillNumber.trim(),
          billDate: apBillDate,
          dueDate: apDueDate,
          notes: apNotes,
        },
        {
          userId: user?.id ?? null,
          name: profile?.full_name || user?.email || "Finance Officer",
          role: "accountant",
        }
      );
      toast.success(
        `Supplier AP Bill #${apBillNumber.trim()} created for ${apGroup.station} (${res.count} fill-ups · ${formatMoney(res.totalAmountTzs)}) with zero double-counting!`
      );
      setApGroup(null);
      await loadData();
    } catch (err: any) {
      toast.error(err?.message || "Failed to generate Station AP Bill");
    } finally {
      setCreatingAp(false);
    }
  };

  const handleExportCSV = () => {
    if (!rawLogs.length) {
      toast.info("No fuel data to export.");
      return;
    }

    const headers = ["Date", "Plate / Vehicle", "Station", "Litres", "Original Cost", "Currency", "Total Cost (TZS)", "Odometer (km)", "Notes"];
    const rows = rawLogs.map((l) => {
      const costTzs = convertToTzs(Number(l.fuel_cost || 0), l.currency);
      const veh = l.machines?.plate_number ? `${l.machines.plate_number} (${l.machines.name})` : l.machines?.name || "Vehicle";
      return [
        String(l.recorded_at || "").slice(0, 10),
        `"${veh.replace(/"/g, '""')}"`,
        `"${String(l.station || "Local Station").replace(/"/g, '""')}"`,
        Number(l.fuel_litres || 0),
        Number(l.fuel_cost || 0),
        l.currency || "TZS",
        costTzs,
        l.odometer ?? "",
        `"${String(l.notes || "").replace(/"/g, '""')}"`,
      ];
    });

    const csvContent = "data:text/csv;charset=utf-8," + [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `fuel_finance_audit_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success("Fuel report exported to CSV");
  };

  if (loading) return <PageLoader />;

  const s = stats || {
    totalSpend: 0,
    totalLitres: 0,
    avgCostPerLitre: 0,
    totalKm: 0,
    avgCostPerKm: 0,
    byStation: [],
    byVehicle: [],
  };

  const vehiclesWithFuel = s.byVehicle.filter((v) => v.spend > 0 || v.litres > 0);

  return (
    <div className="space-y-6 p-6">
      <FinanceNavHeader
        title="Fuel Finance & Consumption Audit"
        subtitle="Live synchronized with Fleet Operations Fuel Logs — identical fill-ups, litres, stations, and TZS totals."
        actions={
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setReportOpen(true)}
              className="gap-1.5 border-primary/40 text-primary hover:bg-primary/5 font-semibold"
            >
              <FileDown className="h-4 w-4" />
              Fuel Report by Company (PDF)
            </Button>
            <Button variant="outline" size="sm" onClick={handleExportCSV} className="gap-1.5">
              <FileSpreadsheet className="h-4 w-4" />
              Export Audit CSV
            </Button>
            {isEnterpriseFleet(organisation) && (
              <Button variant="outline" size="sm" asChild className="gap-1.5">
                <Link to="/fleet/fuel-requisition">
                  <ShieldCheck className="h-4 w-4 text-primary" />
                  Fuel Requisition Dept
                </Link>
              </Button>
            )}
            <Button size="sm" asChild className="gap-1.5">
              <Link to="/fuel">
                <Plus className="h-4 w-4" />
                Record Fuel Fill-up
              </Link>
            </Button>
          </>
        }
      />

      {/* KPI Cards (100% matched with /fuel Operations Fuel Logs) */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-medium uppercase tracking-wider">Total Fuel Spend</span>
            <Fuel className="h-4 w-4 text-amber-500" />
          </div>
          <p className="mt-2 text-2xl font-bold tracking-tight text-amber-600">
            {formatMoney(s.totalSpend)}
          </p>
          <p className="text-xs text-muted-foreground mt-1">
            {formatNumber(rawLogs.length)} fill-up records synced from Operations
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-medium uppercase tracking-wider">Total Volume</span>
            <Droplet className="h-4 w-4 text-sky-500" />
          </div>
          <p className="mt-2 text-2xl font-bold tracking-tight text-sky-600">
            {formatNumber(s.totalLitres)} <span className="text-sm font-normal text-muted-foreground">Litres</span>
          </p>
          <p className="text-xs text-muted-foreground mt-1">
            Across {vehiclesWithFuel.length} fueled fleet unit(s)
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-medium uppercase tracking-wider">Avg Cost / Litre</span>
            <TrendingDown className="h-4 w-4 text-indigo-500" />
          </div>
          <p className="mt-2 text-2xl font-bold tracking-tight text-indigo-600">
            {formatMoney(s.avgCostPerLitre)} <span className="text-xs font-normal text-muted-foreground">/ L</span>
          </p>
          <p className="text-xs text-muted-foreground mt-1">
            Weighted pump procurement average
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-medium uppercase tracking-wider">Fuel Cost / KM</span>
            <Gauge className="h-4 w-4 text-emerald-500" />
          </div>
          <p className="mt-2 text-2xl font-bold tracking-tight text-emerald-600">
            {formatMoney(s.avgCostPerKm)} <span className="text-xs font-normal text-muted-foreground">/ KM</span>
          </p>
          <p className="text-xs text-muted-foreground mt-1">
            Based on {formatNumber(s.totalKm)} actual km driven (matched to Chassis P&amp;L)
          </p>
        </div>
      </div>

      {/* Fuel Requisition & Finance Control Strip (Commitments, Pending Allocation, Variance, Station Credit AP) */}
      {isEnterprise && requisitions.length > 0 && (
        <div className="rounded-xl border border-primary/25 bg-card p-5 shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-primary" />
              <h3 className="font-semibold text-sm text-foreground">
                Fuel Requisition Controls &amp; Accounts Payable Reconciliation
              </h3>
            </div>
            <div className="flex items-center gap-2">
              <Link
                to="/fleet/fuel-requisition"
                className="text-xs text-primary font-semibold hover:underline inline-flex items-center gap-1"
              >
                Open Requisitions <ArrowRight className="h-3 w-3" />
              </Link>
              <Link
                to="/finance/suppliers"
                className="text-xs text-primary font-semibold hover:underline inline-flex items-center gap-1"
              >
                Supplier AP Bills <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-border bg-muted/20 p-3">
              <div className="flex items-center justify-between text-[11px] font-medium uppercase text-muted-foreground">
                <span>Committed Orders (Approved)</span>
                <Clock className="h-3.5 w-3.5 text-amber-600" />
              </div>
              <p className="mt-1.5 text-lg font-bold font-mono text-amber-700 dark:text-amber-400">
                {formatMoney(reqSummary.committedApprovedTzs)}
              </p>
              <p className="text-[11px] text-muted-foreground mt-0.5">
                {reqSummary.committedApprovedCount} PDF order(s) · {formatNumber(reqSummary.committedApprovedLitres)} L awaiting fill-up
              </p>
            </div>

            <div className="rounded-lg border border-border bg-muted/20 p-3">
              <div className="flex items-center justify-between text-[11px] font-medium uppercase text-muted-foreground">
                <span>Pending Trip Allocation</span>
                <AlertTriangle className="h-3.5 w-3.5 text-sky-600" />
              </div>
              <p className="mt-1.5 text-lg font-bold font-mono text-sky-700 dark:text-sky-400">
                {formatMoney(reqSummary.pendingAllocationTzs)}
              </p>
              <p className="text-[11px] text-muted-foreground mt-0.5">
                {reqSummary.pendingAllocationCount > 0 ? (
                  <Link to="/fleet/fuel-requisition?tab=pending-allocation" className="text-sky-600 font-semibold hover:underline">
                    {reqSummary.pendingAllocationCount} fill-up(s) missing from Trip P&amp;L →
                  </Link>
                ) : (
                  "All confirmed fuel allocated to trips"
                )}
              </p>
            </div>

            <div className="rounded-lg border border-border bg-muted/20 p-3">
              <div className="flex items-center justify-between text-[11px] font-medium uppercase text-muted-foreground">
                <span>Approved vs Actual Variance</span>
                <TrendingDown className="h-3.5 w-3.5 text-indigo-600" />
              </div>
              <p
                className={`mt-1.5 text-lg font-bold font-mono ${
                  reqSummary.totalCostVarianceTzs > 0
                    ? "text-rose-600"
                    : "text-emerald-600"
                }`}
              >
                {reqSummary.totalCostVarianceTzs > 0 ? "+" : ""}
                {formatMoney(reqSummary.totalCostVarianceTzs)}
              </p>
              <p className="text-[11px] text-muted-foreground mt-0.5">
                {reqSummary.totalLitresVariance > 0 ? "+" : ""}
                {formatNumber(reqSummary.totalLitresVariance)} L · {reqSummary.overBudgetCount} over-approved fill(s)
              </p>
            </div>

            <div className="rounded-lg border border-border bg-muted/20 p-3">
              <div className="flex items-center justify-between text-[11px] font-medium uppercase text-muted-foreground">
                <span>Unbilled Station Credit AP</span>
                <Wallet className="h-3.5 w-3.5 text-rose-600" />
              </div>
              <p className="mt-1.5 text-lg font-bold font-mono text-rose-700 dark:text-rose-400">
                {formatMoney(reqSummary.unbilledStationCreditTzs)}
              </p>
              <p className="text-[11px] text-muted-foreground mt-0.5">
                {reqSummary.unbilledStationCreditCount} credit refill(s) · {reqSummary.postedToDailyBudgetCount} cash synced to Budget
              </p>
            </div>
          </div>

          {reqSummary.unbilledByStation.length > 0 && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-foreground flex items-center gap-1.5">
                  <Building2 className="h-3.5 w-3.5 text-amber-600" />
                  Station Credit Statements Ready to Post to Supplier AP (Zero Double-Counting)
                </span>
                <span className="text-[11px] text-muted-foreground">
                  Creates a linked payable in Supplier AP &amp; settles Cash Flow when paid
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {reqSummary.unbilledByStation.map((grp) => (
                  <div
                    key={grp.stationKey}
                    className="flex items-center gap-2.5 rounded-lg border border-border bg-background px-3 py-1.5 text-xs shadow-2xs"
                  >
                    <div>
                      <span className="font-semibold text-foreground">{grp.station}</span>
                      <span className="text-muted-foreground ml-1.5 font-mono">
                        {grp.count} tx · {formatNumber(grp.totalLitres)} L ·{" "}
                        <strong className="text-amber-700 dark:text-amber-400">
                          {formatMoney(grp.totalCostTzs)}
                        </strong>
                      </span>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => openGenerateApModal(grp)}
                      className="h-7 px-2.5 text-[11px] font-semibold border-primary/40 text-primary hover:bg-primary/5"
                    >
                      Generate AP Bill
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Two Column Layout: Station Vendor Distribution & Vehicle Efficiency Table */}
      <div className="grid gap-6 lg:grid-cols-3">
        {/* Left Column: Station Spend Breakdown */}
        <div className="rounded-xl border border-border bg-card p-5 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Building2 className="h-4 w-4 text-primary" />
              <h3 className="font-semibold text-sm">Station &amp; Vendor Share</h3>
            </div>
            <span className="text-xs text-muted-foreground">
              {s.byStation.length} stations
            </span>
          </div>

          {s.byStation.length === 0 ? (
            <p className="text-xs text-muted-foreground py-6 text-center">
              No fuel purchase station logs recorded yet.
            </p>
          ) : (
            <div className="space-y-3">
              {s.byStation.map((station, idx) => {
                const pct = s.totalSpend > 0 ? Math.round((station.spend / s.totalSpend) * 100) : 0;
                return (
                  <div key={idx} className="space-y-1.5 p-2.5 rounded-lg bg-muted/30 border border-border/50">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-foreground">{station.station}</span>
                      <span className="font-bold text-amber-600">{formatMoney(station.spend)}</span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>{formatNumber(station.litres)} Litres</span>
                      <span>{pct}% share</span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                      <div
                        className="h-full bg-amber-500 rounded-full transition-all"
                        style={{ width: `${Math.min(pct, 100)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Column: Fuel Economics by Vehicle */}
        <div className="lg:col-span-2 rounded-xl border border-border bg-card p-5 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Truck className="h-4 w-4 text-primary" />
              <h3 className="font-semibold text-sm">Vehicle Fuel Economics &amp; CPK</h3>
            </div>
            <Link
              to="/fuel"
              className="text-xs text-primary hover:underline flex items-center gap-1 font-medium"
            >
              Open Operations Fuel Logs <ArrowRight className="h-3 w-3" />
            </Link>
          </div>

          {vehiclesWithFuel.length === 0 ? (
            <p className="text-xs text-muted-foreground py-6 text-center">
              No fuel logs recorded for fleet vehicles yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-border bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="py-2.5 px-3 font-semibold">Plate / Vehicle</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Fuel Spend</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Litres</th>
                    <th className="py-2.5 px-3 font-semibold text-right">KM Driven</th>
                    <th className="py-2.5 px-3 font-semibold text-right">TZS / KM</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {vehiclesWithFuel.map((v, i) => (
                    <tr key={i} className="hover:bg-muted/20 transition-colors">
                      <td className="py-3 px-3">
                        <div className="font-medium text-foreground">{v.plate}</div>
                        <div className="text-xs text-muted-foreground">{v.machineName}</div>
                      </td>
                      <td className="py-3 px-3 text-right font-semibold text-amber-600 whitespace-nowrap">
                        {formatMoney(v.spend)}
                      </td>
                      <td className="py-3 px-3 text-right text-xs text-muted-foreground whitespace-nowrap">
                        {formatNumber(v.litres)} L
                      </td>
                      <td className="py-3 px-3 text-right text-xs text-muted-foreground whitespace-nowrap">
                        {formatNumber(v.km)} km
                      </td>
                      <td className="py-3 px-3 text-right whitespace-nowrap">
                        <span className="inline-flex items-center px-2 py-0.5 rounded font-mono text-xs font-bold bg-muted text-foreground border border-border">
                          {formatMoney(v.cpk)} / km
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Live Itemized Operations Fuel Fill-up Register (Exact 1:1 Match with /fuel) */}
      <div className="rounded-xl border border-border bg-card p-5 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Receipt className="h-4 w-4 text-primary" />
            <h3 className="font-semibold text-sm">
              Operations Fuel Fill-up Ledger ({rawLogs.length} records)
            </h3>
          </div>
          <Badge variant="outline" className="text-[11px] font-semibold bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30">
            Live Synced with Fleet Operations
          </Badge>
        </div>

        {rawLogs.length === 0 ? (
          <p className="text-xs text-muted-foreground py-8 text-center">
            No fuel fill-ups logged in Operations yet. Any fuel added in Trips or Fuel Logs appears here automatically.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">Date</th>
                  <th className="py-2.5 px-3 font-semibold">Tx / Order / Receipt</th>
                  <th className="py-2.5 px-3 font-semibold">Vehicle</th>
                  <th className="py-2.5 px-3 font-semibold">Fuel Station</th>
                  <th className="py-2.5 px-3 font-semibold">Settlement</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Litres</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Cost (TZS)</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Odometer</th>
                  <th className="py-2.5 px-3 font-semibold">Trip / Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rawLogs.map((l) => {
                  const costTzs = convertToTzs(Number(l.fuel_cost || 0), l.currency);
                  const cur = String(l.currency || "TZS").toUpperCase();
                  const linkedReq = reqByLogId.get(l.id);
                  const parsed = parseFuelOrderMetaFromNotes(l.notes);
                  const txCode = linkedReq?.transaction_id || l.transaction_id || parsed.transactionId;
                  const reqCode = linkedReq?.requisition_number || parsed.requisitionNumber;
                  const receiptNo = linkedReq?.receipt_number || l.receipt_number || parsed.receiptNumber;
                  const payMeta = getFuelPaymentModeMeta(linkedReq?.payment_mode || l.payment_mode);
                  return (
                    <tr key={l.id} className="hover:bg-muted/20 transition-colors">
                      <td className="py-2.5 px-3 whitespace-nowrap font-mono">
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="h-3 w-3 text-muted-foreground" />
                          {formatDate(l.recorded_at)}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap font-mono text-[11px]">
                        {txCode || reqCode ? (
                          <div>
                            <span className="font-bold text-primary">{txCode || reqCode}</span>
                            {reqCode && txCode && (
                              <span className="text-[10px] text-muted-foreground ml-1">({reqCode})</span>
                            )}
                            {receiptNo && (
                              <span className="block text-[10px] text-muted-foreground">Receipt #{receiptNo}</span>
                            )}
                          </div>
                        ) : (
                          <span className="text-muted-foreground">Direct Log</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 font-semibold text-foreground whitespace-nowrap">
                        {l.machines?.plate_number
                          ? `${l.machines.plate_number} (${l.machines.name})`
                          : l.machines?.name || "Vehicle"}
                      </td>
                      <td className="py-2.5 px-3 font-medium">
                        {l.station || "Local Station"}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="flex flex-col gap-0.5">
                          <Badge variant="outline" className="text-[10px] w-fit">
                            {payMeta.shortLabel}
                          </Badge>
                          {(l.supplier_bill_id || linkedReq?.supplier_bill_id) && (
                            <span className="text-[10px] text-emerald-600 font-semibold inline-flex items-center gap-0.5">
                              <CheckCircle2 className="h-2.5 w-2.5" /> AP Billed
                            </span>
                          )}
                          {linkedReq?.daily_budget_entry_id && (
                            <span className="text-[10px] text-indigo-600 font-semibold inline-flex items-center gap-0.5">
                              <CheckCircle2 className="h-2.5 w-2.5" /> In Daily Budget
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-semibold">
                        {l.fuel_litres != null ? `${formatNumber(l.fuel_litres)} L` : "—"}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-amber-700 dark:text-amber-400 whitespace-nowrap">
                        {formatMoney(costTzs)}
                        {cur !== "TZS" && (
                          <span className="block text-[10px] font-normal text-muted-foreground">
                            ({Number(l.fuel_cost || 0).toLocaleString()} {cur})
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-muted-foreground whitespace-nowrap">
                        {l.odometer != null ? `${formatNumber(l.odometer)} km` : "—"}
                      </td>
                      <td className="py-2.5 px-3 text-muted-foreground max-w-[260px] truncate">
                        {l.notes || "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Generate Station Credit AP Bill Dialog */}
      <Dialog open={!!apGroup} onOpenChange={(v) => !v && setApGroup(null)}>
        <DialogContent className="sm:max-w-md">
          <form onSubmit={handleGenerateApBill} className="space-y-4">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Building2 className="h-5 w-5 text-primary" />
                Generate Station AP Bill
              </DialogTitle>
              <DialogDescription className="text-xs">
                Creates a linked Supplier Accounts Payable invoice for confirmed credit fuel transactions. Fuel expense is already posted in P&amp;L — this tracks AP settlement with zero double-counting.
              </DialogDescription>
            </DialogHeader>

            {apGroup && (
              <div className="space-y-3">
                <div className="rounded-lg border border-border bg-muted/30 p-3 text-xs space-y-1">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Filling Station:</span>
                    <strong>{apGroup.station}</strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Confirmed Credit Fill-ups:</span>
                    <strong className="font-mono">{apGroup.count} tx · {formatNumber(apGroup.totalLitres)} L</strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Total Payable (TZS):</span>
                    <strong className="font-mono text-primary">{formatMoney(apGroup.totalCostTzs)}</strong>
                  </div>
                </div>

                <div className="space-y-1">
                  <Label className="text-xs font-semibold">Supplier Statement / Invoice # *</Label>
                  <Input
                    required
                    value={apBillNumber}
                    onChange={(e) => setApBillNumber(e.target.value)}
                    className="h-9 text-xs font-mono"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label className="text-xs font-semibold">Bill Date</Label>
                    <Input type="date" value={apBillDate} onChange={(e) => setApBillDate(e.target.value)} className="h-9 text-xs" />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs font-semibold">Due Date</Label>
                    <Input type="date" value={apDueDate} onChange={(e) => setApDueDate(e.target.value)} className="h-9 text-xs" />
                  </div>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Notes (Optional)</Label>
                  <Input
                    value={apNotes}
                    onChange={(e) => setApNotes(e.target.value)}
                    placeholder="e.g. Monthly fuel account statement verified against EFD receipts"
                    className="h-9 text-xs"
                  />
                </div>
              </div>
            )}

            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" onClick={() => setApGroup(null)} disabled={creatingAp}>
                Cancel
              </Button>
              <Button type="submit" disabled={creatingAp} className="font-semibold">
                {creatingAp ? "Creating AP Bill..." : "Create Linked AP Bill"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <FuelCostReportDialog
        open={reportOpen}
        onOpenChange={setReportOpen}
        logs={rawLogs}
        machines={machines}
        organisationName={organisation?.name}
        extraStations={requisitions.map((r) => r.filling_station).filter(Boolean)}
      />
    </div>
  );
}
