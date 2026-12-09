import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useUserRole } from "@/hooks/useUserRole";
import { isRouteAllowedForScope } from "@/core/permissions/usePermissions";
import { isEnterpriseFleet } from "@/lib/fleetTiers";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { PageLoader, EmptyState } from "@/components/PageLoader";
import {
  SAFE_MACHINE_COLUMNS,
  parseMachine,
  type FleetVehicle,
} from "@/lib/fleet-metadata";
import { getOrganisationFuelLedger } from "@/services/financeService";
import { FuelCostReportDialog } from "@/components/fleet/FuelCostReportDialog";
import {
  listFuelRequisitions,
  buildUnifiedFuelAccountViews,
  type FuelRequisitionRecord,
} from "@/services/fuelRequisitionService";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import {
  BarChart3,
  Truck,
  Route,
  History,
  Fuel,
  Search,
  RefreshCw,
  FileSpreadsheet,
  FileDown,
  Lock,
  ArrowRight,
  Sparkles,
  CheckCircle2,
  Clock,
} from "lucide-react";

type AccountTab = "truck" | "trip" | "audit";

export default function FuelAccounts() {
  const { organisation, profile } = useAuth();
  const { departmentScope } = useUserRole();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeOrgId = organisation?.id || profile?.organisation_id || "";
  const isEnterprise = isEnterpriseFleet(organisation);

  const tabParam = searchParams.get("tab");
  const isAuditPageMode = tabParam === "audit";

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [activeView, setActiveView] = useState<AccountTab>(() =>
    tabParam === "audit" ? "audit" : tabParam === "trip" ? "trip" : "truck"
  );
  const [search, setSearch] = useState("");
  const [reportOpen, setReportOpen] = useState(false);

  useEffect(() => {
    if (tabParam === "audit") setActiveView("audit");
    else if (tabParam === "trip") setActiveView("trip");
    else if (!tabParam) setActiveView("truck");
  }, [tabParam]);

  const [machines, setMachines] = useState<FleetVehicle[]>([]);
  const [trips, setTrips] = useState<any[]>([]);
  const [fuelLogs, setFuelLogs] = useState<any[]>([]);
  const [requisitions, setRequisitions] = useState<FuelRequisitionRecord[]>([]);

  const loadData = async (silent = false) => {
    if (!activeOrgId) return;
    if (!silent) setLoading(true);
    else setRefreshing(true);

    try {
      const [reqs, { data: machRows }, { data: tripRows }, ledger] = await Promise.all([
        listFuelRequisitions(activeOrgId),
        supabase
          .from("machines")
          .select(SAFE_MACHINE_COLUMNS)
          .eq("organisation_id", activeOrgId)
          .order("name"),
        (supabase as any)
          .from("trips")
          .select(
            "id, machine_id, driver_id, origin, destination, status, client_name, client_order_no, cargo_description, fuel_used_l, cost, start_at, created_at"
          )
          .eq("organisation_id", activeOrgId)
          .order("created_at", { ascending: false })
          .limit(500),
        getOrganisationFuelLedger(activeOrgId),
      ]);

      setRequisitions(reqs);
      setMachines((machRows || []).map(parseMachine));
      setTrips(tripRows || []);
      setFuelLogs(ledger.logs || []);
    } catch (err: any) {
      console.error("Failed to load Truck & Trip Fuel Accounts:", err);
      toast.error(err?.message || "Failed to load fuel accounts");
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
        .channel(`fuel-accounts-ledger-${activeOrgId}`)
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
        .on("postgres_changes", { event: "*", schema: "public", table: "fuel_logs" }, () => {
          void loadData(true);
        })
        .subscribe();
    } catch {
      // non-fatal if realtime unavailable
    }

    return () => {
      window.removeEventListener("mc_fuel_updated", onSync);
      if (channel) supabase.removeChannel(channel);
    };
  }, [activeOrgId, isEnterprise]);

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
      label: string;
      actor_name: string;
      actor_role?: string | null;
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
          label: ev.label,
          actor_name: ev.actor_name,
          actor_role: ev.actor_role,
          note: ev.note,
          timestamp: ev.timestamp,
        });
      });
    });
    return items.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  }, [requisitions]);

  const totals = useMemo(() => {
    const totalLitres = truckAccounts.reduce((s, a) => s + a.total_litres, 0);
    const totalCostTzs = truckAccounts.reduce((s, a) => s + a.total_cost_tzs, 0);
    const totalPendingAlloc = truckAccounts.reduce((s, a) => s + a.pending_allocation_count, 0);
    const tripAllocatedLitres = tripAccounts.reduce((s, a) => s + a.total_litres, 0);
    return {
      totalLitres: Math.round(totalLitres * 100) / 100,
      totalCostTzs: Math.round(totalCostTzs),
      totalPendingAlloc,
      tripAllocatedLitres: Math.round(tripAllocatedLitres * 100) / 100,
    };
  }, [truckAccounts, tripAccounts]);

  const filteredTruckAccounts = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return truckAccounts;
    return truckAccounts.filter((acc) => {
      if (
        acc.truck_registration.toLowerCase().includes(q) ||
        acc.machine_name.toLowerCase().includes(q)
      ) {
        return true;
      }
      return acc.transactions.some((tx) =>
        [tx.transaction_id, tx.requisition_number, tx.station, tx.receipt_number, tx.trip_label]
          .filter(Boolean)
          .join(" ")
          .toLowerCase()
          .includes(q)
      );
    });
  }, [truckAccounts, search]);

  const filteredTripAccounts = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return tripAccounts;
    return tripAccounts.filter((acc) => {
      if (
        `${acc.origin} ${acc.destination}`.toLowerCase().includes(q) ||
        acc.truck_registration.toLowerCase().includes(q) ||
        (acc.client_name || "").toLowerCase().includes(q) ||
        acc.trip_ref.toLowerCase().includes(q)
      ) {
        return true;
      }
      return acc.transactions.some((tx) =>
        [tx.transaction_id, tx.requisition_number, tx.station, tx.receipt_number]
          .filter(Boolean)
          .join(" ")
          .toLowerCase()
          .includes(q)
      );
    });
  }, [tripAccounts, search]);

  const filteredAuditEvents = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return allAuditEvents;
    return allAuditEvents.filter((ev) =>
      [ev.requisition_number, ev.truck_registration, ev.transaction_id, ev.label, ev.actor_name, ev.note]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q)
    );
  }, [allAuditEvents, search]);

  const handleExportCsv = () => {
    if (activeView === "trip") {
      if (!filteredTripAccounts.length) return toast.info("No trip fuel accounts to export.");
      const headers = ["Trip Ref", "Route", "Truck", "Client", "Issues", "Total Litres", "Actual Fuel Cost (TZS)", "Transaction IDs"];
      const rows = filteredTripAccounts.map((acc) => [
        `"${acc.trip_ref.replace(/"/g, '""')}"`,
        `"${acc.origin} -> ${acc.destination}"`,
        `"${acc.truck_registration}"`,
        `"${(acc.client_name || "").replace(/"/g, '""')}"`,
        acc.issue_count,
        acc.total_litres,
        acc.total_cost_tzs,
        `"${acc.transactions.map((t) => t.transaction_id).join("; ")}"`,
      ]);
      const csv = "data:text/csv;charset=utf-8," + [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
      const a = document.createElement("a");
      a.href = encodeURI(csv);
      a.download = `trip_fuel_accounts_${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      toast.success("Trip Fuel Accounts exported to CSV");
      return;
    }

    if (!filteredTruckAccounts.length) return toast.info("No truck fuel accounts to export.");
    const headers = ["Truck Registration", "Transaction ID", "Requisition #", "Date", "Station", "Receipt #", "Linked Trip", "Litres", "Cost (TZS)"];
    const rows: string[][] = [];
    filteredTruckAccounts.forEach((acc) => {
      acc.transactions.forEach((tx) => {
        rows.push([
          `"${acc.truck_registration}"`,
          `"${tx.transaction_id || ""}"`,
          `"${tx.requisition_number || ""}"`,
          String(tx.recorded_at || "").slice(0, 10),
          `"${tx.station.replace(/"/g, '""')}"`,
          `"${tx.receipt_number || ""}"`,
          `"${(tx.trip_label || "Pending Trip Allocation").replace(/"/g, '""')}"`,
          String(tx.litres),
          String(tx.cost_tzs),
        ]);
      });
    });
    const csv = "data:text/csv;charset=utf-8," + [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const a = document.createElement("a");
    a.href = encodeURI(csv);
    a.download = `truck_fuel_accounts_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    toast.success("Truck Fuel Accounts exported to CSV");
  };

  if (!isEnterprise) {
    return (
      <div className="p-6 max-w-3xl mx-auto">
        <div className="rounded-xl border border-border bg-card p-8 text-center space-y-4 shadow-sm">
          <div className="h-12 w-12 rounded-xl bg-primary/10 text-primary flex items-center justify-center mx-auto">
            <Sparkles className="h-6 w-6" />
          </div>
          <h1 className="text-xl font-bold text-foreground">
            Enterprise Truck &amp; Trip Fuel Accounts
          </h1>
          <p className="text-sm text-muted-foreground max-w-xl mx-auto">
            Unified single-transaction Truck and Trip Fuel Accounts are part of the Enterprise <strong>Fuel Requisition</strong> department.
          </p>
          <Button asChild>
            <Link to="/fuel">Go to Standard Fuel Logs</Link>
          </Button>
        </div>
      </div>
    );
  }

  if (loading) return <PageLoader />;

  return (
    <div className="space-y-6 p-4 sm:p-6 animate-fade-in">
      {/* Dedicated Ledger / Audit Trail Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
              {isAuditPageMode ? (
                <>
                  <History className="h-6 w-6 text-primary" />
                  Fuel Audit Trail
                </>
              ) : (
                <>
                  <BarChart3 className="h-6 w-6 text-primary" />
                  Truck &amp; Trip Fuel Accounts
                </>
              )}
            </h1>
            <Badge variant="outline" className="text-[11px] border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-semibold">
              {isAuditPageMode ? "Immutable Compliance Log" : "Single-Transaction Ledger"}
            </Badge>
          </div>
          <p className="text-sm text-muted-foreground">
            {isAuditPageMode
              ? "Complete chronological record of every fuel requisition creation, management approval, PDF distribution, issuance confirmation, trip allocation, and closure."
              : "Unified view of fuel posted against Truck IDs and accumulated against Trips — both views reference the exact same fuel transaction ID with zero duplicate expenses."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => void loadData(true)} disabled={refreshing} className="gap-1.5">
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
          <Button variant="outline" size="sm" onClick={handleExportCsv} className="gap-1.5">
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Export CSV
          </Button>
          {isAuditPageMode ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setSearchParams({}, { replace: true });
                setActiveView("truck");
              }}
              className="gap-1.5"
            >
              <BarChart3 className="h-3.5 w-3.5 text-primary" />
              Truck &amp; Trip Accounts
            </Button>
          ) : (
            <Button size="sm" asChild className="gap-1.5">
              <Link to="/fleet/fuel-requisition">
                <Fuel className="h-3.5 w-3.5" />
                Fuel Requisitions
              </Link>
            </Button>
          )}
        </div>
      </div>

      {/* Ledger Summary KPIs (hidden in standalone Fuel Audit Trail mode so nothing repeats) */}
      {!isAuditPageMode && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs text-muted-foreground uppercase font-medium">
              <span>Truck Fuel Posted</span>
              <Truck className="h-4 w-4 text-primary" />
            </div>
            <p className="mt-2 text-2xl font-bold text-foreground font-mono">
              {formatNumber(totals.totalLitres)} L
            </p>
            <p className="text-xs text-muted-foreground mt-0.5 font-mono">
              {formatMoney(totals.totalCostTzs)} across {truckAccounts.length} truck(s)
            </p>
          </div>

          <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs text-muted-foreground uppercase font-medium">
              <span>Trip Fuel Allocated</span>
              <Route className="h-4 w-4 text-emerald-600" />
            </div>
            <p className="mt-2 text-2xl font-bold text-emerald-700 dark:text-emerald-400 font-mono">
              {formatNumber(totals.tripAllocatedLitres)} L
            </p>
            <p className="text-xs text-muted-foreground mt-0.5">
              Accumulated across {tripAccounts.length} trip(s)
            </p>
          </div>

          <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs text-muted-foreground uppercase font-medium">
              <span>Held Pending Trip</span>
              <Clock className="h-4 w-4 text-sky-600" />
            </div>
            <p className="mt-2 text-2xl font-bold text-foreground">
              {totals.totalPendingAlloc}
            </p>
            <p className="text-xs text-muted-foreground mt-0.5">
              {totals.totalPendingAlloc > 0 ? (
                <Link to="/fleet/fuel-requisition?tab=pending-allocation" className="text-sky-600 font-semibold hover:underline">
                  Allocate to trips →
                </Link>
              ) : (
                "All confirmed fuel allocated"
              )}
            </p>
          </div>

          <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs text-muted-foreground uppercase font-medium">
              <span>Audit Trail Events</span>
              <History className="h-4 w-4 text-primary" />
            </div>
            <p className="mt-2 text-2xl font-bold text-foreground">{allAuditEvents.length}</p>
            <p className="text-xs text-muted-foreground mt-0.5">Immutable approval &amp; posting log</p>
          </div>
        </div>
      )}

      {/* Zero-Duplicate Guarantee Bar */}
      <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 text-foreground">
          <Lock className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
          <span>
            <strong>Single-Posting Control:</strong> Every confirmed fuel issue creates <strong>one</strong> unique Transaction ID (`FTX-...`) in Fuel Logs. Truck Fuel Account, Trip Fuel Account, Fuel Logs, and Finance Fuel Reconciliation all reference that same record.
          </span>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <Link to="/fuel" className="text-primary font-semibold hover:underline inline-flex items-center gap-1">
            Fuel &amp; Bowser Logs <ArrowRight className="h-3 w-3" />
          </Link>
          {isRouteAllowedForScope("/finance/fuel", departmentScope) && (
            <Link to="/finance/fuel" className="text-primary font-semibold hover:underline inline-flex items-center gap-1">
              Fuel Reconciliation <ArrowRight className="h-3 w-3" />
            </Link>
          )}
        </div>
      </div>

      {/* View Switcher + Search */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-3.5 shadow-sm">
        {isAuditPageMode ? (
          <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
            <History className="h-4 w-4 text-primary" />
            <span>Chronological Audit Events ({filteredAuditEvents.length})</span>
          </div>
        ) : (
          <div className="inline-flex flex-wrap rounded-lg border border-border bg-muted/40 p-1 gap-1">
            <button
              type="button"
              onClick={() => setActiveView("truck")}
              className={cn(
                "px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors",
                activeView === "truck"
                  ? "bg-primary text-primary-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <Truck className="h-3.5 w-3.5" />
              Truck Fuel Accounts ({truckAccounts.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveView("trip")}
              className={cn(
                "px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors",
                activeView === "trip"
                  ? "bg-primary text-primary-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <Route className="h-3.5 w-3.5" />
              Trip Fuel Accounts ({tripAccounts.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveView("audit")}
              className={cn(
                "px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors",
                activeView === "audit"
                  ? "bg-primary text-primary-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <History className="h-3.5 w-3.5" />
              Full Audit Trail ({allAuditEvents.length})
            </button>
          </div>
        )}

        <div className="relative min-w-[230px] flex-1 sm:max-w-xs">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search truck, tx ID, station, trip..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9 h-9 text-xs"
          />
        </div>
      </div>

      {/* VIEW 1: TRUCK FUEL ACCOUNTS */}
      {activeView === "truck" && (
        filteredTruckAccounts.length === 0 ? (
          <EmptyState
            icon={<Truck className="h-6 w-6 text-muted-foreground" />}
            title="No truck fuel account transactions found"
            description="Confirmed fuel requisitions and direct fuel fill-ups post here automatically against each truck."
          />
        ) : (
          <div className="space-y-3">
            {filteredTruckAccounts.map((acc) => (
              <div key={acc.machine_id} className="rounded-xl border border-border bg-card p-4 shadow-sm space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-border">
                  <div className="flex items-center gap-2.5">
                    <div className="p-2 rounded-lg bg-primary/10 text-primary">
                      <Truck className="h-4 w-4" />
                    </div>
                    <div>
                      <div className="font-mono font-bold text-sm text-foreground flex items-center gap-2">
                        <span>{acc.truck_registration}</span>
                        {acc.machine_name && acc.machine_name !== acc.truck_registration && (
                          <span className="text-xs font-sans font-normal text-muted-foreground">
                            ({acc.machine_name})
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {acc.transaction_count} fuel transaction(s) · {acc.requisition_count} via Fuel Requisition
                        {acc.pending_allocation_count > 0 && (
                          <span className="ml-1.5 text-sky-600 font-semibold">
                            · {acc.pending_allocation_count} held pending trip allocation
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="text-right font-mono">
                    <div className="font-bold text-base text-primary">{formatMoney(acc.total_cost_tzs)}</div>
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
                        <th className="py-1.5 pr-3">Linked Trip Account</th>
                        <th className="py-1.5 pr-3 text-right">Litres</th>
                        <th className="py-1.5 text-right">Cost (TZS)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/40">
                      {acc.transactions.map((tx) => (
                        <tr key={tx.fuel_log_id} className="hover:bg-muted/20">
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
                              <span className="inline-flex items-center gap-1 text-foreground">
                                <CheckCircle2 className="h-3 w-3 text-emerald-600 shrink-0" />
                                {tx.trip_label}
                              </span>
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
      )}

      {/* VIEW 2: TRIP FUEL ACCOUNTS */}
      {activeView === "trip" && (
        filteredTripAccounts.length === 0 ? (
          <EmptyState
            icon={<Route className="h-6 w-6 text-muted-foreground" />}
            title="No trip fuel accounts accumulated yet"
            description="Once confirmed fuel transactions are allocated to trips, accumulated litres and actual fuel costs per trip appear here."
          />
        ) : (
          <div className="space-y-3">
            {filteredTripAccounts.map((acc) => (
              <div key={acc.trip_id} className="rounded-xl border border-border bg-card p-4 shadow-sm space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-border">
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
                        {acc.issue_count} confirmed fuel issue(s) accumulated · Status:{" "}
                        <span className="capitalize">{acc.status.replace(/_/g, " ")}</span>
                      </div>
                    </div>
                  </div>
                  <div className="text-right font-mono">
                    <div className="font-bold text-base text-emerald-700 dark:text-emerald-400">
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
                        <tr key={tx.fuel_log_id} className="hover:bg-muted/20">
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
        )
      )}

      {/* VIEW 3: IMMUTABLE AUDIT TRAIL */}
      {activeView === "audit" && (
        filteredAuditEvents.length === 0 ? (
          <EmptyState
            icon={<History className="h-6 w-6 text-muted-foreground" />}
            title="No audit events logged yet"
            description="Every requisition creation, approval, return/rejection, PDF issuance, station confirmation, truck posting, trip allocation, and closure is permanently recorded here."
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
                    <th className="py-2.5 px-4 font-semibold">Control Reference / Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredAuditEvents.slice(0, 150).map((ev) => (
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
        )
      )}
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
