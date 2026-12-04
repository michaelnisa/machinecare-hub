import { useMemo, useRef, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
import jsPDF from "jspdf";
import html2canvas from "html2canvas";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";
import { DEFAULT_FUEL_STATIONS } from "@/services/customerService";
import {
  buildFuelCostReport,
  type FuelLogLike,
  type FuelMachineLike,
  type FuelReportPeriod,
} from "@/lib/fuelReportUtils";

interface FuelCostReportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  logs: FuelLogLike[];
  machines: FuelMachineLike[];
  organisationName?: string;
}

export function FuelCostReportDialog({
  open,
  onOpenChange,
  logs,
  machines,
  organisationName = "LOGISTIXWARE LOGISTICS",
}: FuelCostReportDialogProps) {
  const today = new Date();
  const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const currentMonthIso = todayIso.slice(0, 7);
  const currentYearStr = String(today.getFullYear());

  const [period, setPeriod] = useState<FuelReportPeriod>("monthly");
  const [weekDate, setWeekDate] = useState<string>(todayIso);
  const [monthValue, setMonthValue] = useState<string>(currentMonthIso);
  const [yearValue, setYearValue] = useState<string>(currentYearStr);
  const [machineFilter, setMachineFilter] = useState<string>("all");
  const [stationFilter, setStationFilter] = useState<string>("all");
  const [exportingPdf, setExportingPdf] = useState(false);

  const sheetRef = useRef<HTMLDivElement>(null);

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

  const availableStations = useMemo(() => {
    const set = new Set<string>(DEFAULT_FUEL_STATIONS);
    logs.forEach((l) => {
      const s = String(l.station || "").trim();
      if (s) set.add(s);
    });
    return Array.from(set);
  }, [logs]);

  const report = useMemo(
    () =>
      buildFuelCostReport(logs, machines, {
        period,
        weekDate,
        monthValue,
        yearValue,
        machineId: machineFilter,
        station: stationFilter,
      }),
    [logs, machines, period, weekDate, monthValue, yearValue, machineFilter, stationFilter]
  );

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

  const handleDownloadPdf = async () => {
    if (!sheetRef.current) return;
    setExportingPdf(true);
    try {
      const element = sheetRef.current;
      const canvas = await html2canvas(element, {
        scale: 2,
        useCORS: true,
        backgroundColor: "#ffffff",
        logging: false,
      });

      const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
      const pageWidth = pdf.internal.pageSize.getWidth();
      const pageHeight = pdf.internal.pageSize.getHeight();
      const margin = 8;
      const usableWidth = pageWidth - margin * 2;
      const usableHeight = pageHeight - margin * 2;

      const imgData = canvas.toDataURL("image/png");
      const imgHeight = (canvas.height * usableWidth) / canvas.width;

      let heightLeft = imgHeight;
      let position = margin;

      pdf.addImage(imgData, "PNG", margin, position, usableWidth, imgHeight);
      heightLeft -= usableHeight;

      while (heightLeft > 1) {
        position = margin - (imgHeight - heightLeft);
        pdf.addPage();
        pdf.addImage(imgData, "PNG", margin, position, usableWidth, imgHeight);
        heightLeft -= usableHeight;
      }

      const fileName = `Fuel_Cost_Report_${report.range.fileSlug}.pdf`;
      pdf.save(fileName);
      toast.success(`Downloaded ${fileName}`);
    } catch (err: any) {
      console.error("Fuel PDF export error:", err);
      toast.error("Failed to generate PDF report. Please try Print to PDF.");
    } finally {
      setExportingPdf(false);
    }
  };

  const handleExportCsv = () => {
    if (report.transactions.length === 0) {
      toast.info("No fuel records in this period to export.");
      return;
    }
    const headers = [
      "Date",
      "Vehicle",
      "Station",
      "Odometer (km)",
      "Litres (L)",
      "Original Amount",
      "Currency",
      "Cost (TZS)",
      "Notes",
    ];
    const rows = report.transactions.map((t) => [
      t.recorded_at,
      `"${t.vehicleLabel.replace(/"/g, '""')}"`,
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
    link.download = `Fuel_Cost_Report_${report.range.fileSlug}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success("Fuel cost CSV exported");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[94vh] overflow-y-auto sm:max-w-5xl p-4 sm:p-6">
        <style>{`
          @media print {
            body * { visibility: hidden !important; }
            #fuel-cost-report-sheet, #fuel-cost-report-sheet * { visibility: visible !important; }
            #fuel-cost-report-sheet {
              position: fixed !important;
              left: 0 !important;
              top: 0 !important;
              width: 100vw !important;
              max-width: 100% !important;
              padding: 8mm !important;
              background: #ffffff !important;
              color: #0f172a !important;
              border: none !important;
              box-shadow: none !important;
              z-index: 9999999 !important;
            }
            @page { size: A4 portrait; margin: 8mm; }
          }
        `}</style>

        <DialogHeader className="print:hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
            <div>
              <DialogTitle className="flex items-center gap-2 text-lg">
                <Fuel className="h-5 w-5 text-primary" />
                Fuel Cost Report (Weekly / Monthly / Yearly)
              </DialogTitle>
              <DialogDescription className="text-xs">
                Filter fleet fuel costs by week, month, year, vehicle, or station and download as a formatted PDF.
              </DialogDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" onClick={handleExportCsv} className="gap-1.5 text-xs">
                <FileSpreadsheet className="h-3.5 w-3.5" /> CSV
              </Button>
              <Button variant="outline" size="sm" onClick={() => window.print()} className="gap-1.5 text-xs">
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
            <div className="inline-flex rounded-lg border border-border bg-background p-1">
              {(["weekly", "monthly", "yearly"] as FuelReportPeriod[]).map((p) => (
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
                  {p}
                </button>
              ))}
            </div>

            {/* Quick This / Last shortcuts */}
            <div className="flex items-center gap-1.5">
              <Button type="button" size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => handleShiftPeriod(0)}>
                {period === "weekly" ? "This Week" : period === "monthly" ? "This Month" : "This Year"}
              </Button>
              <Button type="button" size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => handleShiftPeriod(-1)}>
                {period === "weekly" ? "Last Week" : period === "monthly" ? "Last Month" : "Last Year"}
              </Button>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <Label className="text-[11px] font-semibold flex items-center gap-1">
                <Calendar className="h-3 w-3 text-primary" />
                {period === "weekly" ? "Select Date in Week" : period === "monthly" ? "Select Month" : "Select Year"}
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
                <Building2 className="h-3 w-3 text-primary" /> Fuel Station
              </Label>
              <select
                value={stationFilter}
                onChange={(e) => setStationFilter(e.target.value)}
                className="h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs"
              >
                <option value="all">All Fuel Stations</option>
                {availableStations.map((st) => (
                  <option key={st} value={st}>{st}</option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Printable / PDF A4 Report Sheet */}
        <div
          id="fuel-cost-report-sheet"
          ref={sheetRef}
          className="rounded-xl border border-slate-200 bg-white text-slate-900 p-6 space-y-5 shadow-xs"
        >
          {/* Formal Header */}
          <div className="border-b-2 border-slate-900 pb-3 flex flex-wrap justify-between items-start gap-3">
            <div>
              <h2 className="text-xl font-black uppercase tracking-wide text-slate-900">
                {organisationName}
              </h2>
              <p className="text-xs font-semibold uppercase tracking-wider text-amber-700 mt-0.5">
                {period.toUpperCase()} FUEL COST &amp; CONSUMPTION REPORT
              </p>
              <p className="text-[11px] text-slate-600 mt-1">
                Vehicle Scope: <strong>{selectedVehicleLabel}</strong> · Station Scope:{" "}
                <strong>{stationFilter === "all" ? "All Stations" : stationFilter}</strong>
              </p>
            </div>
            <div className="text-right">
              <div className="inline-block bg-slate-900 text-white text-xs font-bold px-3 py-1 rounded">
                {report.range.label}
              </div>
              <div className="text-[11px] text-slate-500 mt-1 font-mono">
                Period: {report.range.startDate} to {report.range.endDate}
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
                    {report.transactions.map((tx) => (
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
