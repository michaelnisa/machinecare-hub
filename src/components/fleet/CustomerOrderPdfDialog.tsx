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
  Truck,
  User,
  Building2,
  Calendar,
  MapPin,
  FileText,
  Phone,
  CreditCard,
  BookOpen,
  Package,
} from "lucide-react";
import html2canvas from "html2canvas";
import jsPDF from "jspdf";
import { escapeHtml } from "@/lib/escapeHtml";
import { toast } from "sonner";
import { RealisticBarcode } from "@/components/fleet/WaybillDocumentView";
import { formatDate } from "@/lib/format";
import { isLogistixwareAccount, resolveCompanyContactDetails } from "@/services/customerService";
import type { CustomerOrderRequest } from "@/services/customerOrderRequestService";

interface CustomerOrderPdfDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  order: CustomerOrderRequest | null;
  organisation?: any;
}

export function CustomerOrderPdfDialog({
  open,
  onOpenChange,
  order,
  organisation,
}: CustomerOrderPdfDialogProps) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const [downloading, setDownloading] = useState(false);

  if (!order) return null;

  const isLogistix = isLogistixwareAccount(organisation);
  const companyName =
    organisation?.name || (isLogistix ? "LOGISTIXWARE TANZANIA LIMITED" : "MachineCare Fleet Operations");
  const companyContact = resolveCompanyContactDetails(organisation);
  const companyAddress = companyContact.address;
  const companyPhone = companyContact.phone;
  const companyEmail = companyContact.email;

  const handleDownloadPdf = async () => {
    if (!sheetRef.current) return;
    setDownloading(true);
    try {
      const element = sheetRef.current;
      const prevWidth = element.style.width;
      const prevMinWidth = element.style.minWidth;
      const prevMaxWidth = element.style.maxWidth;

      element.style.width = "794px";
      element.style.minWidth = "794px";
      element.style.maxWidth = "794px";

      await new Promise((r) => setTimeout(r, 80));

      const canvas = await html2canvas(element, {
        scale: 2.3,
        backgroundColor: "#ffffff",
        useCORS: true,
        logging: false,
        scrollX: 0,
        scrollY: 0,
        width: 794,
        windowWidth: 794,
      });

      element.style.width = prevWidth;
      element.style.minWidth = prevMinWidth;
      element.style.maxWidth = prevMaxWidth;

      const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
      const pageWidth = pdf.internal.pageSize.getWidth();
      const pageHeight = pdf.internal.pageSize.getHeight();
      const margin = 8;
      const usableWidth = pageWidth - margin * 2;
      const usableHeight = pageHeight - margin * 2;
      const imgData = canvas.toDataURL("image/png");
      const imgHeight = (canvas.height * usableWidth) / canvas.width;

      if (imgHeight <= usableHeight) {
        pdf.addImage(imgData, "PNG", margin, margin, usableWidth, imgHeight);
      } else {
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
      }

      const safePlate = (order.truck_number || "TRUCK").replace(/[^A-Za-z0-9_-]+/g, "_");
      const filename = `Customer_Order_Request_${order.order_number}_${safePlate}.pdf`;
      pdf.save(filename);
      toast.success(`Downloaded ${filename}`);
    } catch (err) {
      console.error("Customer Order Request PDF generation failed:", err);
      toast.error("Could not generate PDF directly. Please try Print.");
    } finally {
      setDownloading(false);
    }
  };

  const handlePrint = () => {
    if (!sheetRef.current) {
      window.print();
      return;
    }
    const printWin = window.open("", "_blank", "width=900,height=1100");
    if (!printWin) {
      window.print();
      return;
    }
    const styles = Array.from(document.querySelectorAll('link[rel="stylesheet"], style'))
      .map((node) => node.outerHTML)
      .join("\n");

    printWin.document.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>Customer Order Request - ${escapeHtml(order.order_number || "")}</title>
          ${styles}
          <style>
            @page { size: A4 portrait; margin: 10mm; }
            body { background: #ffffff !important; margin: 0; padding: 12px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
          </style>
        </head>
        <body>
          ${sheetRef.current.outerHTML}
        </body>
      </html>
    `);
    printWin.document.close();
    printWin.focus();
    setTimeout(() => {
      printWin.print();
      printWin.close();
    }, 300);
  };

  const statusBadgeColor =
    order.status === "completed"
      ? "bg-emerald-100 text-emerald-800 border-emerald-300"
      : order.status === "dispatched"
      ? "bg-blue-100 text-blue-800 border-blue-300"
      : order.status === "cancelled"
      ? "bg-rose-100 text-rose-800 border-rose-300"
      : "bg-amber-100 text-amber-800 border-amber-300";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center justify-between gap-2 pr-6">
            <span className="flex items-center gap-2">
              <FileText className="h-5 w-5 text-primary" />
              Customer Order Request — {order.order_number}
            </span>
            <Badge variant="outline" className="uppercase text-[10px] font-mono">
              {order.status}
            </Badge>
          </DialogTitle>
        </DialogHeader>

        {/* Printable / Downloadable A4 Sheet */}
        <div className="bg-slate-100 dark:bg-slate-900/50 p-3 rounded-xl overflow-x-auto">
          <div
            ref={sheetRef}
            className="mx-auto bg-white text-slate-900 border border-slate-300 rounded-lg shadow-sm p-8 space-y-6 font-sans"
            style={{ width: "760px" }}
          >
            {/* Company Letterhead */}
            <div className="flex items-start justify-between border-b-2 border-slate-900 pb-4">
              <div className="flex items-center gap-3.5">
                {organisation?.logo_url ? (
                  <img
                    src={organisation.logo_url}
                    alt={companyName}
                    className="h-14 w-14 object-contain rounded border border-slate-200 p-1 bg-white"
                    crossOrigin="anonymous"
                  />
                ) : (
                  <div className="h-14 w-14 rounded-lg bg-slate-900 text-white flex items-center justify-center font-black text-xl tracking-tight">
                    {companyName.slice(0, 2).toUpperCase()}
                  </div>
                )}
                <div>
                  <h1 className="text-xl font-black tracking-tight uppercase text-slate-900">
                    {companyName}
                  </h1>
                  <p className="text-[11px] text-slate-600 mt-0.5">{companyAddress}</p>
                  <p className="text-[11px] text-slate-600">
                    Tel: {companyPhone}
                    {companyEmail ? ` · Email: ${companyEmail}` : ""}
                  </p>
                </div>
              </div>

              <div className="text-right space-y-1">
                <div className="inline-block bg-slate-900 text-white px-3 py-1 rounded text-xs font-black tracking-wider uppercase">
                  Customer Order Request
                </div>
                <div className="text-xs font-mono font-bold text-slate-900">
                  REF: {order.order_number}
                </div>
                <div className="text-[11px] text-slate-600 flex items-center justify-end gap-1">
                  <Calendar className="h-3 w-3" />
                  Date: <span className="font-semibold text-slate-900">{formatDate(order.order_date)}</span>
                </div>
                <div>
                  <span
                    className={`inline-block px-2 py-0.5 rounded border text-[10px] font-bold uppercase ${statusBadgeColor}`}
                  >
                    {order.status}
                  </span>
                </div>
              </div>
            </div>

            {/* Client & Order Summary */}
            <div className="rounded-lg border border-slate-300 overflow-hidden">
              <div className="bg-slate-900 text-white px-4 py-2 text-[11px] font-bold uppercase tracking-wider flex items-center gap-2">
                <Building2 className="h-3.5 w-3.5" />
                Client &amp; Dispatch Details
              </div>
              <div className="grid grid-cols-2 gap-4 p-4 text-xs bg-slate-50/60">
                <div className="col-span-2 sm:col-span-1">
                  <div className="text-[10px] uppercase font-bold text-slate-500">Client Name</div>
                  <div className="text-base font-black text-slate-900 mt-0.5">{order.client_name}</div>
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <div className="text-[10px] uppercase font-bold text-slate-500">Order Reference &amp; Date</div>
                  <div className="text-sm font-mono font-bold text-slate-900 mt-0.5">
                    {order.order_number} · {formatDate(order.order_date)}
                  </div>
                </div>
                {(order.origin || order.destination) && (
                  <div>
                    <div className="text-[10px] uppercase font-bold text-slate-500 flex items-center gap-1">
                      <MapPin className="h-3 w-3" /> Route (Origin → Destination)
                    </div>
                    <div className="text-xs font-semibold text-slate-900 mt-0.5">
                      {order.origin || "Depot"} → {order.destination || "Client Site"}
                    </div>
                  </div>
                )}
                {order.cargo_description && (
                  <div>
                    <div className="text-[10px] uppercase font-bold text-slate-500 flex items-center gap-1">
                      <Package className="h-3 w-3" /> Cargo / Consignment
                    </div>
                    <div className="text-xs font-semibold text-slate-900 mt-0.5">
                      {order.cargo_description}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Truck & Trailer Assignment */}
            <div className="rounded-lg border border-slate-300 overflow-hidden">
              <div className="bg-slate-800 text-white px-4 py-2 text-[11px] font-bold uppercase tracking-wider flex items-center gap-2">
                <Truck className="h-3.5 w-3.5" />
                Fleet Vehicle Assignment
              </div>
              <div className="grid grid-cols-2 divide-x divide-slate-200 text-xs">
                <div className="p-4">
                  <div className="text-[10px] uppercase font-bold text-slate-500">Truck Number (Horse / Unit)</div>
                  <div className="text-lg font-mono font-black text-slate-900 tracking-wider mt-1">
                    {order.truck_number}
                  </div>
                </div>
                <div className="p-4">
                  <div className="text-[10px] uppercase font-bold text-slate-500">Trailer Number</div>
                  <div className="text-lg font-mono font-black text-slate-900 tracking-wider mt-1">
                    {order.trailer_number || "N/A (Rigid / No Trailer)"}
                  </div>
                </div>
              </div>
            </div>

            {/* Driver Details (Auto-Filled from Driver Management) */}
            <div className="rounded-lg border border-slate-300 overflow-hidden">
              <div className="bg-slate-800 text-white px-4 py-2 text-[11px] font-bold uppercase tracking-wider flex items-center gap-2">
                <User className="h-3.5 w-3.5" />
                Assigned Driver Details (Verified KYC)
              </div>
              <table className="w-full text-xs border-collapse">
                <tbody>
                  <tr className="border-b border-slate-200">
                    <td className="py-3 px-4 w-1/3 bg-slate-50 font-bold text-slate-600 uppercase text-[10.5px]">
                      <span className="inline-flex items-center gap-1.5">
                        <User className="h-3.5 w-3.5 text-slate-500" /> Driver Full Name
                      </span>
                    </td>
                    <td className="py-3 px-4 font-bold text-sm text-slate-900">
                      {order.driver_full_name}
                    </td>
                  </tr>
                  <tr className="border-b border-slate-200">
                    <td className="py-3 px-4 bg-slate-50 font-bold text-slate-600 uppercase text-[10.5px]">
                      <span className="inline-flex items-center gap-1.5">
                        <CreditCard className="h-3.5 w-3.5 text-slate-500" /> Driver License Number
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono font-bold text-slate-900">
                      {order.driver_license_number || "—"}
                    </td>
                  </tr>
                  <tr className="border-b border-slate-200">
                    <td className="py-3 px-4 bg-slate-50 font-bold text-slate-600 uppercase text-[10.5px]">
                      <span className="inline-flex items-center gap-1.5">
                        <BookOpen className="h-3.5 w-3.5 text-slate-500" /> Driver Passport Number
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono font-bold text-slate-900">
                      {order.driver_passport || "—"}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-3 px-4 bg-slate-50 font-bold text-slate-600 uppercase text-[10.5px]">
                      <span className="inline-flex items-center gap-1.5">
                        <Phone className="h-3.5 w-3.5 text-slate-500" /> Driver Phone Number
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono font-bold text-slate-900">
                      {order.driver_phone || "—"}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* Remarks / Special Instructions */}
            {order.notes && (
              <div className="rounded-lg border border-slate-300 p-4 bg-slate-50/70">
                <div className="text-[10px] uppercase font-bold text-slate-500 mb-1">
                  Loading Instructions / Remarks
                </div>
                <p className="text-xs text-slate-800 whitespace-pre-wrap leading-relaxed">{order.notes}</p>
              </div>
            )}

            {/* Verification Barcode & Signature Strip */}
            <div className="pt-4 space-y-6">
              <div className="grid grid-cols-4 gap-5 pt-6 text-center text-[11px]">
                <div className="border-t border-slate-800 pt-2">
                  <div className="font-bold text-slate-900">Prepared By</div>
                  <div className="text-[10px] text-slate-500">Fleet Operations</div>
                </div>
                <div className="border-t border-slate-800 pt-2">
                  <div className="font-bold text-slate-900">Authorized By</div>
                  <div className="text-[10px] text-slate-500">Operations Manager</div>
                </div>
                <div className="border-t border-slate-800 pt-2">
                  <div className="font-bold text-slate-900">Driver Signature</div>
                  <div className="text-[10px] text-slate-500 truncate">{order.driver_full_name}</div>
                </div>
                <div className="border-t border-slate-800 pt-2">
                  <div className="font-bold text-slate-900">Client / Gate Stamp</div>
                  <div className="text-[10px] text-slate-500 truncate">{order.client_name}</div>
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-slate-200 pt-3 text-[10px] text-slate-500">
                <div>
                  Generated electronically by <strong>{companyName}</strong> · MachineCare Hub
                </div>
                <div className="opacity-85">
                  <RealisticBarcode code={order.order_number || "COR"} />
                </div>
              </div>
            </div>
          </div>
        </div>

        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button variant="outline" onClick={handlePrint} className="gap-1.5">
            <Printer className="h-4 w-4" />
            Print Order
          </Button>
          <Button onClick={() => void handleDownloadPdf()} disabled={downloading} className="gap-1.5">
            <Download className="h-4 w-4" />
            {downloading ? "Generating PDF..." : "Download PDF"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
