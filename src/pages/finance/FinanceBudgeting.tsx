import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { FinanceNavHeader } from "./FinanceNavHeader";
import { DailyBudgetLedger } from "@/components/finance/DailyBudgetLedger";
import { DailyBudgetSummaryReportDialog } from "@/components/finance/DailyBudgetSummaryReportDialog";
import {
  ArrowRight,
  BarChart3,
  Calendar,
  CalendarDays,
  CalendarRange,
  ShieldCheck,
  TrendingUp,
} from "lucide-react";
import {
  computeBudgetRollupOverview,
  normalizeBudgetApprovalStatus,
  suggestExpenseCode,
  type DailyBudgetEntryLike,
  type DailyBudgetReportPeriod,
} from "@/lib/dailyBudgetUtils";

export default function FinanceBudgeting() {
  const { organisation } = useAuth();
  const orgId = organisation?.id;

  const [selectedDate, setSelectedDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [reportOpen, setReportOpen] = useState(false);
  const [reportPeriod, setReportPeriod] = useState<DailyBudgetReportPeriod>("weekly");
  const [yearEntries, setYearEntries] = useState<DailyBudgetEntryLike[]>([]);
  const [rollupVersion, setRollupVersion] = useState(0);

  const selectedYear = selectedDate.slice(0, 4);

  const loadYearRollup = useCallback(async () => {
    const startDate = `${selectedYear}-01-01`;
    const endDate = `${selectedYear}-12-31`;
    const byId = new Map<string, DailyBudgetEntryLike>();

    try {
      if (orgId) {
        // Paginate past PostgREST's 1,000-row default limit so full-year totals never truncate
        const PAGE_SIZE = 1000;
        let offset = 0;
        const allData: any[] = [];
        let queryError: any = null;
        while (offset < 25000) {
          const { data: chunk, error } = await (supabase as any)
            .from("finance_daily_budget_entries")
            .select(
              "id, budget_date, description, expenses_for, expenses_code, requested_by, category, truck_no, amount_tzs, paid_tzs, balance_tzs, amount_usd, paid_usd, balance_usd, received_by, approval_status, rejection_reason"
            )
            .eq("organisation_id", orgId)
            .gte("budget_date", startDate)
            .lte("budget_date", endDate)
            .order("budget_date", { ascending: true })
            .order("id", { ascending: true })
            .range(offset, offset + PAGE_SIZE - 1);

          if (error) {
            queryError = error;
            break;
          }
          if (!Array.isArray(chunk) || chunk.length === 0) break;
          allData.push(...chunk);
          if (chunk.length < PAGE_SIZE) break;
          offset += PAGE_SIZE;
        }

        if (!queryError && allData.length > 0) {
          for (const d of allData) {
            byId.set(d.id, {
              id: d.id,
              budget_date: d.budget_date,
              description: d.description || "",
              expenses_for: d.expenses_for || "",
              expenses_code: d.expenses_code || suggestExpenseCode(d.category),
              requested_by: d.requested_by || "",
              category: d.category || "",
              truck_no: d.truck_no || "--",
              amount_tzs: Number(d.amount_tzs || 0),
              paid_tzs: Number(d.paid_tzs || 0),
              balance_tzs: Number(
                d.balance_tzs ?? Number(d.amount_tzs || 0) - Number(d.paid_tzs || 0)
              ),
              amount_usd: Number(d.amount_usd || 0),
              paid_usd: Number(d.paid_usd || 0),
              balance_usd: Number(
                d.balance_usd ?? Number(d.amount_usd || 0) - Number(d.paid_usd || 0)
              ),
              received_by: d.received_by || "",
              approval_status: normalizeBudgetApprovalStatus(d.approval_status),
              rejection_reason: d.rejection_reason || null,
            });
          }
        }
      }

      // Also merge any local unsynced daily budget entries for the same year
      const prefix = `mc_daily_budget_${orgId || "default"}_`;
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || !k.startsWith(prefix)) continue;
        const datePart = k.slice(prefix.length);
        if (datePart >= startDate && datePart <= endDate) {
          try {
            const arr = JSON.parse(localStorage.getItem(k) || "[]");
            if (Array.isArray(arr)) {
              for (const row of arr) {
                if (row?.id && !String(row.id).startsWith("sample-") && !byId.has(row.id)) {
                  byId.set(row.id, {
                    ...row,
                    budget_date: row.budget_date || datePart,
                  });
                }
              }
            }
          } catch {
            // ignore malformed local cache
          }
        }
      }
    } catch (err) {
      console.warn("Failed to load budget rollup:", err);
    }

    setYearEntries(Array.from(byId.values()));
  }, [orgId, selectedYear]);

  useEffect(() => {
    void loadYearRollup();
  }, [loadYearRollup, rollupVersion]);

  useEffect(() => {
    const handleSync = () => setRollupVersion((v) => v + 1);
    window.addEventListener("mc_org_data_synced", handleSync);
    window.addEventListener("mc_budget_approval_updated", handleSync);
    return () => {
      window.removeEventListener("mc_org_data_synced", handleSync);
      window.removeEventListener("mc_budget_approval_updated", handleSync);
    };
  }, []);

  const pendingApprovalCount = useMemo(
    () =>
      yearEntries.filter(
        (e) => normalizeBudgetApprovalStatus(e.approval_status) === "pending_approval"
      ).length,
    [yearEntries]
  );

  const rollup = useMemo(
    () => computeBudgetRollupOverview(yearEntries, selectedDate),
    [yearEntries, selectedDate]
  );

  const openReport = (period: DailyBudgetReportPeriod) => {
    setReportPeriod(period);
    setReportOpen(true);
  };

  return (
    <div className="space-y-5 p-6 animate-fade-in">
      <FinanceNavHeader
        title="Budget"
        subtitle="Record or Excel-import Daily Budgets in Tsh and USD — every Daily Budget automatically rolls up into Weekly, Monthly, and Yearly spend totals."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              asChild
              className="gap-1.5 border-amber-500/40 text-amber-800 dark:text-amber-300 hover:bg-amber-500/10 font-semibold"
            >
              <Link to="/fleet/approvals?tab=budget">
                <ShieldCheck className="h-4 w-4" />
                Management Approvals
                {pendingApprovalCount > 0 && (
                  <Badge className="ml-0.5 h-4 px-1.5 text-[10px] bg-amber-600 text-white border-0">
                    {pendingApprovalCount}
                  </Badge>
                )}
              </Link>
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => openReport("weekly")}
              className="gap-1.5 border-blue-500/40 text-blue-700 dark:text-blue-300 hover:bg-blue-500/10 font-semibold"
            >
              <CalendarRange className="h-4 w-4" />
              Weekly Spend Report
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => openReport("monthly")}
              className="gap-1.5 border-primary/40 text-primary hover:bg-primary/5 font-semibold"
            >
              <Calendar className="h-4 w-4" />
              Monthly Spend Report
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => openReport("yearly")}
              className="gap-1.5 border-emerald-500/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10 font-semibold"
            >
              <BarChart3 className="h-4 w-4" />
              Yearly Spend Report
            </Button>
          </div>
        }
      />

      {/* Live Daily -> Weekly -> Monthly -> Yearly Spend Rollup Strip */}
      <div className="rounded-xl border border-border bg-card p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <TrendingUp className="h-4 w-4 text-primary" />
            <span className="text-xs font-bold uppercase tracking-wider text-foreground">
              Automatic Spend Rollup
            </span>
            <div className="hidden sm:inline-flex items-center gap-1 text-[11px] font-semibold text-muted-foreground">
              <Badge variant="secondary" className="text-[10px]">Daily Budget</Badge>
              <ArrowRight className="h-3 w-3" />
              <Badge variant="secondary" className="text-[10px]">Weekly</Badge>
              <ArrowRight className="h-3 w-3" />
              <Badge variant="secondary" className="text-[10px]">Monthly</Badge>
              <ArrowRight className="h-3 w-3" />
              <Badge variant="secondary" className="text-[10px]">Yearly</Badge>
            </div>
          </div>
          <span className="text-[11px] text-muted-foreground">
            Anchored to <strong className="font-mono text-foreground">{selectedDate}</strong>
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {/* 1. Daily Budget */}
          <div className="rounded-lg border border-border bg-muted/20 p-3.5 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] font-bold uppercase tracking-wider text-muted-foreground">
                1. Daily Budget
              </span>
              <CalendarDays className="h-3.5 w-3.5 text-muted-foreground" />
            </div>
            <div className="text-[11px] font-medium text-muted-foreground truncate">
              {rollup.daily.rangeLabel}
            </div>
            <div className="text-base font-black font-mono text-foreground">
              Tsh {rollup.daily.amountTzs.toLocaleString()}
            </div>
            <div className="text-xs font-bold font-mono text-emerald-700 dark:text-emerald-400">
              ${rollup.daily.amountUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD
            </div>
            <div className="pt-1 border-t border-border/60 flex items-center justify-between text-[10.5px] text-muted-foreground">
              <span>{rollup.daily.entryCount} line(s)</span>
              <span>Paid: Tsh {rollup.daily.paidTzs.toLocaleString()}</span>
            </div>
          </div>

          {/* 2. Weekly Spend */}
          <button
            type="button"
            onClick={() => openReport("weekly")}
            className="text-left rounded-lg border border-blue-500/30 bg-blue-500/[0.04] hover:bg-blue-500/[0.08] transition-colors p-3.5 space-y-1.5 cursor-pointer"
          >
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] font-bold uppercase tracking-wider text-blue-700 dark:text-blue-300">
                2. Weekly Spend
              </span>
              <CalendarRange className="h-3.5 w-3.5 text-blue-600" />
            </div>
            <div className="text-[11px] font-medium text-muted-foreground truncate">
              {rollup.weekly.rangeLabel}
            </div>
            <div className="text-base font-black font-mono text-foreground">
              Tsh {rollup.weekly.amountTzs.toLocaleString()}
            </div>
            <div className="text-xs font-bold font-mono text-emerald-700 dark:text-emerald-400">
              ${rollup.weekly.amountUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD
            </div>
            <div className="pt-1 border-t border-blue-500/20 flex items-center justify-between text-[10.5px] text-muted-foreground">
              <span>
                {rollup.weekly.activeDaysCount} day(s) · {rollup.weekly.entryCount} lines
              </span>
              <span className="text-blue-700 dark:text-blue-300 font-semibold">View Report →</span>
            </div>
          </button>

          {/* 3. Monthly Spend */}
          <button
            type="button"
            onClick={() => openReport("monthly")}
            className="text-left rounded-lg border border-primary/30 bg-primary/[0.04] hover:bg-primary/[0.08] transition-colors p-3.5 space-y-1.5 cursor-pointer"
          >
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] font-bold uppercase tracking-wider text-primary">
                3. Monthly Spend
              </span>
              <Calendar className="h-3.5 w-3.5 text-primary" />
            </div>
            <div className="text-[11px] font-medium text-muted-foreground truncate">
              {rollup.monthly.rangeLabel}
            </div>
            <div className="text-base font-black font-mono text-foreground">
              Tsh {rollup.monthly.amountTzs.toLocaleString()}
            </div>
            <div className="text-xs font-bold font-mono text-emerald-700 dark:text-emerald-400">
              ${rollup.monthly.amountUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD
            </div>
            <div className="pt-1 border-t border-primary/20 flex items-center justify-between text-[10.5px] text-muted-foreground">
              <span>
                {rollup.monthly.activeDaysCount} day(s) · {rollup.monthly.entryCount} lines
              </span>
              <span className="text-primary font-semibold">View Report →</span>
            </div>
          </button>

          {/* 4. Yearly Spend */}
          <button
            type="button"
            onClick={() => openReport("yearly")}
            className="text-left rounded-lg border border-emerald-500/30 bg-emerald-500/[0.04] hover:bg-emerald-500/[0.08] transition-colors p-3.5 space-y-1.5 cursor-pointer"
          >
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                4. Yearly Spend
              </span>
              <BarChart3 className="h-3.5 w-3.5 text-emerald-600" />
            </div>
            <div className="text-[11px] font-medium text-muted-foreground truncate">
              {rollup.yearly.rangeLabel}
            </div>
            <div className="text-base font-black font-mono text-foreground">
              Tsh {rollup.yearly.amountTzs.toLocaleString()}
            </div>
            <div className="text-xs font-bold font-mono text-emerald-700 dark:text-emerald-400">
              ${rollup.yearly.amountUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD
            </div>
            <div className="pt-1 border-t border-emerald-500/20 flex items-center justify-between text-[10.5px] text-muted-foreground">
              <span>
                {rollup.yearly.activeDaysCount} day(s) · {rollup.yearly.entryCount} lines
              </span>
              <span className="text-emerald-700 dark:text-emerald-300 font-semibold">View Report →</span>
            </div>
          </button>
        </div>
      </div>

      <DailyBudgetLedger
        selectedDate={selectedDate}
        onDateChange={setSelectedDate}
        onEntriesChanged={() => setRollupVersion((v) => v + 1)}
      />

      <DailyBudgetSummaryReportDialog
        open={reportOpen}
        onOpenChange={setReportOpen}
        defaultPeriod={reportPeriod}
        referenceDate={selectedDate}
      />
    </div>
  );
}
