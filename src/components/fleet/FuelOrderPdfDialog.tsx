import { useRef, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Printer,
  Download,
  ShieldCheck,
  Truck,
  User,
  Fuel,
  Building2,
  CheckCircle2,
  Lock,
  Calendar,
  MapPin,
} from "lucide-react";
import html2canvas from "html2canvas";
import jsPDF from "jspdf";
import { toast } from "sonner";
import { RealisticBarcode } from "@/components/fleet/WaybillDocumentView";
import { resolveCompanyLogoUrl } from "@/components/CompanyBrandLogo";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";
import { convertToTzs } from "@/services/crossBorderCorridors";
import { isLogistixwareAccount, resolveCompanyContactDetails } from "@/services/customerService";
import {
  canGenerateAuthorizedPdf,
  type FuelRequisitionRecord,
} from "@/services/fuelRequisitionService";

interface FuelOrderPdfDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  requisition: FuelRequisitionRecord | null;
  organisation?: any;
  onMarkDistribution?: (target: "generated" | "driver" | "station") => Promise<void>;
}

export function FuelOrderPdfDialog({
  open,
  onOpenChange,
  requisition,
  organisation,
  onMarkDistribution,
}: FuelOrderPdfDialogProps) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const [downloading, setDownloading] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [markingTarget, setMarkingTarget] = useState<"driver" | "station" | null>(null);

  if (!requisition) return null;

  const isAuthorized = canGenerateAuthorizedPdf(requisition.status);
  const isLogistix = isLogistixwareAccount(organisation);
  const companyName =
    organisation?.name || (isLogistix ? "LOGISTIXWARE TANZANIA LIMITED" : "MachineCare Fleet Operations");
  const companyContact = resolveCompanyContactDetails(organisation);
  const companyAddress = companyContact.address;
  const companyPhone = companyContact.phone;
  const companyEmail = companyContact.email;
  const totalTzs = convertToTzs(requisition.requested_amount, requisition.currency);

  const buildPdfDocument = async (): Promise<jsPDF> => {
    const element = sheetRef.current;
    if (!element) {
      throw new Error("Fuel Order document is not ready yet.");
    }
    const prevWidth = element.style.width;
    const prevMinWidth = element.style.minWidth;
    const prevMaxWidth = element.style.maxWidth;

    element.style.width = "800px";
    element.style.minWidth = "800px";
    element.style.maxWidth = "800px";

    try {
      await new Promise((r) => setTimeout(r, 80));

      const canvas = await html2canvas(element, {
        scale: 2.3,
        backgroundColor: "#ffffff",
        useCORS: true,
        logging: false,
        scrollX: 0,
        scrollY: 0,
        width: 800,
        windowWidth: 800,
      });

      const imgData = canvas.toDataURL("image/jpeg", 0.97);
      const pdf = new jsPDF({
        orientation: "portrait",
        unit: "mm",
        format: "a4",
        compress: true,
      });

      const pageW = pdf.internal.pageSize.getWidth();
      const pageH = pdf.internal.pageSize.getHeight();
      const margin = 6;
      const maxW = pageW - margin * 2;
      const maxH = pageH - margin * 2;

      let imgW = maxW;
      let imgH = (canvas.height * imgW) / canvas.width;
      if (imgH > maxH) {
        const ratio = maxH / imgH;
        imgH = maxH;
        imgW *= ratio;
      }

      const x = margin + (maxW - imgW) / 2;
      const y = margin + (maxH - imgH) / 2;
      pdf.addImage(imgData, "JPEG", x, y, imgW, imgH, undefined, "FAST");
      return pdf;
    } finally {
      element.style.width = prevWidth;
      element.style.minWidth = prevMinWidth;
      element.style.maxWidth = prevMaxWidth;
    }
  };

  const handleDownloadPdf = async () => {
    if (!isAuthorized || !sheetRef.current) return;
    setDownloading(true);
    try {
      const pdf = await buildPdfDocument();
      pdf.save(`FUEL-ORDER-${requisition.requisition_number}.pdf`);

      if (onMarkDistribution) {
        await onMarkDistribution("generated");
      }
      toast.success(`Authorized Fuel Order ${requisition.requisition_number} PDF downloaded`);
    } catch (err: any) {
      toast.error(err?.message || "Failed to generate Fuel Order PDF");
    } finally {
      setDownloading(false);
    }
  };

  const handlePrint = async () => {
    if (!isAuthorized || !sheetRef.current) return;
    setPrinting(true);

    // Log PDF generation in the background without breaking the user gesture for printing
    if (onMarkDistribution && !requisition.pdf_generated_at) {
      void onMarkDistribution("generated").catch(() => {
        // non-blocking before print dialog
      });
    }

    try {
      // Print via an isolated hidden iframe so Radix Dialog transforms and scroll containers
      // NEVER clip, shift, or blank out the printed A4 Fuel Order sheet.
      const iframe = document.createElement("iframe");
      iframe.setAttribute("aria-hidden", "true");
      iframe.style.position = "fixed";
      iframe.style.right = "0";
      iframe.style.bottom = "0";
      iframe.style.width = "0";
      iframe.style.height = "0";
      iframe.style.border = "0";
      iframe.style.opacity = "0";
      iframe.style.pointerEvents = "none";
      document.body.appendChild(iframe);

      const doc = iframe.contentDocument || iframe.contentWindow?.document;
      const win = iframe.contentWindow;
      if (!doc || !win) {
        iframe.remove();
        throw new Error("Print frame unavailable");
      }

      const headStyles = Array.from(
        document.head.querySelectorAll('link[rel="stylesheet"], style')
      )
        .map((node) => node.outerHTML)
        .join("\n");

      const sheetHtml = sheetRef.current.outerHTML;
      const docTitle = `FUEL-ORDER-${requisition.requisition_number}`;

      doc.open();
      doc.write(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>${docTitle}</title>
    ${headStyles}
    <style>
      @page { size: A4 portrait; margin: 8mm; }
      html, body {
        margin: 0 !important;
        padding: 0 !important;
        background: #ffffff !important;
        color: #0f172a !important;
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
      }
      #printable-fuel-order {
        width: 100% !important;
        max-width: 194mm !important;
        margin: 0 auto !important;
        padding: 4mm 6mm !important;
        border: none !important;
        border-radius: 0 !important;
        box-shadow: none !important;
        background: #ffffff !important;
        color: #0f172a !important;
      }
    </style>
  </head>
  <body>
    ${sheetHtml}
  </body>
</html>`);
      doc.close();

      // Wait briefly for stylesheets and company logo image inside the iframe to finish rendering
      await new Promise<void>((resolve) => {
        const imgs = Array.from(doc.querySelectorAll("img"));
        if (imgs.length === 0) {
          setTimeout(resolve, 180);
          return;
        }
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          resolve();
        };
        const timer = setTimeout(finish, 700);
        let remaining = imgs.length;
        const onOne = () => {
          remaining -= 1;
          if (remaining <= 0) {
            clearTimeout(timer);
            setTimeout(finish, 120);
          }
        };
        imgs.forEach((img) => {
          if (img.complete) onOne();
          else {
            img.addEventListener("load", onOne, { once: true });
            img.addEventListener("error", onOne, { once: true });
          }
        });
      });

      const cleanup = () => {
        try {
          iframe.remove();
        } catch {
          // ignore
        }
      };

      win.addEventListener("afterprint", cleanup, { once: true });
      win.focus();
      win.print();

      // Fallback cleanup in case afterprint does not fire in some browsers
      setTimeout(cleanup, 60000);
    } catch {
      // Fallback: render actual PDF blob and open in print-ready browser PDF viewer
      try {
        const pdf = await buildPdfDocument();
        const blobUrl = URL.createObjectURL(pdf.output("blob"));
        const popup = window.open(blobUrl, "_blank", "noopener,noreferrer");
        if (!popup) {
          pdf.save(`FUEL-ORDER-${requisition.requisition_number}.pdf`);
          toast.info("Popup blocked — downloaded Fuel Order PDF so you can print it directly.");
        }
        setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
      } catch (err: any) {
        toast.error(err?.message || "Failed to print Fuel Order PDF");
      }
    } finally {
      setPrinting(false);
    }
  };

  const handleDistribute = async (target: "driver" | "station") => {
    if (!isAuthorized || !onMarkDistribution) return;
    setMarkingTarget(target);
    try {
      await onMarkDistribution(target);
      toast.success(
        target === "driver"
          ? "Recorded: Driver received authorized Fuel Order PDF"
          : "Recorded: Filling Station received authorized Fuel Order PDF"
      );
    } catch (err: any) {
      toast.error(err?.message || "Could not record PDF issuance");
    } finally {
      setMarkingTarget(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-4xl max-h-[94vh] overflow-y-auto p-4 sm:p-6">
        <DialogHeader className="print:hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
            <DialogTitle className="flex items-center gap-2 text-base font-bold">
              <Fuel className="h-4 w-4 text-primary" />
              Authorized Fuel Order PDF · {requisition.requisition_number}
            </DialogTitle>
            {isAuthorized && (
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant={requisition.driver_pdf_sent_at ? "secondary" : "outline"}
                  disabled={markingTarget === "driver"}
                  onClick={() => handleDistribute("driver")}
                  className="h-7 text-xs gap-1"
                >
                  <CheckCircle2
                    className={`h-3.5 w-3.5 ${
                      requisition.driver_pdf_sent_at ? "text-emerald-600" : "text-muted-foreground"
                    }`}
                  />
                  {requisition.driver_pdf_sent_at ? "Driver PDF Issued" : "Mark Driver Received"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={requisition.station_pdf_sent_at ? "secondary" : "outline"}
                  disabled={markingTarget === "station"}
                  onClick={() => handleDistribute("station")}
                  className="h-7 text-xs gap-1"
                >
                  <CheckCircle2
                    className={`h-3.5 w-3.5 ${
                      requisition.station_pdf_sent_at ? "text-emerald-600" : "text-muted-foreground"
                    }`}
                  />
                  {requisition.station_pdf_sent_at ? "Station PDF Issued" : "Mark Station Received"}
                </Button>
              </div>
            )}
          </div>
        </DialogHeader>

        {!isAuthorized ? (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-6 text-center space-y-2 my-4">
            <Lock className="h-8 w-8 text-amber-600 mx-auto" />
            <h3 className="font-bold text-sm text-foreground">
              Control Restriction: Approved Fuel Orders Only
            </h3>
            <p className="text-xs text-muted-foreground max-w-md mx-auto">
              Fuel Order PDF generation and printing is strictly locked until Management approves requisition{" "}
              <span className="font-mono font-semibold text-foreground">{requisition.requisition_number}</span>.
              Current status: <strong className="uppercase">{requisition.status.replace(/_/g, " ")}</strong>.
            </p>
          </div>
        ) : (
          <div
            id="printable-fuel-order"
            ref={sheetRef}
            className="bg-white text-slate-900 rounded-xl border border-slate-200 p-6 space-y-5 shadow-xs print:border-none print:shadow-none"
          >
            {/* Top Accent Bar */}
            <div className="h-1.5 w-full bg-slate-900 rounded-xs" />

            {/* Header */}
            <div className="flex justify-between items-start gap-4 border-b-2 border-slate-900 pb-4">
              <div className="space-y-1.5 max-w-[56%]">
                {(() => {
                  const effectiveLogo = resolveCompanyLogoUrl(organisation, companyName);
                  return effectiveLogo ? (
                    <>
                      <img
                        src={effectiveLogo}
                        alt={companyName}
                        crossOrigin="anonymous"
                        className="h-14 w-auto max-w-[220px] object-contain"
                      />
                      <div className="text-xs font-black uppercase tracking-tight text-slate-900">
                        {companyName}
                      </div>
                    </>
                  ) : (
                    <div className="inline-flex items-center gap-2">
                      <div className="h-10 w-10 rounded-lg bg-slate-950 text-white flex items-center justify-center">
                        <Fuel className="h-5 w-5 text-emerald-400" />
                      </div>
                      <div>
                        <div className="text-lg font-black tracking-tight text-slate-950 uppercase">
                          {companyName}
                        </div>
                        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                          Fuel Requisition Department · Fleet Management System
                        </div>
                      </div>
                    </div>
                  );
                })()}
                <div className="text-[11px] text-slate-600 space-y-0.5">
                  <div className="flex items-center gap-1">
                    <MapPin className="h-3 w-3 text-slate-400 shrink-0" />
                    <span>{companyAddress}</span>
                  </div>
                  <div className="text-[10px] text-slate-500 flex flex-wrap items-center gap-x-2">
                    <span>Tel: <strong className="text-slate-700">{companyPhone}</strong></span>
                    {companyEmail && (
                      <>
                        <span>·</span>
                        <span>Email: <strong className="text-slate-700">{companyEmail}</strong></span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div className="text-right flex flex-col items-end space-y-1">
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-900 text-white text-[10px] font-black uppercase tracking-wider">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-300" />
                  <span>AUTHORIZED FUEL ORDER</span>
                </div>
                <div className="font-mono text-2xl font-black text-slate-950 tracking-tight">
                  {requisition.requisition_number}
                </div>
                <RealisticBarcode code={requisition.requisition_number} />
                <div className="flex items-center gap-2 text-[10px] text-slate-600 pt-0.5">
                  <span className="flex items-center gap-1">
                    <Calendar className="h-3 w-3 text-slate-400" />
                    Approved: <strong>{formatDate(requisition.reviewed_at || requisition.created_at)}</strong>
                  </span>
                  {requisition.approval_code && (
                    <>
                      <span>·</span>
                      <span className="font-mono font-bold text-emerald-800">
                        {requisition.approval_code}
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* Truck, Driver & Filling Station Particulars */}
            <div className="grid grid-cols-2 gap-4 text-xs">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                  <Truck className="h-3.5 w-3.5 text-slate-700" />
                  01. Authorized Vehicle &amp; Driver
                </div>
                <div className="grid grid-cols-2 gap-y-1 text-[11px] pt-1">
                  <span className="text-slate-500">Truck Registration:</span>
                  <span className="font-mono font-black text-slate-950">{requisition.truck_registration}</span>
                  <span className="text-slate-500">Odometer Reading:</span>
                  <span className="font-mono font-semibold text-slate-800">
                    {requisition.odometer_km != null ? `${formatNumber(requisition.odometer_km)} km` : "—"}
                  </span>
                  <span className="text-slate-500">Driver ID / Code:</span>
                  <span className="font-mono font-semibold text-slate-800">{requisition.driver_code || "—"}</span>
                  <span className="text-slate-500">Driver Name:</span>
                  <span className="font-bold text-slate-950">{requisition.driver_name}</span>
                  <span className="text-slate-500">Driver Phone:</span>
                  <span className="font-mono text-slate-800">{requisition.driver_phone || "—"}</span>
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                  <Building2 className="h-3.5 w-3.5 text-slate-700" />
                  02. Filling Station &amp; Trip Control
                </div>
                <div className="grid grid-cols-2 gap-y-1 text-[11px] pt-1">
                  <span className="text-slate-500">Filling Station:</span>
                  <span className="font-black text-slate-950">{requisition.filling_station}</span>
                  <span className="text-slate-500">Fuel Product:</span>
                  <span className="font-bold text-slate-900">{requisition.fuel_type}</span>
                  <span className="text-slate-500">Trip Reference:</span>
                  <span className="font-semibold text-slate-900">
                    {requisition.requested_trip_ref || "Pending Trip Allocation"}
                  </span>
                  <span className="text-slate-500">Requested By:</span>
                  <span className="text-slate-800">{requisition.created_by_name || "Operations"}</span>
                  <span className="text-slate-500">Transaction ID:</span>
                  <span className="font-mono font-bold text-emerald-800">
                    {requisition.transaction_id || "Assigned on Station Issue"}
                  </span>
                </div>
              </div>
            </div>

            {/* Authorized Fuel Quantity & Amount Table */}
            <div className="rounded-lg border border-slate-200 overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-900 text-white uppercase text-[10px] tracking-wider font-bold">
                  <tr>
                    <th className="p-2.5">Authorized Fuel Specification</th>
                    <th className="p-2.5 text-right">Authorized Litres</th>
                    <th className="p-2.5 text-right">Pump Price ({requisition.currency})</th>
                    <th className="p-2.5 text-right">Total Authorized ({requisition.currency})</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 bg-white">
                  <tr>
                    <td className="p-3">
                      <div className="font-bold text-slate-950">
                        {requisition.fuel_type} — {requisition.filling_station}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        Truck: {requisition.truck_registration} · Driver: {requisition.driver_name}
                        {requisition.remarks ? ` · Note: ${requisition.remarks}` : ""}
                      </div>
                    </td>
                    <td className="p-3 text-right font-mono font-bold text-slate-950 text-sm">
                      {formatNumber(requisition.requested_litres)} L
                    </td>
                    <td className="p-3 text-right font-mono text-slate-800">
                      {requisition.currency} {formatNumber(requisition.pump_price)}
                    </td>
                    <td className="p-3 text-right font-mono font-black text-slate-950 text-sm">
                      {requisition.currency} {formatNumber(requisition.requested_amount)}
                    </td>
                  </tr>
                </tbody>
              </table>
              {requisition.currency !== "TZS" && (
                <div className="bg-slate-50 border-t border-slate-200 px-3 py-1.5 text-right text-[11px] text-slate-600 font-mono">
                  Equivalent Local Ledger Value: <strong>{formatMoney(totalTzs)}</strong>
                </div>
              )}
            </div>

            {/* Confirmed Dispensing Box (filled if already issued, or blank for station attendant completion) */}
            <div className="rounded-lg border border-slate-300 bg-slate-50/70 p-3 text-xs space-y-2">
              <div className="font-bold uppercase tracking-wider text-[10px] text-slate-700">
                03. Filling Station Dispensing Confirmation (To be completed on fueling)
              </div>
              <div className="grid grid-cols-4 gap-3 text-[11px]">
                <div className="bg-white border border-slate-200 rounded p-2">
                  <span className="text-[9.5px] uppercase text-slate-400 block">Actual Litres</span>
                  <span className="font-mono font-bold text-slate-900">
                    {requisition.actual_litres != null ? `${formatNumber(requisition.actual_litres)} L` : "____________ L"}
                  </span>
                </div>
                <div className="bg-white border border-slate-200 rounded p-2">
                  <span className="text-[9.5px] uppercase text-slate-400 block">Actual Total Cost</span>
                  <span className="font-mono font-bold text-slate-900">
                    {requisition.actual_amount != null
                      ? `${requisition.currency} ${formatNumber(requisition.actual_amount)}`
                      : "_______________"}
                  </span>
                </div>
                <div className="bg-white border border-slate-200 rounded p-2">
                  <span className="text-[9.5px] uppercase text-slate-400 block">Station Receipt #</span>
                  <span className="font-mono font-bold text-slate-900">
                    {requisition.receipt_number || "_______________"}
                  </span>
                </div>
                <div className="bg-white border border-slate-200 rounded p-2">
                  <span className="text-[9.5px] uppercase text-slate-400 block">Dispense Date</span>
                  <span className="font-mono font-bold text-slate-900">
                    {requisition.issued_at ? formatDate(requisition.issued_at) : "____ / ____ / ____"}
                  </span>
                </div>
              </div>
            </div>

            {/* Dual Distribution & Authorization Sign-Offs (Management, Driver Copy, Station Copy) */}
            <div className="grid grid-cols-3 gap-3 pt-1 text-xs">
              <div className="border border-emerald-200 bg-emerald-50/50 rounded-lg p-3 space-y-2">
                <div className="flex items-center justify-between text-[9px] font-black uppercase tracking-wider text-emerald-800">
                  <span>Management Approval</span>
                  <span>AUTHORIZED</span>
                </div>
                <div className="text-[11px] font-bold text-slate-900">
                  {requisition.reviewed_by_name || "Fleet Management"}
                </div>
                <div className="text-[10px] font-mono text-emerald-800">
                  Code: {requisition.approval_code || "APPROVED"}
                </div>
                <div className="text-[9.5px] text-slate-500 border-t border-emerald-200 pt-1">
                  Date: {formatDate(requisition.reviewed_at || requisition.created_at)}
                </div>
              </div>

              <div className="border border-slate-200 bg-slate-50/60 rounded-lg p-3 space-y-2">
                <div className="flex items-center justify-between text-[9px] font-black uppercase tracking-wider text-slate-600">
                  <span className="flex items-center gap-1"><User className="h-3 w-3" /> Driver Copy</span>
                  {requisition.driver_pdf_sent_at && <span className="text-emerald-700">ISSUED</span>}
                </div>
                <div className="text-[11px] font-semibold text-slate-900 truncate">
                  {requisition.driver_name}
                </div>
                <div className="h-6 border-b border-dashed border-slate-300" />
                <div className="text-[9.5px] text-slate-500">Driver Signature &amp; ID Verified</div>
              </div>

              <div className="border border-slate-200 bg-slate-50/60 rounded-lg p-3 space-y-2">
                <div className="flex items-center justify-between text-[9px] font-black uppercase tracking-wider text-slate-600">
                  <span className="flex items-center gap-1"><Building2 className="h-3 w-3" /> Station Copy</span>
                  {requisition.station_pdf_sent_at && <span className="text-emerald-700">ISSUED</span>}
                </div>
                <div className="text-[11px] font-semibold text-slate-900 truncate">
                  {requisition.filling_station}
                </div>
                <div className="h-6 border-b border-dashed border-slate-300" />
                <div className="text-[9.5px] text-slate-500">Station Stamp &amp; Attendant Sign</div>
              </div>
            </div>

            {/* Audit Control Footer */}
            <div className="border-t border-slate-200 pt-2.5 flex flex-wrap items-center justify-between gap-2 text-[9.5px] text-slate-500">
              <span>
                <strong>Controls:</strong> Approved PDF only · Unique transaction ID · Full audit trail. Truck and trip views reference the same fuel transaction, not two expenses.
              </span>
              <span className="font-mono font-bold text-slate-700">
                {requisition.requisition_number}
              </span>
            </div>
          </div>
        )}

        <DialogFooter className="gap-2 print:hidden">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          {isAuthorized && (
            <>
              <Button
                type="button"
                variant="outline"
                onClick={handleDownloadPdf}
                disabled={downloading || printing}
                className="gap-1.5"
              >
                <Download className="h-4 w-4" />
                {downloading ? "Generating PDF..." : "Download PDF"}
              </Button>
              <Button
                type="button"
                onClick={handlePrint}
                disabled={printing || downloading}
                className="gap-1.5 font-semibold"
              >
                <Printer className="h-4 w-4" />
                {printing ? "Preparing Print..." : "Print PDF"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
