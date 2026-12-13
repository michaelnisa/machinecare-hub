import { useMemo, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DataPaginationBar, usePagination } from "@/components/ui/data-pagination";
import {
  FileDown,
  Printer,
  FileSpreadsheet,
  Fuel,
  Calendar,
  Building2,
  Truck,
  Loader2,
} from "lucide-react";
import { toast } from "sonner";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";
import {
  getSavedFuelCompanies,
  getSavedFuelStationsForCompany,
  parseFuelCompanyAndStation,
  doesStationBelongToCompany,
} from "@/services/customerService";
import {
  buildFuelCostReport,
  type FuelLogLike,
  type FuelMachineLike,
  type FuelReportPeriod,
} from "@/lib/fuelReportUtils";
import {
  exportStructuredLongListPdfWithLogo,
  printStructuredLongListHtml,
  type StructuredLongListPdfOptions,
} from "@/lib/longListPdf";
import { CompanyBrandLogo, resolveCompanyLogoUrl } from "@/components/CompanyBrandLogo";
import { useAuth } from "@/contexts/AuthContext";

interface FuelCostReportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  logs: FuelLogLike[];
  machines: FuelMachineLike[];
  organisationName?: string;
  extraStations?: string[];
  defaultStation?: string;
}

export function FuelCostReportDialog({
  open,
  onOpenChange,
  logs,
  machines,
  organisationName = "LOGISTIXWARE LOGISTICS",
  extraStations = [],
  defaultStation = "all",
}: FuelCostReportDialogProps) {
  const { organisation } = useAuth();
  const today = new Date();
  const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const currentMonthIso = todayIso.slice(0, 7);
  const firstOfMonthIso = `${currentMonthIso}-01`;
  const currentYearStr = String(today.getFullYear());

  const [period, setPeriod] = useState<FuelReportPeriod>("monthly");
  const [weekDate, setWeekDate] = useState<string>(todayIso);
  const [monthValue, setMonthValue] = useState<string>(currentMonthIso);
  const [yearValue, setYearValue] = useState<string>(currentYearStr);
  const [customStartDate, setCustomStartDate] = useState<string>(firstOfMonthIso);
  const [customEndDate, setCustomEndDate] = useState<string>(todayIso);
  const [machineFilter, setMachineFilter] = useState<string>("all");
  const initialParsed = parseFuelCompanyAndStation(defaultStation === "all" ? "" : defaultStation);
  const [companyFilter, setCompanyFilter] = useState<string>(
    defaultStation === "all" ? "all" : initialParsed.company || "all"
  );
  const [stationFilter, setStationFilter] = useState<string>(
    defaultStation === "all" ? "all" : initialParsed.branch ? initialParsed.fullStation : "all"
  );
  const [exportingPdf, setExportingPdf] = useState(false);

  const availableYears = useMemo(() => {
    const years = new Set<string>([
      currentYearStr,
      String(today.getFullYear() - 1),
      String(today.getFullYear() - 2),
    ]);
    logs.forEach((l) => {
      const y = String(l.recorded_at || "").slice(0, 4);
      if (/^\d{4}$/.test(y)) years.add(y);
    });
    return Array.from(years).sort((a, b) => b.localeCompare(a));
  }, [logs, currentYearStr, today]);

  // Distinct Fuel Companies (ASAS, OLYMPIC, LAKE OIL, TOTAL ENERGY + any custom/recorded companies)
  const availableCompanies = useMemo(() => {
    const map = new Map<string, string>();
    const addCompany = (raw?: string | null) => {
      const parsed = parseFuelCompanyAndStation(raw);
      const comp = parsed.company;
      if (!comp) return;
      const key = comp.toLowerCase();
      if (!map.has(key)) map.set(key, comp);
    };
    getSavedFuelCompanies().forEach(addCompany);
    extraStations.forEach(addCompany);
    logs.forEach((l) => addCompany(l.station));
    return Array.from(map.values());
  }, [logs, extraStations]);

  // Specific Filling Stations belonging to the active Fuel Company (e.g. ASAS Kibaha, ASAS Iringa)
  const availableBranchesForCompany = useMemo(() => {
    if (companyFilter === "all") return [];
    const map = new Map<string, string>();
    const addBranch = (raw?: string | null) => {
      const parsed = parseFuelCompanyAndStation(raw, availableCompanies);
      if (!parsed.fullStation) return;
      if (!doesStationBelongToCompany(parsed.fullStation, companyFilter, availableCompanies)) return;
      const key = parsed.fullStation.toLowerCase();
      if (!map.has(key)) map.set(key, parsed.fullStation);
    };
    getSavedFuelStationsForCompany(companyFilter).forEach(addBranch);
    extraStations.forEach(addBranch);
    logs.forEach((l) => addBranch(l.station));
    return Array.from(map.values());
  }, [companyFilter, logs, extraStations, availableCompanies]);

  // Refill counts per Fuel Company for the active period & vehicle (for 1-click company chips)
  const periodCompanySummary = useMemo(
    () =>
      buildFuelCostReport(logs, machines, {
        period,
        weekDate,
        monthValue,
        yearValue,
        customStartDate,
        customEndDate,
        machineId: machineFilter,
        company: "all",
        station: "all",
      }).byCompany,
    [logs, machines, period, weekDate, monthValue, yearValue, customStartDate, customEndDate, machineFilter]
  );

  const report = useMemo(
    () =>
      buildFuelCostReport(logs, machines, {
        period,
        weekDate,
        monthValue,
        yearValue,
        customStartDate,
        customEndDate,
        machineId: machineFilter,
        company: companyFilter,
        station: stationFilter,
      }),
    [logs, machines, period, weekDate, monthValue, yearValue, customStartDate, customEndDate, machineFilter, companyFilter, stationFilter]
  );

  const activeScopeLabel = useMemo(() => {
    if (stationFilter !== "all") return stationFilter;
    if (companyFilter !== "all") return `${companyFilter} (All Stations)`;
    return "All Fuel Companies & Stations";
  }, [companyFilter, stationFilter]);

  const companyFileSlug = useMemo(() => {
    const raw = stationFilter !== "all" ? stationFilter : companyFilter;
    if (raw === "all") return "All_Companies";
    return raw
      .trim()
      .replace(/[^a-zA-Z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "") || "Company";
  }, [companyFilter, stationFilter]);

  const selectedVehicleLabel = useMemo(() => {
    if (machineFilter === "all") return "All Fleet Vehicles";
    const m = machines.find((x) => x.id === machineFilter);
    return m ? (m.plate_number ? `${m.plate_number} (${m.name})` : m.name) : "Selected Vehicle";
  }, [machineFilter, machines]);

  const handleShiftPeriod = (delta: -1 | 0) => {
    const d = new Date();
    if (period === "weekly") {
      if (delta === -1) d.setDate(d.getDate() - 7);
      setWeekDate(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`);
    } else if (period === "monthly") {
      if (delta === -1) d.setMonth(d.getMonth() - 1);
      setMonthValue(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
    } else {
      setYearValue(String(d.getFullYear() + delta));
    }
  };

  const txPagination = usePagination(report.transactions, 50);

  const buildFuelReportPdfSpec = (): StructuredLongListPdfOptions => ({
    fileName: `Fuel_Report_${companyFileSlug}_${report.range.fileSlug}.pdf`,
    orientation: "landscape",
    organisationName,
    logoUrl: resolveCompanyLogoUrl(organisation, organisationName),
    title:
      companyFilter !== "all"
        ? `FUEL COMPANY STATEMENT — ${companyFilter.toUpperCase()} (${report.range.label})`
        : `FUEL CONSUMPTION & COST REGISTER — ${report.range.label}`,
    subtitle: `Scope: ${activeScopeLabel} · ${report.refillCount} fuel refill transaction(s) across ${report.byStation.length} filling station(s) with repeating headers.`,
    metaLines: [
      { label: "Period", value: report.range.label },
      { label: "Fuel Company", value: companyFilter === "all" ? "All Companies" : companyFilter },
      { label: "Filling Station", value: stationFilter === "all" ? "All Stations" : stationFilter },
      { label: "Refills", value: String(report.refillCount) },
    ],
    kpis: [
      {
        label: "Total Fuel Volume",
        value: `${formatNumber(report.totalLitres)} L`,
        sublabel: `${report.refillCount} fill-ups`,
        tone: "blue",
      },
      {
        label: "Total Cost (TZS)",
        value: formatMoney(report.totalCostTzs),
        sublabel: `USD Equiv: $${report.totalCostUsdEquiv.toLocaleString()}`,
        tone: "amber",
      },
      {
        label: "Average Price / Litre",
        value: formatMoney(report.avgCostPerLitreTzs),
        sublabel: `${report.byStation.length} filling station(s)`,
        tone: "emerald",
      },
      {
        label: "Active Fleet Covered",
        value: `${report.byVehicle.length} truck(s)`,
        sublabel: report.byStation[0] ? `Top Station: ${report.byStation[0].station}` : "—",
        tone: "default",
      },
    ],
    columns: [
      { key: "idx", label: "#", weight: 0.45, align: "center" },
      { key: "date", label: "Date", weight: 0.95 },
      { key: "vehicle", label: "Vehicle", weight: 1.45, bold: true },
      { key: "company", label: "Fuel Company", weight: 1.0 },
      { key: "station", label: "Filling Station", weight: 1.45, bold: true },
      { key: "odometer", label: "Odometer (km)", weight: 1.0, align: "right" },
      { key: "litres", label: "Litres (L)", weight: 0.9, align: "right", bold: true },
      { key: "native", label: "Original Cost", weight: 1.1, align: "right" },
      { key: "cost_tzs", label: "Cost (TZS)", weight: 1.2, align: "right", bold: true },
      { key: "notes", label: "Order / Receipt / Trip Notes", weight: 2.0 },
    ],
    rows: report.transactions.map((tx, idx) => ({
      cells: {
        idx: idx + 1,
        date: formatDate(tx.recorded_at),
        vehicle: tx.vehicleLabel,
        company: tx.company,
        station: tx.station,
        odometer: tx.odometer != null ? `${formatNumber(tx.odometer)} km` : "-",
        litres: `${formatNumber(tx.litres)} L`,
        native: `${tx.nativeCost.toLocaleString()} ${tx.currency}`,
        cost_tzs: formatMoney(tx.costTzs),
        notes: tx.notes || "-",
      },
    })),
    totalsRow: {
      vehicle: `GRAND TOTAL (${report.refillCount} refills)`,
      station: `${report.byStation.length} station(s)`,
      litres: `${formatNumber(report.totalLitres)} L`,
      cost_tzs: formatMoney(report.totalCostTzs),
      notes: `Approx. $${report.totalCostUsdEquiv.toLocaleString()} USD`,
    },
    signatures: [
      "Prepared By (Fleet Ops)",
      "Reviewed By (Finance)",
      "Approved By (General Manager)",
    ],
    footerNote: `${organisationName} · Fuel Report (${activeScopeLabel} · ${report.range.label})`,
  });

  const handleDownloadPdf = async () => {
    if (report.transactions.length === 0) {
      toast.info("No fuel records in this period to download as PDF.");
      return;
    }
    setExportingPdf(true);
    try {
      const { fileName, pageCount } = await exportStructuredLongListPdfWithLogo(buildFuelReportPdfSpec());
      toast.success(`Downloaded ${fileName} (${pageCount} page${pageCount === 1 ? "" : "s"})`);
    } catch (err: any) {
      console.error("Fuel PDF export error:", err);
      toast.error("Failed to generate PDF report. Please try Print.");
    } finally {
      setExportingPdf(false);
    }
  };

  const handlePrint = () => {
    if (report.transactions.length === 0) {
      toast.info("No fuel records in this period to print.");
      return;
    }
    printStructuredLongListHtml(buildFuelReportPdfSpec());
  };

  const handleExportCsv = () => {
    if (report.transactions.length === 0) {
      toast.info("No fuel records in this period to export.");
      return;
    }
    const headers = [
      "Date",
      "Vehicle",
      "Fuel Company",
      "Filling Station",
      "Odometer (km)",
      "Litres (L)",
      "Original Amount",
      "Currency",
      "Cost (TZS)",
      "Order / Receipt / Notes",
    ];
    const rows = report.transactions.map((t) => [
      t.recorded_at,
      `"${t.vehicleLabel.replace(/"/g, '""')}"`,
      `"${t.company.replace(/"/g, '""')}"`,
      `"${t.station.replace(/"/g, '""')}"`,
      t.odometer ?? "",
      t.litres,
      t.nativeCost,
      t.currency,
      t.costTzs,
      `"${t.notes.replace(/"/g, '""')}"`,
    ]);
    const csv = "data:text/csv;charset=utf-8," + [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const link = document.createElement("a");
    link.href = encodeURI(csv);
    link.download = `Fuel_Report_${companyFileSlug}_${report.range.fileSlug}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success("Fuel report CSV exported");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[94vh] overflow-y-auto sm:max-w-5xl p-4 sm:p-6">
        <DialogHeader className="print:hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
            <div>
              <DialogTitle className="flex items-center gap-2 text-lg">
                <Fuel className="h-5 w-5 text-primary" />
                Fuel Report by Filling Company / Station
              </DialogTitle>
              <DialogDescription className="text-xs">
                Filter fleet fuel refills by Fuel Company (e.g. ASAS, OLYMPIC, LAKE OIL, TOTAL ENERGY) — every report includes exact Filling Station branch names (e.g. ASAS Kibaha, ASAS Iringa).
              </DialogDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" onClick={handleExportCsv} className="gap-1.5 text-xs">
                <FileSpreadsheet className="h-3.5 w-3.5" /> CSV
              </Button>
              <Button variant="outline" size="sm" onClick={handlePrint} className="gap-1.5 text-xs">
                <Printer className="h-3.5 w-3.5" /> Print
              </Button>
              <Button
                size="sm"
                onClick={handleDownloadPdf}
                disabled={exportingPdf}
                className="gap-1.5 text-xs font-semibold shadow-xs"
              >
                {exportingPdf ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileDown className="h-3.5 w-3.5" />}
                {exportingPdf ? "Generating PDF…" : "Download PDF"}
              </Button>
            </div>
          </div>
        </DialogHeader>

        {/* Controls Bar */}
        <div className="rounded-xl border border-border bg-muted/30 p-3.5 space-y-3 print:hidden">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Period Tabs */}
            <div className="inline-flex flex-wrap rounded-lg border border-border bg-background p-1 gap-0.5">
              {(
                [
                  { id: "weekly", label: "Weekly" },
                  { id: "monthly", label: "Monthly" },
                  { id: "yearly", label: "Yearly" },
                  { id: "custom", label: "Custom Range" },
                  { id: "all", label: "All Time" },
                ] as { id: FuelReportPeriod; label: string }[]
              ).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPeriod(p.id)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    period === p.id
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            {/* Quick This / Last shortcuts */}
            {(period === "weekly" || period === "monthly" || period === "yearly") && (
              <div className="flex items-center gap-1.5">
                <Button type="button" size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => handleShiftPeriod(0)}>
                  {period === "weekly" ? "This Week" : period === "monthly" ? "This Month" : "This Year"}
                </Button>
                <Button type="button" size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => handleShiftPeriod(-1)}>
                  {period === "weekly" ? "Last Week" : period === "monthly" ? "Last Month" : "Last Year"}
                </Button>
              </div>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <Label className="text-[11px] font-semibold flex items-center gap-1">
                <Calendar className="h-3 w-3 text-primary" />
                {period === "weekly"
                  ? "Select Date in Week"
                  : period === "monthly"
                  ? "Select Month"
                  : period === "yearly"
                  ? "Select Year"
                  : period === "custom"
                  ? "Custom Date Range"
                  : "Date Scope"}
              </Label>
              {period === "weekly" && (
                <Input
                  type="date"
                  value={weekDate}
                  onChange={(e) => setWeekDate(e.target.value)}
                  className="h-8 text-xs bg-background"
                />
              )}
              {period === "monthly" && (
                <Input
                  type="month"
                  value={monthValue}
                  onChange={(e) => setMonthValue(e.target.value)}
                  className="h-8 text-xs bg-background"
                />
              )}
              {period === "yearly" && (
                <select
                  value={yearValue}
                  onChange={(e) => setYearValue(e.target.value)}
                  className="h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                >
                  {availableYears.map((y) => (
                    <option key={y} value={y}>{y}</option>
                  ))}
                </select>
              )}
              {period === "custom" && (
                <div className="grid grid-cols-2 gap-1.5">
                  <Input
                    type="date"
                    value={customStartDate}
                    onChange={(e) => setCustomStartDate(e.target.value)}
                    className="h-8 text-[11px] bg-background px-2"
                    title="From date"
                  />
                  <Input
                    type="date"
                    value={customEndDate}
                    onChange={(e) => setCustomEndDate(e.target.value)}
                    className="h-8 text-[11px] bg-background px-2"
                    title="To date"
                  />
                </div>
              )}
              {period === "all" && (
                <div className="h-8 rounded-md border border-input bg-background/60 px-2.5 flex items-center text-xs text-muted-foreground">
                  All recorded fuel transactions
                </div>
              )}
            </div>

            <div className="space-y-1">
              <Label className="text-[11px] font-semibold flex items-center gap-1">
                <Truck className="h-3 w-3 text-primary" /> Vehicle
              </Label>
              <select
                value={machineFilter}
                onChange={(e) => setMachineFilter(e.target.value)}
                className="h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs"
              >
                <option value="all">All Fleet Vehicles</option>
                {machines.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.plate_number ? `${m.plate_number} (${m.name})` : m.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <Label className="text-[11px] font-semibold flex items-center gap-1">
                <Building2 className="h-3 w-3 text-primary" /> Fuel Company
              </Label>
              <select
                value={companyFilter}
                onChange={(e) => {
                  setCompanyFilter(e.target.value);
                  setStationFilter("all");
                }}
                className="h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs font-medium"
              >
                <option value="all">All Fuel Companies</option>
                {availableCompanies.map((comp) => (
                  <option key={comp} value={comp}>{comp}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Optional Step 2 Branch Sub-Filter when a specific Fuel Company is chosen */}
          {companyFilter !== "all" && availableBranchesForCompany.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-border/60">
              <span className="text-[10.5px] font-semibold text-muted-foreground uppercase tracking-wider mr-1">
                {companyFilter} Stations:
              </span>
              <button
                type="button"
                onClick={() => setStationFilter("all")}
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border transition-colors cursor-pointer ${
                  stationFilter === "all"
                    ? "bg-emerald-600 text-white border-emerald-600"
                    : "bg-background text-foreground border-border hover:border-primary/40"
                }`}
              >
                All {companyFilter} Stations ({availableBranchesForCompany.length})
              </button>
              {availableBranchesForCompany.map((st) => {
                const isSelected = stationFilter.toLowerCase() === st.toLowerCase();
                return (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStationFilter(st)}
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border transition-colors cursor-pointer ${
                      isSelected
                        ? "bg-emerald-600 text-white border-emerald-600"
                        : "bg-background text-foreground border-border hover:border-primary/40"
                    }`}
                  >
                    {st}
                  </button>
                );
              })}
            </div>
          )}

          {/* 1-Click Fuel Company Quick-Select Pills */}
          <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-border/60">
            <span className="text-[10.5px] font-semibold text-muted-foreground uppercase tracking-wider mr-1">
              Quick Filter Company:
            </span>
            <button
              type="button"
              onClick={() => {
                setCompanyFilter("all");
                setStationFilter("all");
              }}
              className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors cursor-pointer ${
                companyFilter === "all"
                  ? "bg-primary text-primary-foreground border-primary"
                  : "bg-background text-foreground border-border hover:border-primary/40"
              }`}
            >
              All Companies ({periodCompanySummary.reduce((s, x) => s + x.refills, 0)})
            </button>
            {availableCompanies.map((comp) => {
              const matched = periodCompanySummary.find(
                (x) => x.company.toLowerCase() === comp.toLowerCase()
              );
              const isSelected = companyFilter.toLowerCase() === comp.toLowerCase();
              return (
                <button
                  key={comp}
                  type="button"
                  onClick={() => {
                    setCompanyFilter(comp);
                    setStationFilter("all");
                  }}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors cursor-pointer ${
                    isSelected
                      ? "bg-amber-600 text-white border-amber-600"
                      : matched
                      ? "bg-background text-foreground border-border hover:border-amber-500/50"
                      : "bg-muted/40 text-muted-foreground border-border/60 hover:text-foreground"
                  }`}
                >
                  {comp} {matched ? `(${matched.refills})` : "(0)"}
                </button>
              );
            })}
          </div>
        </div>

        {/* Printable / PDF A4 Report Sheet */}
        <div
          id="fuel-cost-report-sheet"
          className="rounded-xl border border-slate-200 bg-white text-slate-900 p-6 space-y-5 shadow-xs"
        >
          {/* Formal Header */}
          <div className="border-b-2 border-slate-900 pb-3 flex flex-wrap justify-between items-start gap-3">
            <div className="flex items-start gap-3">
              <CompanyBrandLogo
                logoUrl={organisation?.logo_url}
                companyName={organisationName}
                className="h-12 w-12 rounded-lg border border-slate-200 mt-0.5"
              />
              <div>
                <h2 className="text-xl font-black uppercase tracking-wide text-slate-900">
                  {organisationName}
                </h2>
                <p className="text-xs font-semibold uppercase tracking-wider text-amber-700 mt-0.5">
                  {companyFilter !== "all"
                    ? `FUEL COMPANY STATEMENT — ${companyFilter.toUpperCase()}${stationFilter !== "all" ? ` (${stationFilter.toUpperCase()})` : " (ALL STATIONS)"}`
                    : `${period === "all" ? "COMPLETE" : period.toUpperCase()} FUEL COST & FILLING COMPANY REPORT`}
                </p>
                <p className="text-[11px] text-slate-600 mt-1">
                  Vehicle Scope: <strong>{selectedVehicleLabel}</strong> · Fuel Company / Station:{" "}
                  <strong>{activeScopeLabel}</strong>
                </p>
              </div>
            </div>
            <div className="text-right">
              <div className="inline-block bg-slate-900 text-white text-xs font-bold px-3 py-1 rounded">
                {report.range.label}
              </div>
              <div className="text-[11px] text-slate-500 mt-1 font-mono">
                {period === "all"
                  ? "Scope: Full Historical Ledger"
                  : `Period: ${report.range.startDate} to ${report.range.endDate}`}
              </div>
              <div className="text-[10px] text-slate-500 font-mono">
                Generated: {formatDate(new Date().toISOString())}
              </div>
            </div>
          </div>

          {/* 4 KPI Summary Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3">
              <div className="text-[10px] font-bold uppercase tracking-wider text-amber-800">Total Fuel Cost</div>
              <div className="text-lg font-black text-slate-900 font-mono mt-0.5">
                {formatMoney(report.totalCostTzs)}
              </div>
              <div className="text-[10px] text-slate-600 font-mono">
                ≈ ${report.totalCostUsdEquiv.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD
              </div>
            </div>
            <div className="rounded-lg border border-sky-200 bg-sky-50 p-3">
              <div className="text-[10px] font-bold uppercase tracking-wider text-sky-800">Total Volume</div>
              <div className="text-lg font-black text-slate-900 font-mono mt-0.5">
                {formatNumber(report.totalLitres)} L
              </div>
              <div className="text-[10px] text-slate-600">Diesel / Petrol dispensed</div>
            </div>
            <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-3">
              <div className="text-[10px] font-bold uppercase tracking-wider text-indigo-800">Avg Price / Litre</div>
              <div className="text-lg font-black text-slate-900 font-mono mt-0.5">
                {formatMoney(report.avgCostPerLitreTzs)}
              </div>
              <div className="text-[10px] text-slate-600">Weighted pump average</div>
            </div>
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3">
              <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-800">Total Fill-ups</div>
              <div className="text-lg font-black text-slate-900 font-mono mt-0.5">
                {report.refillCount}
              </div>
              <div className="text-[10px] text-slate-600">
                {report.byStation.length} station(s) · {report.byVehicle.length} vehicle(s)
              </div>
            </div>
          </div>

          {report.refillCount === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 py-10 text-center text-xs text-slate-500">
              No fuel transactions recorded during <strong>{report.range.label}</strong> matching your filters.
            </div>
          ) : (
            <>
              {/* Station & Vehicle Breakdown Side by Side */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5">
                    1. Breakdown by Fuel Station
                  </h3>
                  <table className="w-full text-xs border border-slate-200">
                    <thead className="bg-slate-100 text-[10px] uppercase text-slate-700">
                      <tr>
                        <th className="p-2 text-left">Station</th>
                        <th className="p-2 text-right">Refills</th>
                        <th className="p-2 text-right">Litres</th>
                        <th className="p-2 text-right">Cost (TZS)</th>
                        <th className="p-2 text-right">Share</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {report.byStation.map((st) => (
                        <tr key={st.station}>
                          <td className="p-2 font-semibold text-slate-900">{st.station}</td>
                          <td className="p-2 text-right font-mono">{st.refills}</td>
                          <td className="p-2 text-right font-mono">{formatNumber(st.litres)} L</td>
                          <td className="p-2 text-right font-mono font-bold">{formatMoney(st.costTzs)}</td>
                          <td className="p-2 text-right font-mono text-slate-600">{st.sharePct}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5">
                    2. Breakdown by Vehicle
                  </h3>
                  <table className="w-full text-xs border border-slate-200">
                    <thead className="bg-slate-100 text-[10px] uppercase text-slate-700">
                      <tr>
                        <th className="p-2 text-left">Vehicle</th>
                        <th className="p-2 text-right">Refills</th>
                        <th className="p-2 text-right">Litres</th>
                        <th className="p-2 text-right">Avg / L</th>
                        <th className="p-2 text-right">Cost (TZS)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {report.byVehicle.map((v) => (
                        <tr key={v.machineId}>
                          <td className="p-2 font-semibold text-slate-900">{v.plate}</td>
                          <td className="p-2 text-right font-mono">{v.refills}</td>
                          <td className="p-2 text-right font-mono">{formatNumber(v.litres)} L</td>
                          <td className="p-2 text-right font-mono text-slate-600">{formatMoney(v.avgCostPerLitre)}</td>
                          <td className="p-2 text-right font-mono font-bold">{formatMoney(v.costTzs)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Itemized Fuel Ledger */}
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5">
                  3. Itemized Fuel Refill Register ({report.transactions.length} records)
                </h3>
                <table className="w-full text-[11px] border border-slate-200">
                  <thead className="bg-slate-900 text-white text-[10px] uppercase">
                    <tr>
                      <th className="p-2 text-left">Date</th>
                      <th className="p-2 text-left">Vehicle</th>
                      <th className="p-2 text-left">Fuel Station</th>
                      <th className="p-2 text-right">Odometer</th>
                      <th className="p-2 text-right">Litres</th>
                      <th className="p-2 text-right">Cost (TZS)</th>
                      <th className="p-2 text-left">Trip / Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {txPagination.pageItems.map((tx) => (
                      <tr key={tx.id}>
                        <td className="p-2 font-mono whitespace-nowrap">{formatDate(tx.recorded_at)}</td>
                        <td className="p-2 font-semibold text-slate-900">{tx.vehicleLabel}</td>
                        <td className="p-2 font-medium">{tx.station}</td>
                        <td className="p-2 text-right font-mono text-slate-600">
                          {tx.odometer != null ? `${formatNumber(tx.odometer)} km` : "—"}
                        </td>
                        <td className="p-2 text-right font-mono">{formatNumber(tx.litres)} L</td>
                        <td className="p-2 text-right font-mono font-bold whitespace-nowrap">
                          {formatMoney(tx.costTzs)}
                          {tx.currency !== "TZS" && (
                            <span className="block text-[9px] text-slate-500 font-normal">
                              ({tx.nativeCost.toLocaleString()} {tx.currency})
                            </span>
                          )}
                        </td>
                        <td className="p-2 text-slate-600 max-w-[180px] truncate">{tx.notes || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-slate-100 font-bold text-slate-900 border-t-2 border-slate-900">
                    <tr>
                      <td colSpan={4} className="p-2 text-right uppercase text-[10px]">
                        Grand Total ({report.range.label})
                      </td>
                      <td className="p-2 text-right font-mono">{formatNumber(report.totalLitres)} L</td>
                      <td className="p-2 text-right font-mono text-amber-800">{formatMoney(report.totalCostTzs)}</td>
                      <td className="p-2 font-mono text-[10px] text-slate-600">
                        ≈ ${report.totalCostUsdEquiv.toLocaleString()} USD
                      </td>
                    </tr>
                  </tfoot>
                </table>
                <DataPaginationBar
                  compact
                  className="mt-2 bg-slate-50 border-slate-200 text-slate-700"
                  page={txPagination.page}
                  totalPages={txPagination.totalPages}
                  pageSize={txPagination.pageSize}
                  totalItems={txPagination.totalItems}
                  startIndex={txPagination.startIndex}
                  endIndex={txPagination.endIndex}
                  onPageChange={txPagination.setPage}
                  onPageSizeChange={txPagination.setPageSize}
                  itemLabel="fuel refills"
                />
              </div>
            </>
          )}

          {/* Sign-off Footer */}
          <div className="grid grid-cols-3 gap-4 pt-6 border-t border-slate-200 text-[11px]">
            <div>
              <div className="font-bold uppercase text-[10px] text-slate-500">Prepared By (Fleet Ops)</div>
              <div className="mt-6 border-t border-dashed border-slate-400 pt-1 text-slate-600">Signature &amp; Date</div>
            </div>
            <div>
              <div className="font-bold uppercase text-[10px] text-slate-500">Reviewed By (Finance)</div>
              <div className="mt-6 border-t border-dashed border-slate-400 pt-1 text-slate-600">Signature &amp; Date</div>
            </div>
            <div>
              <div className="font-bold uppercase text-[10px] text-slate-500">Approved By (GM)</div>
              <div className="mt-6 border-t border-dashed border-slate-400 pt-1 text-slate-600">Signature &amp; Stamp</div>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
