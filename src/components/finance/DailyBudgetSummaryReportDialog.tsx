import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DataPaginationBar, usePagination } from "@/components/ui/data-pagination";
import { Calendar, FileDown, FileSpreadsheet, Loader2, Printer, BarChart3 } from "lucide-react";
import { toast } from "sonner";
import { formatDate } from "@/lib/format";
import {
  buildDailyBudgetPeriodSummary,
  buildBudgetPeriodSummaryXlsx,
  computeDailyBudgetSettlement,
  getDailyBudgetReportRange,
  getBudgetApprovalLabel,
  normalizeBudgetApprovalStatus,
  suggestExpenseCode,
  type DailyBudgetEntryLike,
  type DailyBudgetReportPeriod,
} from "@/lib/dailyBudgetUtils";
import {
  exportStructuredLongListPdfWithLogo,
  printStructuredLongListHtml,
  type StructuredLongListPdfOptions,
} from "@/lib/longListPdf";
import { CompanyBrandLogo, resolveCompanyLogoUrl } from "@/components/CompanyBrandLogo";

interface DailyBudgetSummaryReportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultPeriod?: DailyBudgetReportPeriod;
  referenceDate?: string;
}

export function DailyBudgetSummaryReportDialog({
  open,
  onOpenChange,
  defaultPeriod = "weekly",
  referenceDate,
}: DailyBudgetSummaryReportDialogProps) {
  const { organisation } = useAuth();
  const orgId = organisation?.id;

  const now = new Date();
  const initialDate = referenceDate || now.toISOString().slice(0, 10);
  const currentMonth = initialDate.slice(0, 7);
  const currentYear = initialDate.slice(0, 4);

  const [period, setPeriod] = useState<DailyBudgetReportPeriod>(defaultPeriod);
  const [weekDate, setWeekDate] = useState<string>(initialDate);
  const [monthValue, setMonthValue] = useState<string>(currentMonth);
  const [yearValue, setYearValue] = useState<string>(currentYear);
  const [loading, setLoading] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [entries, setEntries] = useState<DailyBudgetEntryLike[]>([]);

  useEffect(() => {
    if (open) {
      setPeriod(defaultPeriod);
      if (referenceDate) {
        setWeekDate(referenceDate);
        setMonthValue(referenceDate.slice(0, 7));
        setYearValue(referenceDate.slice(0, 4));
      }
    }
  }, [open, defaultPeriod, referenceDate]);

  const range = useMemo(
    () => getDailyBudgetReportRange(period, { weekDate, monthValue, yearValue }),
    [period, weekDate, monthValue, yearValue]
  );

  // Load all daily budget entries across the selected Month or Year
  useEffect(() => {
    if (!open || !orgId) return;
    let cancelled = false;

    const loadPeriodRows = async () => {
      setLoading(true);
      try {
        const PAGE_SIZE = 1000;
        let offset = 0;
        const collectedRows: any[] = [];
        let queryError: any = null;
        while (offset < 25000) {
          const { data: chunk, error } = await (supabase as any)
            .from("finance_daily_budget_entries")
            .select("*")
            .eq("organisation_id", orgId)
            .gte("budget_date", range.startDate)
            .lte("budget_date", range.endDate)
            .order("budget_date", { ascending: true })
            .order("created_at", { ascending: true })
            .order("id", { ascending: true })
            .range(offset, offset + PAGE_SIZE - 1);

          if (error) {
            queryError = error;
            break;
          }
          if (!Array.isArray(chunk) || chunk.length === 0) break;
          collectedRows.push(...chunk);
          if (chunk.length < PAGE_SIZE) break;
          offset += PAGE_SIZE;
        }

        if (!cancelled) {
          if (!queryError) {
            setEntries(
              collectedRows.map((d: any) => ({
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
                balance_tzs: Number(d.balance_tzs ?? (Number(d.amount_tzs || 0) - Number(d.paid_tzs || 0))),
                amount_usd: Number(d.amount_usd || 0),
                paid_usd: Number(d.paid_usd || 0),
                balance_usd: Number(d.balance_usd ?? (Number(d.amount_usd || 0) - Number(d.paid_usd || 0))),
                received_by: d.received_by || "",
                approval_status: normalizeBudgetApprovalStatus(d.approval_status),
                rejection_reason: d.rejection_reason || null,
              }))
            );
          } else {
            // Fallback: aggregate any localStorage daily budget entries in range
            const collected: DailyBudgetEntryLike[] = [];
            const prefix = `mc_daily_budget_${orgId}_`;
            for (let i = 0; i < localStorage.length; i++) {
              const k = localStorage.key(i);
              if (!k || !k.startsWith(prefix)) continue;
              const datePart = k.slice(prefix.length);
              if (datePart >= range.startDate && datePart <= range.endDate) {
                try {
                  const arr = JSON.parse(localStorage.getItem(k) || "[]");
                  if (Array.isArray(arr)) collected.push(...arr);
                } catch {
                  // ignore malformed local cache
                }
              }
            }
            setEntries(collected);
          }
        }
      } catch (err) {
        console.warn("Failed loading daily budget period summary:", err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void loadPeriodRows();
    return () => {
      cancelled = true;
    };
  }, [open, orgId, range.startDate, range.endDate]);

  const summary = useMemo(
    () => buildDailyBudgetPeriodSummary(entries, { period, weekDate, monthValue, yearValue }),
    [entries, period, weekDate, monthValue, yearValue]
  );

  const entriesPagination = usePagination(summary.entries, 50);

  const availableYears = useMemo(() => {
    const y = new Date().getFullYear();
    return [String(y), String(y - 1), String(y - 2)];
  }, []);

  const handleShiftPeriod = (delta: -1 | 0) => {
    const d = new Date();
    if (period === "weekly") {
      if (delta === -1) d.setDate(d.getDate() - 7);
      setWeekDate(d.toISOString().slice(0, 10));
    } else if (period === "monthly") {
      if (delta === -1) d.setMonth(d.getMonth() - 1);
      setMonthValue(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
    } else {
      setYearValue(String(d.getFullYear() + delta));
    }
  };

  const handleExportExcel = () => {
    if (summary.entries.length === 0) {
      toast.info("No daily budget records in this period to download as Excel.");
      return;
    }
    try {
      const xlsxBytes = buildBudgetPeriodSummaryXlsx(
        summary,
        organisation?.name || "LOGISTIXWARE"
      );
      const blob = new Blob([new Uint8Array(xlsxBytes)], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `Budget_Summary_${summary.fileSlug}.xlsx`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      toast.success(`Downloaded Budget_Summary_${summary.fileSlug}.xlsx`);
    } catch (err) {
      console.error("Budget summary Excel export failed:", err);
      toast.error("Could not export Excel summary.");
    }
  };

  const buildSummaryPdfSpec = (): StructuredLongListPdfOptions => {
    const orgName = organisation?.name || "LOGISTIXWARE";
    const isYearly = period === "yearly";
    const periodWord = period === "weekly" ? "WEEKLY" : period === "monthly" ? "MONTHLY" : "YEARLY";

    if (isYearly && summary.entries.length > 0) {
      return {
        fileName: `Daily_Budget_Report_${summary.fileSlug}.pdf`,
        orientation: "landscape",
        organisationName: orgName,
        logoUrl: resolveCompanyLogoUrl(organisation, orgName),
        title: `${periodWord} BUDGET SPEND REPORT — ${summary.periodLabel}`,
        subtitle: `Consolidated from Daily Budgets (${summary.startDate} to ${summary.endDate}) · ${summary.entryCount} total budget lines.`,
        metaLines: [
          { label: "Period", value: summary.periodLabel },
          { label: "Date Range", value: `${summary.startDate} to ${summary.endDate}` },
          { label: "Total Entries", value: String(summary.entryCount) },
        ],
        kpis: [
          {
            label: "Total Budget (Tsh)",
            value: `Tsh ${summary.totals.amountTzs.toLocaleString()}`,
            sublabel: `Paid: ${summary.totals.paidTzs.toLocaleString()} | Bal: ${summary.totals.balanceTzs.toLocaleString()}`,
            tone: "blue",
          },
          {
            label: "Total Budget (USD)",
            value: `$${summary.totals.amountUsd.toFixed(2)}`,
            sublabel: `Paid: $${summary.totals.paidUsd.toFixed(2)} | Bal: $${summary.totals.balanceUsd.toFixed(2)}`,
            tone: "emerald",
          },
          {
            label: "Active Months",
            value: `${summary.byTimeBucket.filter((b) => b.count > 0).length} / 12`,
            sublabel: `${summary.entryCount} budget lines`,
            tone: "default",
          },
        ],
        columns: [
          { key: "bucket", label: "Month", weight: 1.8, bold: true },
          { key: "count", label: "Entries", weight: 0.7, align: "right" },
          { key: "amount_tzs", label: "Amount (Tsh)", weight: 1.3, align: "right" },
          { key: "paid_tzs", label: "Paid (Tsh)", weight: 1.2, align: "right" },
          { key: "balance_tzs", label: "Balance (Tsh)", weight: 1.3, align: "right", bold: true },
          { key: "amount_usd", label: "Amount (USD)", weight: 1.1, align: "right" },
          { key: "paid_usd", label: "Paid (USD)", weight: 1.1, align: "right" },
          { key: "balance_usd", label: "Balance (USD)", weight: 1.1, align: "right", bold: true },
        ],
        rows: summary.byTimeBucket.map((b) => ({
          cells: {
            bucket: b.label,
            count: b.count,
            amount_tzs: b.amountTzs.toLocaleString(),
            paid_tzs: b.paidTzs.toLocaleString(),
            balance_tzs: b.balanceTzs.toLocaleString(),
            amount_usd: `$${b.amountUsd.toFixed(2)}`,
            paid_usd: `$${b.paidUsd.toFixed(2)}`,
            balance_usd: `$${b.balanceUsd.toFixed(2)}`,
          },
        })),
        totalsRow: {
          bucket: `GRAND TOTAL (${summary.periodLabel})`,
          count: summary.entryCount,
          amount_tzs: summary.totals.amountTzs.toLocaleString(),
          paid_tzs: summary.totals.paidTzs.toLocaleString(),
          balance_tzs: summary.totals.balanceTzs.toLocaleString(),
          amount_usd: `$${summary.totals.amountUsd.toFixed(2)}`,
          paid_usd: `$${summary.totals.paidUsd.toFixed(2)}`,
          balance_usd: `$${summary.totals.balanceUsd.toFixed(2)}`,
        },
        signatures: [
          "Prepared By (Finance Officer)",
          "Reviewed By (Financial Controller)",
          "Approved By (General Manager)",
        ],
        footerNote: `${orgName} · Yearly Budget Spend Report (${summary.periodLabel})`,
      };
    }

    return {
      fileName: `Daily_Budget_Report_${summary.fileSlug}.pdf`,
      orientation: "landscape",
      organisationName: orgName,
      logoUrl: resolveCompanyLogoUrl(organisation, orgName),
      title: `${periodWord} BUDGET SPEND REGISTER — ${summary.periodLabel}`,
      subtitle: `Itemized Daily Budgets (${summary.startDate} to ${summary.endDate}) · Multi-page export with repeating headers.`,
      metaLines: [
        { label: "Period", value: summary.periodLabel },
        { label: "Date Range", value: `${summary.startDate} to ${summary.endDate}` },
        { label: "Total Lines", value: String(summary.entryCount) },
      ],
      kpis: [
        {
          label: "Total Budget (Tsh)",
          value: `Tsh ${summary.totals.amountTzs.toLocaleString()}`,
          sublabel: `Paid: ${summary.totals.paidTzs.toLocaleString()} | Bal: ${summary.totals.balanceTzs.toLocaleString()}`,
          tone: "blue",
        },
        {
          label: "Total Budget (USD)",
          value: `$${summary.totals.amountUsd.toFixed(2)}`,
          sublabel: `Paid: $${summary.totals.paidUsd.toFixed(2)} | Bal: $${summary.totals.balanceUsd.toFixed(2)}`,
          tone: "emerald",
        },
        {
          label: "Expense Codes",
          value: String(summary.byExpenseCode.length),
          sublabel: `${summary.entryCount} itemized lines`,
          tone: "default",
        },
      ],
      columns: [
        { key: "idx", label: "#", weight: 0.45, align: "center" },
        { key: "date", label: "Date", weight: 0.95 },
        { key: "description", label: "Description", weight: 2.2, bold: true },
        { key: "expenses_for", label: "Expenses For", weight: 1.45 },
        { key: "code", label: "Code", weight: 0.9 },
        { key: "requested_by", label: "Requested By", weight: 1.1 },
        { key: "amount_tzs", label: "Amt (Tsh)", weight: 1.1, align: "right" },
        { key: "paid_tzs", label: "Paid (Tsh)", weight: 1.0, align: "right" },
        { key: "balance_tzs", label: "Bal (Tsh)", weight: 1.05, align: "right", bold: true },
        { key: "amount_usd", label: "Amt (USD)", weight: 0.95, align: "right" },
        { key: "balance_usd", label: "Bal (USD)", weight: 0.95, align: "right", bold: true },
        { key: "approval", label: "Mgmt Approval", weight: 1.55 },
        { key: "received_by", label: "Received By", weight: 1.1 },
      ],
      rows: summary.entries.map((row, idx) => {
        const st = computeDailyBudgetSettlement(row);
        const appSt = normalizeBudgetApprovalStatus(row.approval_status);
        return {
          tone:
            appSt === "rejected" ? "rejected" : appSt === "approved" ? "approved" : appSt === "pending_approval" ? "pending" : "default",
          cells: {
            idx: idx + 1,
            date: row.budget_date,
            description: row.description,
            expenses_for: row.expenses_for || "--",
            code: row.expenses_code || suggestExpenseCode(row.category),
            requested_by: row.requested_by || "--",
            amount_tzs: st.amountTzs > 0 ? st.amountTzs.toLocaleString() : "-",
            paid_tzs: st.paidTzs > 0 ? st.paidTzs.toLocaleString() : "-",
            balance_tzs: st.amountTzs > 0 ? st.balanceTzs.toLocaleString() : "-",
            amount_usd: st.amountUsd > 0 ? `$${st.amountUsd.toFixed(2)}` : "-",
            balance_usd: st.amountUsd > 0 ? `$${st.balanceUsd.toFixed(2)}` : "-",
            approval:
              appSt === "rejected"
                ? `DO NOT PAY: ${row.rejection_reason || "Rejected"}`
                : getBudgetApprovalLabel(appSt),
            received_by: row.received_by || "--",
          },
        };
      }),
      totalsRow: {
        description: `GRAND TOTAL (${summary.entryCount} lines)`,
        amount_tzs: summary.totals.amountTzs.toLocaleString(),
        paid_tzs: summary.totals.paidTzs.toLocaleString(),
        balance_tzs: summary.totals.balanceTzs.toLocaleString(),
        amount_usd: `$${summary.totals.amountUsd.toFixed(2)}`,
        balance_usd: `$${summary.totals.balanceUsd.toFixed(2)}`,
      },
      signatures: [
        "Prepared By (Finance Officer)",
        "Reviewed By (Financial Controller)",
        "Approved By (General Manager)",
      ],
      footerNote: `${orgName} · ${periodWord} Budget Report (${summary.periodLabel})`,
    };
  };

  const handleDownloadPdf = async () => {
    if (summary.entries.length === 0) {
      toast.info("No daily budget records in this period to download as PDF.");
      return;
    }
    setExportingPdf(true);
    try {
      const { fileName, pageCount } = await exportStructuredLongListPdfWithLogo(buildSummaryPdfSpec());
      toast.success(`Downloaded ${fileName} (${pageCount} page${pageCount === 1 ? "" : "s"})`);
    } catch (err) {
      console.error("Budget summary PDF export failed:", err);
      toast.error("Could not generate PDF. Please try Print.");
    } finally {
      setExportingPdf(false);
    }
  };

  const handlePrint = () => {
    if (summary.entries.length === 0) {
      toast.info("No daily budget records in this period to print.");
      return;
    }
    printStructuredLongListHtml(buildSummaryPdfSpec());
  };

  const handleExportCsv = () => {
    if (summary.entries.length === 0) {
      toast.info("No daily budget records in this period to export.");
      return;
    }
    const headers = [
      "DATE",
      "DESCRIPTION",
      "EXPENSES FOR",
      "EXPENSES CODE",
      "REQUESTED BY",
      "AMOUNT (TSH)",
      "AMOUNT PAID (TSH)",
      "BALANCE (TSH)",
      "AMOUNT (USD)",
      "AMOUNT PAID (USD)",
      "BALANCE (USD)",
      "PAID STATUS",
      "RECEIVED BY",
    ];
    const rows = summary.entries.map((e) => {
      const st = computeDailyBudgetSettlement(e);
      return [
        e.budget_date,
        `"${String(e.description || "").replace(/"/g, '""')}"`,
        `"${String(e.expenses_for || "").replace(/"/g, '""')}"`,
        `"${String(e.expenses_code || suggestExpenseCode(e.category)).replace(/"/g, '""')}"`,
        `"${String(e.requested_by || "").replace(/"/g, '""')}"`,
        st.amountTzs,
        st.paidTzs,
        st.balanceTzs,
        st.amountUsd.toFixed(2),
        st.paidUsd.toFixed(2),
        st.balanceUsd.toFixed(2),
        st.paidStatus.toUpperCase(),
        `"${String(e.received_by || "").replace(/"/g, '""')}"`,
      ];
    });
    const csv = "data:text/csv;charset=utf-8," + [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const link = document.createElement("a");
    link.href = encodeURI(csv);
    link.download = `Daily_Budget_Report_${summary.fileSlug}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success("Budget summary CSV exported");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[94vh] overflow-y-auto sm:max-w-6xl p-4 sm:p-6">
        <DialogHeader className="print:hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
            <div>
              <DialogTitle className="flex items-center gap-2 text-lg">
                <BarChart3 className="h-5 w-5 text-primary" />
                Budget Spend Report (Weekly, Monthly &amp; Yearly Totals)
              </DialogTitle>
              <DialogDescription className="text-xs">
                Automatically rolls up your Daily Budget entries into Weekly, Monthly, and Annual totals in Tsh and USD.
              </DialogDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={handleExportExcel}
                className="gap-1.5 text-xs border-emerald-600/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" /> Download Excel
              </Button>
              <Button variant="outline" size="sm" onClick={handleExportCsv} className="gap-1.5 text-xs">
                CSV
              </Button>
              <Button variant="outline" size="sm" onClick={handlePrint} className="gap-1.5 text-xs">
                <Printer className="h-3.5 w-3.5" /> Print
              </Button>
              <Button
                size="sm"
                onClick={handleDownloadPdf}
                disabled={exportingPdf || loading}
                className="gap-1.5 text-xs font-semibold shadow-xs"
              >
                {exportingPdf ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileDown className="h-3.5 w-3.5" />}
                {exportingPdf ? "Generating PDF…" : "Download PDF"}
              </Button>
            </div>
          </div>
        </DialogHeader>

        {/* Controls */}
        <div className="rounded-xl border border-border bg-muted/30 p-3.5 flex flex-wrap items-end justify-between gap-3 print:hidden">
          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex rounded-lg border border-border bg-background p-1">
              {(["weekly", "monthly", "yearly"] as DailyBudgetReportPeriod[]).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPeriod(p)}
                  className={`px-3.5 py-1.5 text-xs font-semibold rounded-md capitalize transition-colors cursor-pointer ${
                    period === p
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {p === "weekly" ? "Weekly Total" : p === "monthly" ? "Monthly Total" : "Yearly Total"}
                </button>
              ))}
            </div>

            <div className="space-y-1">
              <Label className="text-[11px] font-semibold flex items-center gap-1">
                <Calendar className="h-3 w-3 text-primary" />
                {period === "weekly" ? "Any Date in Week" : period === "monthly" ? "Select Month" : "Select Year"}
              </Label>
              {period === "weekly" ? (
                <Input
                  type="date"
                  value={weekDate}
                  onChange={(e) => setWeekDate(e.target.value)}
                  className="h-8 text-xs bg-background w-40"
                />
              ) : period === "monthly" ? (
                <Input
                  type="month"
                  value={monthValue}
                  onChange={(e) => setMonthValue(e.target.value)}
                  className="h-8 text-xs bg-background w-44"
                />
              ) : (
                <select
                  value={yearValue}
                  onChange={(e) => setYearValue(e.target.value)}
                  className="h-8 rounded-md border border-input bg-background px-3 text-xs w-32"
                >
                  {availableYears.map((y) => (
                    <option key={y} value={y}>{y}</option>
                  ))}
                </select>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <Button type="button" size="sm" variant="outline" className="h-8 text-xs" onClick={() => handleShiftPeriod(0)}>
              {period === "weekly" ? "This Week" : period === "monthly" ? "This Month" : "This Year"}
            </Button>
            <Button type="button" size="sm" variant="outline" className="h-8 text-xs" onClick={() => handleShiftPeriod(-1)}>
              {period === "weekly" ? "Last Week" : period === "monthly" ? "Last Month" : "Last Year"}
            </Button>
          </div>
        </div>

        {/* Report Sheet */}
        {loading ? (
          <div className="py-12 flex items-center justify-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading daily budget records…
          </div>
        ) : (
          <div
            id="daily-budget-summary-report"
            className="rounded-xl border border-slate-200 bg-white text-slate-900 p-6 space-y-5 shadow-xs"
          >
            {/* Header */}
            <div className="border-b-2 border-slate-900 pb-3 flex flex-wrap justify-between items-start gap-3">
              <div className="flex items-center gap-3">
                <CompanyBrandLogo
                  logoUrl={organisation?.logo_url}
                  companyName={organisation?.name || "LOGISTIXWARE LOGISTICS"}
                  className="h-12 w-12 rounded-lg border border-slate-200"
                />
                <div>
                  <h2 className="text-xl font-black uppercase tracking-wide text-slate-900">
                    {organisation?.name || "LOGISTIXWARE LOGISTICS"}
                  </h2>
                  <p className="text-xs font-bold uppercase tracking-wider text-blue-700 mt-0.5">
                    {period === "weekly"
                      ? "WEEKLY TOTAL BUDGET REPORT (MON – SUN)"
                      : period === "monthly"
                      ? "MONTHLY TOTAL BUDGET REPORT"
                      : "ANNUAL (YEARLY) TOTAL BUDGET REPORT"}{" "}
                    — COMPILED FROM DAILY BUDGETS
                  </p>
                </div>
              </div>
              <div className="text-right">
                <div className="inline-block bg-slate-900 text-white text-xs font-bold px-3 py-1 rounded">
                  {summary.periodLabel}
                </div>
                <div className="text-[11px] text-slate-500 mt-1 font-mono">
                  Range: {summary.startDate} to {summary.endDate} · Generated: {formatDate(new Date().toISOString())}
                </div>
              </div>
            </div>

            {/* 4 Dual-Currency KPI Boxes */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-lg border border-blue-200 bg-blue-50 p-3">
                <div className="text-[10px] font-bold uppercase tracking-wider text-blue-800">Total Budget (Tsh)</div>
                <div className="text-lg font-black text-slate-900 font-mono mt-0.5">
                  Tsh {summary.totals.amountTzs.toLocaleString()}
                </div>
                <div className="text-[10px] text-slate-600 font-mono">
                  Paid: {summary.totals.paidTzs.toLocaleString()} · Bal: {summary.totals.balanceTzs.toLocaleString()}
                </div>
              </div>

              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3">
                <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-800">Total Budget (USD)</div>
                <div className="text-lg font-black text-slate-900 font-mono mt-0.5">
                  ${summary.totals.amountUsd.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </div>
                <div className="text-[10px] text-slate-600 font-mono">
                  Paid: ${summary.totals.paidUsd.toFixed(2)} · Bal: ${summary.totals.balanceUsd.toFixed(2)}
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-700">Budget Lines Recorded</div>
                <div className="text-lg font-black text-slate-900 font-mono mt-0.5">
                  {summary.entryCount}
                </div>
                <div className="text-[10px] text-slate-600">
                  {summary.paidCount} Paid · {summary.partialCount} Partial · {summary.unpaidCount} Unpaid
                </div>
              </div>

              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3">
                <div className="text-[10px] font-bold uppercase tracking-wider text-amber-800">Pending Balances</div>
                <div className="text-sm font-black text-slate-900 font-mono mt-1">
                  Tsh {summary.totals.balanceTzs.toLocaleString()}
                </div>
                <div className="text-sm font-black text-emerald-800 font-mono">
                  ${summary.totals.balanceUsd.toFixed(2)} USD
                </div>
              </div>
            </div>

            {summary.entryCount === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-300 py-10 text-center text-xs text-slate-500">
                No daily budget entries recorded for <strong>{summary.periodLabel}</strong> yet.
              </div>
            ) : (
              <>
                {/* 1. Time Breakdown (7 Days for Weekly / Days for Monthly / Months for Yearly) */}
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5">
                    1.{" "}
                    {period === "weekly"
                      ? "Daily Budgets Forming This Week (Mon – Sun)"
                      : period === "monthly"
                      ? "Daily Totals Breakdown"
                      : "Monthly Totals Breakdown (Jan – Dec)"}
                  </h3>
                  <table className="w-full text-[11px] border border-slate-300 border-collapse">
                    <thead className="bg-slate-900 text-white text-[10px] uppercase">
                      <tr>
                        <th className="p-2 text-left border border-slate-700">
                          {period === "yearly" ? "Month" : "Daily Budget Date"}
                        </th>
                        <th className="p-2 text-right border border-slate-700">Items</th>
                        <th className="p-2 text-right border border-slate-700">Amount (Tsh)</th>
                        <th className="p-2 text-right border border-slate-700">Paid (Tsh)</th>
                        <th className="p-2 text-right border border-slate-700">Balance (Tsh)</th>
                        <th className="p-2 text-right border border-slate-700">Amount (USD)</th>
                        <th className="p-2 text-right border border-slate-700">Paid (USD)</th>
                        <th className="p-2 text-right border border-slate-700">Balance (USD)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {summary.byTimeBucket.map((b) => (
                        <tr key={b.key} className={b.count === 0 ? "text-slate-400" : ""}>
                          <td className="p-2 font-semibold border border-slate-200">
                            {period === "monthly" ? formatDate(b.key) : b.label}
                          </td>
                          <td className="p-2 text-right font-mono border border-slate-200">{b.count}</td>
                          <td className="p-2 text-right font-mono border border-slate-200">{b.amountTzs.toLocaleString()}</td>
                          <td className="p-2 text-right font-mono border border-slate-200">{b.paidTzs.toLocaleString()}</td>
                          <td className="p-2 text-right font-mono font-bold border border-slate-200">{b.balanceTzs.toLocaleString()}</td>
                          <td className="p-2 text-right font-mono border border-slate-200">${b.amountUsd.toFixed(2)}</td>
                          <td className="p-2 text-right font-mono border border-slate-200">${b.paidUsd.toFixed(2)}</td>
                          <td className="p-2 text-right font-mono font-bold border border-slate-200">${b.balanceUsd.toFixed(2)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="bg-slate-100 font-black border-t-2 border-slate-900">
                      <tr>
                        <td className="p-2 border border-slate-300 uppercase">Grand Total ({summary.periodLabel})</td>
                        <td className="p-2 text-right font-mono border border-slate-300">{summary.entryCount}</td>
                        <td className="p-2 text-right font-mono border border-slate-300">{summary.totals.amountTzs.toLocaleString()}</td>
                        <td className="p-2 text-right font-mono border border-slate-300">{summary.totals.paidTzs.toLocaleString()}</td>
                        <td className="p-2 text-right font-mono border border-slate-300">{summary.totals.balanceTzs.toLocaleString()}</td>
                        <td className="p-2 text-right font-mono border border-slate-300">${summary.totals.amountUsd.toFixed(2)}</td>
                        <td className="p-2 text-right font-mono border border-slate-300">${summary.totals.paidUsd.toFixed(2)}</td>
                        <td className="p-2 text-right font-mono border border-slate-300">${summary.totals.balanceUsd.toFixed(2)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>

                {/* Weekly Rollup inside Monthly report */}
                {period === "monthly" && summary.byWeekBucket && summary.byWeekBucket.length > 0 && (
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5">
                      Weekly Rollup Within {summary.periodLabel}
                    </h3>
                    <table className="w-full text-[11px] border border-slate-300 border-collapse">
                      <thead className="bg-slate-100 text-[10px] uppercase text-slate-700">
                        <tr>
                          <th className="p-2 text-left border border-slate-300">Week</th>
                          <th className="p-2 text-right border border-slate-300">Items</th>
                          <th className="p-2 text-right border border-slate-300">Amount (Tsh)</th>
                          <th className="p-2 text-right border border-slate-300">Paid (Tsh)</th>
                          <th className="p-2 text-right border border-slate-300">Balance (Tsh)</th>
                          <th className="p-2 text-right border border-slate-300">Amount (USD)</th>
                          <th className="p-2 text-right border border-slate-300">Paid (USD)</th>
                          <th className="p-2 text-right border border-slate-300">Balance (USD)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {summary.byWeekBucket.map((w) => (
                          <tr key={w.key}>
                            <td className="p-2 font-semibold border border-slate-200">{w.label}</td>
                            <td className="p-2 text-right font-mono border border-slate-200">{w.count}</td>
                            <td className="p-2 text-right font-mono border border-slate-200">{w.amountTzs.toLocaleString()}</td>
                            <td className="p-2 text-right font-mono border border-slate-200">{w.paidTzs.toLocaleString()}</td>
                            <td className="p-2 text-right font-mono font-bold border border-slate-200">{w.balanceTzs.toLocaleString()}</td>
                            <td className="p-2 text-right font-mono border border-slate-200">${w.amountUsd.toFixed(2)}</td>
                            <td className="p-2 text-right font-mono border border-slate-200">${w.paidUsd.toFixed(2)}</td>
                            <td className="p-2 text-right font-mono font-bold border border-slate-200">${w.balanceUsd.toFixed(2)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* 2. Expenses Code Summary */}
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5">
                    2. Breakdown by Expenses Code
                  </h3>
                  <table className="w-full text-[11px] border border-slate-300 border-collapse">
                    <thead className="bg-slate-100 text-[10px] uppercase text-slate-700">
                      <tr>
                        <th className="p-2 text-left border border-slate-300">Expenses Code</th>
                        <th className="p-2 text-right border border-slate-300">Lines</th>
                        <th className="p-2 text-right border border-slate-300">Amount (Tsh)</th>
                        <th className="p-2 text-right border border-slate-300">Paid (Tsh)</th>
                        <th className="p-2 text-right border border-slate-300">Balance (Tsh)</th>
                        <th className="p-2 text-right border border-slate-300">Amount (USD)</th>
                        <th className="p-2 text-right border border-slate-300">Paid (USD)</th>
                        <th className="p-2 text-right border border-slate-300">Balance (USD)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {summary.byExpenseCode.map((c) => (
                        <tr key={c.key}>
                          <td className="p-2 font-semibold border border-slate-200">{c.label}</td>
                          <td className="p-2 text-right font-mono border border-slate-200">{c.count}</td>
                          <td className="p-2 text-right font-mono border border-slate-200">{c.amountTzs.toLocaleString()}</td>
                          <td className="p-2 text-right font-mono border border-slate-200">{c.paidTzs.toLocaleString()}</td>
                          <td className="p-2 text-right font-mono font-bold border border-slate-200">{c.balanceTzs.toLocaleString()}</td>
                          <td className="p-2 text-right font-mono border border-slate-200">${c.amountUsd.toFixed(2)}</td>
                          <td className="p-2 text-right font-mono border border-slate-200">${c.paidUsd.toFixed(2)}</td>
                          <td className="p-2 text-right font-mono font-bold border border-slate-200">${c.balanceUsd.toFixed(2)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* 3. Itemized Daily Register (shown on Weekly & Monthly reports) */}
                {(period === "weekly" || period === "monthly") && (
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5">
                      3. Itemized Daily Budget Lines ({summary.entries.length} entries)
                    </h3>
                    <table className="w-full text-[10px] border border-slate-300 border-collapse">
                      <thead className="bg-slate-100 uppercase text-slate-700">
                        <tr>
                          <th className="p-1.5 text-left border border-slate-300">Date</th>
                          <th className="p-1.5 text-left border border-slate-300">Description</th>
                          <th className="p-1.5 text-left border border-slate-300">Expenses For</th>
                          <th className="p-1.5 text-left border border-slate-300">Expenses Code</th>
                          <th className="p-1.5 text-left border border-slate-300">Requested By</th>
                          <th className="p-1.5 text-right border border-slate-300">Amt (Tsh)</th>
                          <th className="p-1.5 text-right border border-slate-300">Paid (Tsh)</th>
                          <th className="p-1.5 text-right border border-slate-300">Bal (Tsh)</th>
                          <th className="p-1.5 text-right border border-slate-300">Amt (USD)</th>
                          <th className="p-1.5 text-right border border-slate-300">Bal (USD)</th>
                          <th className="p-1.5 text-center border border-slate-300">Paid</th>
                          <th className="p-1.5 text-left border border-slate-300">Received By</th>
                        </tr>
                      </thead>
                      <tbody>
                        {entriesPagination.pageItems.map((row) => {
                          const st = computeDailyBudgetSettlement(row);
                          return (
                            <tr key={row.id} className="border-b border-slate-200">
                              <td className="p-1.5 font-mono whitespace-nowrap border border-slate-200">{row.budget_date}</td>
                              <td className="p-1.5 font-medium border border-slate-200">{row.description}</td>
                              <td className="p-1.5 border border-slate-200">{row.expenses_for || "--"}</td>
                              <td className="p-1.5 font-mono border border-slate-200">{row.expenses_code || suggestExpenseCode(row.category)}</td>
                              <td className="p-1.5 border border-slate-200">{row.requested_by || "--"}</td>
                              <td className="p-1.5 text-right font-mono border border-slate-200">{st.amountTzs > 0 ? st.amountTzs.toLocaleString() : "-"}</td>
                              <td className="p-1.5 text-right font-mono border border-slate-200">{st.paidTzs > 0 ? st.paidTzs.toLocaleString() : "-"}</td>
                              <td className="p-1.5 text-right font-mono font-bold border border-slate-200">{st.amountTzs > 0 ? st.balanceTzs.toLocaleString() : "-"}</td>
                              <td className="p-1.5 text-right font-mono border border-slate-200">{st.amountUsd > 0 ? `$${st.amountUsd.toFixed(2)}` : "-"}</td>
                              <td className="p-1.5 text-right font-mono font-bold border border-slate-200">{st.amountUsd > 0 ? `$${st.balanceUsd.toFixed(2)}` : "-"}</td>
                              <td className="p-1.5 text-center uppercase font-bold border border-slate-200">{st.paidStatus}</td>
                              <td className="p-1.5 border border-slate-200">{row.received_by || "--"}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    <DataPaginationBar
                      compact
                      className="mt-2 bg-slate-50 border-slate-200 text-slate-700"
                      page={entriesPagination.page}
                      totalPages={entriesPagination.totalPages}
                      pageSize={entriesPagination.pageSize}
                      totalItems={entriesPagination.totalItems}
                      startIndex={entriesPagination.startIndex}
                      endIndex={entriesPagination.endIndex}
                      onPageChange={entriesPagination.setPage}
                      onPageSizeChange={entriesPagination.setPageSize}
                      itemLabel="budget lines"
                    />
                  </div>
                )}
              </>
            )}

            {/* Signatures */}
            <div className="grid grid-cols-3 gap-6 pt-6 border-t border-slate-200 text-[11px] text-center">
              <div className="border-t border-slate-900 pt-2">
                <p className="font-bold">Prepared By (Finance Officer)</p>
              </div>
              <div className="border-t border-slate-900 pt-2">
                <p className="font-bold">Reviewed By (Financial Controller)</p>
              </div>
              <div className="border-t border-slate-900 pt-2">
                <p className="font-bold">Approved By (General Manager)</p>
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
