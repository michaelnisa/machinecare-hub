import { useEffect, useState, useMemo } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { PageLoader, EmptyState } from "@/components/PageLoader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatMoney, formatDate } from "@/lib/format";
import { FinanceNavHeader } from "./FinanceNavHeader";
import { toast } from "sonner";
import {
  Receipt,
  Search,
  Plus,
  Filter,
  DollarSign,
  Fuel,
  Wrench,
  Truck,
  Container,
  FileSpreadsheet,
  FileDown,
  Printer,
  Loader2,
} from "lucide-react";
import { createAccountantReceipt } from "@/services/accountantService";
import { getOrganisationFuelLedger } from "@/services/financeService";
import { convertToTzs } from "@/services/crossBorderCorridors";
import { getFuelPaymentModeMeta, parseFuelOrderMetaFromNotes } from "@/services/fuelRequisitionService";
import { SearchableVehicleSelect } from "@/components/fleet/SearchableVehicleSelect";
import {
  SAFE_MACHINE_COLUMNS,
  parseMachine,
  type FleetVehicle,
} from "@/lib/fleet-metadata";
import {
  ALL_EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_GROUP_LABELS,
  composeExpenseNotes,
  parseExpenseNotes,
  formatExpenseCategoryLabel,
  getReceiptTypeForExpenseCategory,
  getKpiBucketForExpenseCategory,
  type ExpenseCategoryGroup,
} from "@/lib/expenseCategories";
import { resolveCompanyLogoUrl } from "@/components/CompanyBrandLogo";
import {
  exportStructuredLongListPdfWithLogo,
  printStructuredLongListHtml,
  type StructuredLongListPdfOptions,
} from "@/lib/longListPdf";

export default function FinanceExpenses() {
  const { organisation, user, profile } = useAuth();
  const [loading, setLoading] = useState(true);
  const [expenses, setExpenses] = useState<any[]>([]);
  const [fleetVehicles, setFleetVehicles] = useState<FleetVehicle[]>([]);
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [machineFilter, setMachineFilter] = useState("all");
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);

  // New Expense form state
  const [formData, setFormData] = useState({
    title: "",
    category: "spare_part",
    payee_name: "",
    amount: "",
    currency: "TZS",
    machine_id: "none",
    trailer_id: "none",
    payment_method: "cash",
    payment_date: new Date().toISOString().slice(0, 10),
    details: "",
    notes: "",
  });

  // Separate Trucks/Vehicles and Trailers (including any linked trailer plates not stored as separate rows)
  const truckVehicles = useMemo(
    () => fleetVehicles.filter((v) => !v.is_trailer && v.category !== "Trailer"),
    [fleetVehicles]
  );

  const trailerVehicles = useMemo(() => {
    const standalone = fleetVehicles.filter((v) => v.is_trailer || v.category === "Trailer");
    const seenPlates = new Set(
      standalone
        .map((t) => String(t.plate_number || t.name || "").trim().toLowerCase())
        .filter(Boolean)
    );
    const extras: FleetVehicle[] = [];
    for (const v of truckVehicles) {
      const lp = String(v.linked_trailer_plate || v.trailer_plate || "").trim();
      if (!lp) continue;
      if (seenPlates.has(lp.toLowerCase())) continue;
      seenPlates.add(lp.toLowerCase());
      extras.push({
        ...v,
        id: `linked-trailer::${lp}`,
        name: v.linked_trailer_name || `Trailer ${lp}`,
        plate_number: lp,
        vehicle_code: `TRL-${lp}`,
        category: "Trailer",
        is_trailer: true,
        has_trailer: true,
        trailer_plate: lp,
      });
    }
    return [...standalone, ...extras];
  }, [fleetVehicles, truckVehicles]);

  const categoryGroups = useMemo(() => {
    const order: ExpenseCategoryGroup[] = [
      "direct_cost_of_sales",
      "operating_activities",
      "fleet_corridor",
    ];
    return order.map((grp) => ({
      group: grp,
      label: EXPENSE_CATEGORY_GROUP_LABELS[grp],
      items: ALL_EXPENSE_CATEGORIES.filter((c) => c.group === grp),
    }));
  }, []);

  const loadData = async () => {
    if (!organisation?.id) return;
    setLoading(true);
    try {
      // 1. Load accountant receipts (maintenance, parts, services)
      const { data: receipts } = await (supabase as any)
        .from("accountant_receipts")
        .select(`
          id,
          receipt_number,
          receipt_type,
          title,
          category,
          payee_name,
          amount,
          currency,
          payment_method,
          payment_date,
          status,
          notes,
          machine_id,
          machines:machines(id, name, plate_number)
        `)
        .eq("organisation_id", organisation.id)
        .order("payment_date", { ascending: false });

      // 2. Load trip expenses
      const { data: tripExps } = await (supabase as any)
        .from("trip_expenses")
        .select(`
          id,
          trip_id,
          expense_type,
          amount,
          currency,
          occurred_at,
          notes,
          machine_id,
          trips:trips(id, origin, destination),
          machines:machines(id, name, plate_number)
        `)
        .eq("organisation_id", organisation.id)
        .order("occurred_at", { ascending: false });

      // 3. Load canonical fuel logs + full fleet vehicles & trailers (read-only)
      const [fuelLedger, machinesRes] = await Promise.all([
        getOrganisationFuelLedger(organisation.id),
        supabase
          .from("machines")
          .select(SAFE_MACHINE_COLUMNS)
          .eq("organisation_id", organisation.id)
          .order("name"),
      ]);
      const fuelLogs = fuelLedger.logs || [];

      const rawMachines = machinesRes.data || fuelLedger.machines || [];
      setFleetVehicles(rawMachines.map((m: any, idx: number) => parseMachine(m, idx)));

      // Unify into a single expense timeline
      const unified: any[] = [];

      (receipts || []).forEach((r: any) => {
        if (r.status === "cancelled") return;
        const parsedNote = parseExpenseNotes(r.notes);
        unified.push({
          id: `rec-${r.id}`,
          rawId: r.id,
          voucherNumber: r.receipt_number || "REC-VOUCHER",
          title: r.title,
          category: r.category || r.receipt_type,
          payee: r.payee_name || "Vendor",
          amount: Number(r.amount || 0),
          currency: r.currency || "TZS",
          paymentMethod: r.payment_method || "cash",
          date: r.payment_date || new Date().toISOString(),
          machineId: r.machine_id,
          machineName: r.machines?.plate_number || r.machines?.name || "General Fleet",
          trailerLabel: parsedNote.trailerLabel,
          details: parsedNote.details,
          source: "accountant_receipts",
          status: r.status || "paid",
        });
      });

      (tripExps || []).forEach((t: any) => {
        const tripObj = Array.isArray(t.trips) ? t.trips[0] : t.trips;
        const origin = tripObj?.origin || "Origin";
        const dest = tripObj?.destination || "Destination";
        const machObj = Array.isArray(t.machines) ? t.machines[0] : t.machines;
        unified.push({
          id: `trip-${t.id}`,
          rawId: t.id,
          voucherNumber: `TRIP-EXP-${t.id.slice(0, 6).toUpperCase()}`,
          title: `Trip Expense: ${t.expense_type?.toUpperCase() || "General"}`,
          category: "trip_expense",
          payee: tripObj ? `${origin} → ${dest}` : "Driver / En-Route",
          amount: Number(t.amount || 0),
          currency: t.currency || "TZS",
          paymentMethod: "cash",
          date: t.occurred_at || new Date().toISOString(),
          machineId: t.machine_id,
          machineName: machObj?.plate_number || machObj?.name || "Trip Asset",
          trailerLabel: null,
          details: t.notes || "",
          source: "trip_expenses",
          status: "paid",
        });
      });

      (fuelLogs || []).forEach((f: any) => {
        const orderMeta = parseFuelOrderMetaFromNotes(f.notes);
        const voucherRef =
          f.transaction_id ||
          orderMeta.transactionId ||
          orderMeta.requisitionNumber ||
          `FUEL-${String(f.id || "").slice(0, 6).toUpperCase()}`;
        const receiptTag = f.receipt_number || orderMeta.receiptNumber;
        const payMeta = getFuelPaymentModeMeta(f.payment_mode);
        unified.push({
          id: `fuel-${f.id}`,
          rawId: f.id,
          voucherNumber: receiptTag ? `${voucherRef} · #${receiptTag}` : voucherRef,
          title: `Fuel Purchase: ${Number(f.fuel_litres || 0).toLocaleString()}L ${f.fuel_type || "Diesel"}${orderMeta.requisitionNumber ? ` (${orderMeta.requisitionNumber})` : ""}`,
          category: "fuel",
          payee: f.station || "Fuel Station",
          amount: Number(f.fuel_cost || 0),
          currency: (f.currency || "TZS").toUpperCase(),
          paymentMethod: payMeta.shortLabel,
          date: f.recorded_at || new Date().toISOString(),
          machineId: f.machine_id,
          machineName: f.machines?.plate_number || f.machines?.name || "Fleet Vehicle",
          trailerLabel: null,
          details: orderMeta.cleanNotes || "",
          source: "fuel_logs",
          status: f.supplier_bill_id ? "ap_billed" : "paid",
        });
      });

      // Sort newest first
      unified.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
      setExpenses(unified);
    } catch (err) {
      console.error("Failed to load expenses:", err);
      toast.error("Failed to load expenses list");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    const handleSync = () => void loadData();
    window.addEventListener("mc_fuel_updated", handleSync);
    let channel: any = null;
    if (organisation?.id) {
      try {
        channel = supabase
          .channel(`finance-expenses-live-${organisation.id}`)
          .on("postgres_changes", { event: "*", schema: "public", table: "fuel_logs" }, handleSync)
          .on("postgres_changes", { event: "*", schema: "public", table: "accountant_receipts", filter: `organisation_id=eq.${organisation.id}` }, handleSync)
          .subscribe();
      } catch {
        // non-fatal
      }
    }
    return () => {
      window.removeEventListener("mc_fuel_updated", handleSync);
      if (channel) supabase.removeChannel(channel);
    };
  }, [organisation?.id]);

  // KPI Calculations (canonical multi-currency TZS conversion)
  const metrics = useMemo(() => {
    let total = 0;
    let fuelTotal = 0;
    let maintenanceTotal = 0;
    let tripTotal = 0;
    let otherTotal = 0;

    expenses.forEach((e) => {
      const amtTzs = convertToTzs(Number(e.amount || 0), e.currency);
      const bucket = getKpiBucketForExpenseCategory(e.category);
      total += amtTzs;
      if (bucket === "fuel") fuelTotal += amtTzs;
      else if (bucket === "maintenance") maintenanceTotal += amtTzs;
      else if (bucket === "trip") tripTotal += amtTzs;
      else otherTotal += amtTzs;
    });

    return { total, fuelTotal, maintenanceTotal, tripTotal, otherTotal };
  }, [expenses]);

  // Filtered List
  const filteredExpenses = useMemo(() => {
    return expenses.filter((e) => {
      if (categoryFilter !== "all") {
        const catLower = String(e.category || "").toLowerCase();
        const catLabelLower = formatExpenseCategoryLabel(e.category).toLowerCase();
        if (categoryFilter === "bucket_fuel") {
          if (getKpiBucketForExpenseCategory(e.category) !== "fuel") return false;
        } else if (categoryFilter === "bucket_maintenance") {
          if (getKpiBucketForExpenseCategory(e.category) !== "maintenance") return false;
        } else if (categoryFilter === "bucket_trip") {
          if (getKpiBucketForExpenseCategory(e.category) !== "trip") return false;
        } else {
          const filterLower = categoryFilter.toLowerCase();
          const filterLabelLower = formatExpenseCategoryLabel(categoryFilter).toLowerCase();
          if (catLower !== filterLower && catLabelLower !== filterLabelLower) return false;
        }
      }

      if (machineFilter !== "all") {
        const matchedTrailer = trailerVehicles.find((t) => t.id === machineFilter);
        const trailerPlate = matchedTrailer?.plate_number?.toLowerCase();
        const matchDirect = e.machineId === machineFilter;
        const matchTaggedTrailer =
          Boolean(trailerPlate) &&
          String(e.trailerLabel || "").toLowerCase().includes(trailerPlate!);
        if (!matchDirect && !matchTaggedTrailer) return false;
      }

      if (String(search || "").trim()) {
        const q = String(search || "").toLowerCase();
        const matchTitle = String(e?.title || "").toLowerCase().includes(q);
        const matchVoucher = String(e?.voucherNumber || "").toLowerCase().includes(q);
        const matchPayee = String(e?.payee || "").toLowerCase().includes(q);
        const matchMachine = String(e?.machineName || "").toLowerCase().includes(q);
        const matchTrailer = String(e?.trailerLabel || "").toLowerCase().includes(q);
        const matchDetails = String(e?.details || "").toLowerCase().includes(q);
        const matchCategory = formatExpenseCategoryLabel(e?.category).toLowerCase().includes(q);
        if (
          !matchTitle &&
          !matchVoucher &&
          !matchPayee &&
          !matchMachine &&
          !matchTrailer &&
          !matchDetails &&
          !matchCategory
        ) {
          return false;
        }
      }

      return true;
    });
  }, [expenses, categoryFilter, machineFilter, search, trailerVehicles]);

  const handleCreateExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organisation?.id) return;
    if (!formData.title.trim() || !formData.amount || !formData.payee_name.trim()) {
      toast.error("Please fill in expense title, payee, and amount.");
      return;
    }

    setSubmitting(true);
    try {
      const rType = getReceiptTypeForExpenseCategory(formData.category);
      const selectedTrailer =
        formData.trailer_id && formData.trailer_id !== "none"
          ? trailerVehicles.find((t) => t.id === formData.trailer_id)
          : undefined;
      const trailerLabel = selectedTrailer
        ? selectedTrailer.plate_number
          ? `${selectedTrailer.plate_number}${selectedTrailer.name && selectedTrailer.name !== selectedTrailer.plate_number ? ` (${selectedTrailer.name})` : ""}`
          : selectedTrailer.name
        : null;

      // If only a standalone trailer machine was selected (no truck), link machine_id to that trailer;
      // otherwise link machine_id to the chosen vehicle and preserve trailer safely in notes.
      const resolvedMachineId =
        formData.machine_id && formData.machine_id !== "none"
          ? formData.machine_id
          : selectedTrailer && !selectedTrailer.id.startsWith("linked-trailer::")
          ? selectedTrailer.id
          : null;

      const composedNotes = composeExpenseNotes({
        trailerLabel,
        details: formData.details,
        extraNotes: formData.notes,
      });

      const lineDescription = formData.details.trim()
        ? `${formData.title.trim()} — ${formData.details.trim()}`
        : formData.title.trim();

      const res = await createAccountantReceipt({
        organisation_id: organisation.id,
        receipt_type: rType,
        title: formData.title.trim(),
        category: formData.category,
        payee_name: formData.payee_name.trim(),
        machine_id: resolvedMachineId,
        amount: Number(formData.amount),
        currency: formData.currency || "TZS",
        payment_method: formData.payment_method as any,
        payment_date: formData.payment_date,
        paid_by_name: profile?.full_name || user?.email || "Finance Officer",
        notes: composedNotes,
        items: [
          {
            description: lineDescription,
            quantity: 1,
            unit_price: Number(formData.amount),
            total: Number(formData.amount),
          },
        ],
      });

      if (!res.success) {
        throw new Error(res.error || "Failed to record expense");
      }

      toast.success("Expense recorded successfully!");
      setAddModalOpen(false);
      setFormData({
        title: "",
        category: "spare_part",
        payee_name: "",
        amount: "",
        currency: "TZS",
        machine_id: "none",
        trailer_id: "none",
        payment_method: "cash",
        payment_date: new Date().toISOString().slice(0, 10),
        details: "",
        notes: "",
      });
      loadData();
    } catch (err: any) {
      toast.error(err.message || "Failed to create expense");
    } finally {
      setSubmitting(false);
    }
  };

  const buildExpensesPdfSpec = (): StructuredLongListPdfOptions => {
    const todaySlug = new Date().toISOString().slice(0, 10);
    const totalFilteredTzs = filteredExpenses.reduce(
      (s, e) => s + convertToTzs(Number(e.amount || 0), e.currency),
      0
    );
    return {
      fileName: `Fleet_Expenses_Ledger_${todaySlug}.pdf`,
      orientation: "landscape",
      organisationName: organisation?.name || "LOGISTIXWARE LOGISTICS",
      logoUrl: resolveCompanyLogoUrl(organisation),
      title: "FLEET & OPERATIONAL EXPENSES LEDGER",
      subtitle: `Consolidated disbursement register covering ${filteredExpenses.length} expense record(s).`,
      metaLines: [
        { label: "Export Date", value: todaySlug },
        { label: "Records", value: String(filteredExpenses.length) },
        { label: "Category", value: categoryFilter === "all" ? "All Categories" : formatExpenseCategoryLabel(categoryFilter) },
      ],
      kpis: [
        { label: "Total Expenses", value: formatMoney(totalFilteredTzs), sublabel: `${filteredExpenses.length} entries`, tone: "rose" },
        { label: "Fuel Spend", value: formatMoney(metrics.fuelTotal), sublabel: "All fuel logs & purchases", tone: "amber" },
        { label: "Repairs & Parts", value: formatMoney(metrics.maintenanceTotal), sublabel: "Spare parts, oil & maintenance", tone: "blue" },
        { label: "Trip & Transit", value: formatMoney(metrics.tripTotal), sublabel: "Transit, parking & posho", tone: "emerald" },
      ],
      columns: [
        { key: "idx", label: "#", weight: 0.45, align: "center" },
        { key: "date", label: "Date", weight: 0.9 },
        { key: "voucher", label: "Voucher #", weight: 1.15 },
        { key: "description", label: "Expense & Details", weight: 2.6, bold: true },
        { key: "category", label: "Category", weight: 1.35 },
        { key: "asset", label: "Vehicle / Trailer", weight: 1.35 },
        { key: "payee", label: "Payee / Station", weight: 1.25 },
        { key: "method", label: "Method", weight: 0.85 },
        { key: "amount", label: "Amount", weight: 1.15, align: "right", bold: true },
      ],
      rows: filteredExpenses.map((e, idx) => ({
        cells: {
          idx: idx + 1,
          date: formatDate(e.date),
          voucher: e.voucherNumber,
          description: e.details ? `${e.title} — ${e.details}` : e.title,
          category: formatExpenseCategoryLabel(e.category),
          asset: e.trailerLabel ? `${e.machineName} | Trl: ${e.trailerLabel}` : e.machineName,
          payee: e.payee,
          method: String(e.paymentMethod || "cash").replace(/_/g, " ").toUpperCase(),
          amount: formatMoney(e.amount, e.currency),
        },
      })),
      totalsRow: {
        description: `GRAND TOTAL (${filteredExpenses.length} expenses)`,
        amount: formatMoney(totalFilteredTzs),
      },
      signatures: [
        "Prepared By (Accountant)",
        "Reviewed By (Finance Manager)",
        "Approved By (Management / MD)",
      ],
      footerNote: `${organisation?.name || "LOGISTIXWARE"} · Fleet & Operational Expenses Ledger`,
    };
  };

  const handlePrintLedger = () => {
    if (!filteredExpenses.length) {
      toast.info("No expense records to print.");
      return;
    }
    printStructuredLongListHtml(buildExpensesPdfSpec());
  };

  const handleDownloadPdf = async () => {
    if (!filteredExpenses.length) {
      toast.info("No expense records to download as PDF.");
      return;
    }
    setExportingPdf(true);
    try {
      const { fileName, pageCount } = await exportStructuredLongListPdfWithLogo(buildExpensesPdfSpec());
      toast.success(`Downloaded ${fileName} (${pageCount} page${pageCount === 1 ? "" : "s"})`);
    } catch {
      toast.error("Could not generate PDF. Please use Print.");
    } finally {
      setExportingPdf(false);
    }
  };

  const handleExportCSV = () => {
    if (!filteredExpenses.length) {
      toast.info("No expense records to export.");
      return;
    }

    const headers = [
      "Date",
      "Voucher #",
      "Title",
      "Details",
      "Category",
      "Vehicle",
      "Trailer",
      "Payee",
      "Method",
      "Currency",
      "Amount",
    ];
    const rows = filteredExpenses.map((e) => [
      e.date?.slice(0, 10),
      `"${String(e.voucherNumber || "").replace(/"/g, '""')}"`,
      `"${String(e.title || "").replace(/"/g, '""')}"`,
      `"${String(e.details || "").replace(/"/g, '""')}"`,
      `"${formatExpenseCategoryLabel(e.category).replace(/"/g, '""')}"`,
      `"${String(e.machineName || "").replace(/"/g, '""')}"`,
      `"${String(e.trailerLabel || "").replace(/"/g, '""')}"`,
      `"${String(e.payee || "").replace(/"/g, '""')}"`,
      e.paymentMethod,
      e.currency || "TZS",
      e.amount,
    ]);

    const csvContent = "data:text/csv;charset=utf-8," + [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `fleet_expenses_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success("Expenses exported to CSV");
  };

  if (loading) return <PageLoader />;

  return (
    <div className="space-y-6 p-6">
      <FinanceNavHeader
        title="Fleet & Operational Expenses"
        subtitle="Consolidated ledger of vehicle maintenance, fuel purchases, driver per diems, and operational disbursements."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={handlePrintLedger} className="gap-1.5">
              <Printer className="h-4 w-4" />
              Print Ledger
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handleDownloadPdf}
              disabled={exportingPdf}
              className="gap-1.5"
            >
              {exportingPdf ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileDown className="h-4 w-4" />}
              {exportingPdf ? "Exporting..." : "Download PDF"}
            </Button>
            <Button variant="outline" size="sm" onClick={handleExportCSV} className="gap-1.5">
              <FileSpreadsheet className="h-4 w-4" />
              Export CSV
            </Button>
            <Button size="sm" onClick={() => setAddModalOpen(true)} className="gap-1.5">
              <Plus className="h-4 w-4" />
              Record Expense
            </Button>
          </>
        }
      />

      {/* KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-medium uppercase tracking-wider">Total Expenses</span>
            <DollarSign className="h-4 w-4 text-rose-500" />
          </div>
          <p className="mt-2 text-2xl font-bold tracking-tight text-rose-600">
            {formatMoney(metrics.total)}
          </p>
          <p className="text-xs text-muted-foreground mt-1">
            {expenses.length} recorded entries
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-medium uppercase tracking-wider">Fuel Spend</span>
            <Fuel className="h-4 w-4 text-amber-500" />
          </div>
          <p className="mt-2 text-2xl font-bold tracking-tight text-amber-600">
            {formatMoney(metrics.fuelTotal)}
          </p>
          <p className="text-xs text-muted-foreground mt-1">
            {metrics.total > 0 ? Math.round((metrics.fuelTotal / metrics.total) * 100) : 0}% of operating cost
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-medium uppercase tracking-wider">Repairs & Parts</span>
            <Wrench className="h-4 w-4 text-sky-500" />
          </div>
          <p className="mt-2 text-2xl font-bold tracking-tight text-sky-600">
            {formatMoney(metrics.maintenanceTotal)}
          </p>
          <p className="text-xs text-muted-foreground mt-1">
            Garage, spare parts & servicing
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-medium uppercase tracking-wider">Trip & Driver Exps</span>
            <Truck className="h-4 w-4 text-emerald-500" />
          </div>
          <p className="mt-2 text-2xl font-bold tracking-tight text-emerald-600">
            {formatMoney(metrics.tripTotal)}
          </p>
          <p className="text-xs text-muted-foreground mt-1">
            Tolls, per diem & transit costs
          </p>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4 shadow-sm">
        <div className="flex flex-1 flex-wrap items-center gap-3 min-w-[280px]">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search voucher, title, payee, vehicle..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9"
            />
          </div>

          <Select value={categoryFilter} onValueChange={setCategoryFilter}>
            <SelectTrigger className="w-[220px]">
              <Filter className="h-4 w-4 mr-2 text-muted-foreground shrink-0" />
              <SelectValue placeholder="Category" />
            </SelectTrigger>
            <SelectContent className="max-h-80">
              <SelectItem value="all">All Categories</SelectItem>
              <SelectGroup>
                <SelectLabel className="text-[10px] uppercase tracking-wider text-muted-foreground">
                  Quick Groups
                </SelectLabel>
                <SelectItem value="bucket_fuel">All Fuel Spend</SelectItem>
                <SelectItem value="bucket_maintenance">All Repairs, Parts &amp; Lubricants</SelectItem>
                <SelectItem value="bucket_trip">All Trip, Transit &amp; Parking</SelectItem>
              </SelectGroup>
              {categoryGroups.map((grp) => (
                <SelectGroup key={grp.group}>
                  <SelectLabel className="text-[10px] uppercase tracking-wider text-muted-foreground">
                    {grp.label}
                  </SelectLabel>
                  {grp.items.map((cat) => (
                    <SelectItem key={cat.key} value={cat.key}>
                      {cat.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              ))}
            </SelectContent>
          </Select>

          <div className="w-[240px]">
            <SearchableVehicleSelect
              vehicles={fleetVehicles}
              value={machineFilter === "all" ? "" : machineFilter}
              onChange={(val) => setMachineFilter(val || "all")}
              allowGeneralOption
              generalOptionValue="all"
              generalOptionLabel="All Vehicles & Trailers"
              placeholder="Filter vehicle or trailer..."
            />
          </div>
        </div>

        <div className="text-xs font-medium text-muted-foreground">
          Showing {filteredExpenses.length} of {expenses.length} expenses
        </div>
      </div>

      {/* Expenses Table */}
      {filteredExpenses.length === 0 ? (
        <EmptyState
          icon={<Receipt className="h-6 w-6 text-muted-foreground" />}
          title="No expenses found"
          description={
            search || categoryFilter !== "all" || machineFilter !== "all"
              ? "Try adjusting your search terms or filters."
              : "Record your first fleet expense voucher to begin tracking operational costs."
          }
          action={
            <Button size="sm" onClick={() => setAddModalOpen(true)}>
              <Plus className="h-4 w-4 mr-1.5" />
              Record First Expense
            </Button>
          }
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="py-3 px-4 font-semibold">Date</th>
                  <th className="py-3 px-4 font-semibold">Voucher / ID</th>
                  <th className="py-3 px-4 font-semibold">Description &amp; Details</th>
                  <th className="py-3 px-4 font-semibold">Vehicle / Trailer</th>
                  <th className="py-3 px-4 font-semibold">Payee / Station</th>
                  <th className="py-3 px-4 font-semibold">Method</th>
                  <th className="py-3 px-4 font-semibold text-right">Amount</th>
                  <th className="py-3 px-4 font-semibold text-center">Status / Voucher</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredExpenses.map((exp) => (
                  <tr key={exp.id} className="hover:bg-muted/30 transition-colors">
                    <td className="py-3.5 px-4 text-xs font-medium text-muted-foreground whitespace-nowrap">
                      {formatDate(exp.date)}
                    </td>
                    <td className="py-3.5 px-4 font-mono text-xs font-semibold text-primary whitespace-nowrap">
                      {exp.source === "accountant_receipts" ? (
                        <Link to={`/accounting/receipts/${exp.rawId}/print`} className="hover:underline">
                          {exp.voucherNumber}
                        </Link>
                      ) : (
                        exp.voucherNumber
                      )}
                    </td>
                    <td className="py-3.5 px-4 max-w-[320px]">
                      <div className="font-medium text-foreground">{exp.title}</div>
                      <div className="text-[11px] font-medium text-primary/80">
                        {formatExpenseCategoryLabel(exp.category)}
                      </div>
                      {exp.details && (
                        <div className="text-xs text-muted-foreground mt-0.5 line-clamp-2 whitespace-pre-line" title={exp.details}>
                          {exp.details}
                        </div>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-xs font-medium whitespace-nowrap">
                      <div className="flex flex-col gap-1 items-start">
                        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-muted text-foreground border border-border">
                          <Truck className="h-3 w-3 text-muted-foreground" />
                          {exp.machineName}
                        </span>
                        {exp.trailerLabel && (
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-primary/10 text-primary border border-primary/20 text-[11px]">
                            <Container className="h-3 w-3" />
                            Trailer: {exp.trailerLabel}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-xs text-muted-foreground whitespace-nowrap">
                      {exp.payee}
                    </td>
                    <td className="py-3.5 px-4 text-xs uppercase text-muted-foreground whitespace-nowrap">
                      {String(exp?.paymentMethod || "cash").replace(/_/g, " ")}
                    </td>
                    <td className="py-3.5 px-4 text-right font-semibold text-foreground whitespace-nowrap">
                      <div>{formatMoney(exp.amount, exp.currency)}</div>
                      {exp.currency === "USD" && (
                        <div className="text-[10px] text-muted-foreground font-mono">
                          ≈ {formatMoney(exp.amount * 2600, "TZS")}
                        </div>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-center whitespace-nowrap">
                      <div className="flex items-center justify-center gap-1.5">
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/10 text-emerald-600 border border-emerald-500/20">
                          {exp.status.toUpperCase()}
                        </span>
                        {exp.source === "accountant_receipts" && (
                          <Button asChild variant="outline" size="sm" className="h-6 px-2 text-[10px] gap-1" title="Print official disbursement voucher">
                            <Link to={`/accounting/receipts/${exp.rawId}/print`}>
                              <Printer className="h-3 w-3" /> Print
                            </Link>
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Record Expense Dialog */}
      <Dialog open={addModalOpen} onOpenChange={setAddModalOpen}>
        <DialogContent className="sm:max-w-2xl max-h-[92vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Receipt className="h-5 w-5 text-primary" />
              Record Fleet &amp; Operational Expense
            </DialogTitle>
            <DialogDescription>
              Create an official disbursement voucher for vehicles, trailers, workshop repairs, operating expenses, or statutory payments.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCreateExpense} className="space-y-4 py-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label htmlFor="title" className="text-xs font-medium">Expense Title / Summary *</Label>
                <Input
                  id="title"
                  required
                  placeholder="e.g. Brake Pads Replacement, Office Rent, NSSF Remittance"
                  value={formData.title}
                  onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                />
              </div>

              <div>
                <Label htmlFor="category" className="text-xs font-medium">Expense Category *</Label>
                <Select
                  value={formData.category}
                  onValueChange={(val) => setFormData({ ...formData, category: val })}
                >
                  <SelectTrigger id="category">
                    <SelectValue placeholder="Choose expense category..." />
                  </SelectTrigger>
                  <SelectContent className="max-h-80">
                    {categoryGroups.map((grp) => (
                      <SelectGroup key={grp.group}>
                        <SelectLabel className="text-[10px] uppercase tracking-wider text-muted-foreground">
                          {grp.label}
                        </SelectLabel>
                        {grp.items.map((cat) => (
                          <SelectItem key={cat.key} value={cat.key}>
                            {cat.label}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* Searchable Vehicle & Searchable Trailer Pickers */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-xl bg-muted/30 border border-border">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold flex items-center gap-1.5">
                  <Truck className="h-3.5 w-3.5 text-primary" />
                  Assign Vehicle (Searchable)
                </Label>
                <SearchableVehicleSelect
                  vehicles={truckVehicles}
                  value={formData.machine_id}
                  onChange={(val) => {
                    const nextId = val || "none";
                    const picked = truckVehicles.find((v) => v.id === nextId);
                    let suggestedTrailer = formData.trailer_id;
                    if (picked && formData.trailer_id === "none") {
                      if (picked.linked_trailer_id && trailerVehicles.some((t) => t.id === picked.linked_trailer_id)) {
                        suggestedTrailer = picked.linked_trailer_id;
                      } else if (picked.linked_trailer_plate) {
                        const matched = trailerVehicles.find(
                          (t) =>
                            String(t.plate_number || "").toLowerCase() ===
                            String(picked.linked_trailer_plate || "").toLowerCase()
                        );
                        if (matched) suggestedTrailer = matched.id;
                      }
                    }
                    setFormData({ ...formData, machine_id: nextId, trailer_id: suggestedTrailer });
                  }}
                  mode="vehicle"
                  allowGeneralOption
                  generalOptionValue="none"
                  generalOptionLabel="General Fleet / Company Expense (No Vehicle)"
                  placeholder="Search vehicle plate, name, model..."
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-semibold flex items-center gap-1.5">
                  <Container className="h-3.5 w-3.5 text-primary" />
                  Assign Trailer (Searchable — Optional)
                </Label>
                <SearchableVehicleSelect
                  vehicles={trailerVehicles}
                  value={formData.trailer_id}
                  onChange={(val) => setFormData({ ...formData, trailer_id: val || "none" })}
                  mode="trailer"
                  allowGeneralOption
                  generalOptionValue="none"
                  generalOptionLabel="No Trailer Assigned"
                  placeholder="Search trailer plate, name, code..."
                />
              </div>
            </div>

            {/* Detailed Expense Description */}
            <div className="space-y-1.5">
              <Label htmlFor="details" className="text-xs font-semibold">
                Detailed Description — What Is This Expense For?
              </Label>
              <Textarea
                id="details"
                rows={4}
                placeholder="Write in full detail what this expense is for (e.g., exact parts/items purchased, work done on truck or trailer, trip/route, invoice or receipt reference, and justification)..."
                value={formData.details}
                onChange={(e) => setFormData({ ...formData, details: e.target.value })}
                className="text-sm leading-relaxed"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label htmlFor="amount" className="text-xs font-medium">Amount *</Label>
                <div className="flex gap-1.5">
                  <Select
                    value={formData.currency}
                    onValueChange={(val) => setFormData({ ...formData, currency: val })}
                  >
                    <SelectTrigger className="w-[84px] font-bold">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="TZS">TZS</SelectItem>
                      <SelectItem value="USD">USD</SelectItem>
                    </SelectContent>
                  </Select>
                  <Input
                    id="amount"
                    type="number"
                    required
                    min="1"
                    step="any"
                    placeholder="e.g. 250000"
                    value={formData.amount}
                    onChange={(e) => setFormData({ ...formData, amount: e.target.value })}
                    className="flex-1 font-mono"
                  />
                </div>
              </div>

              <div>
                <Label htmlFor="payee_name" className="text-xs font-medium">Payee / Vendor *</Label>
                <Input
                  id="payee_name"
                  required
                  placeholder="e.g. TotalEnergies, Dar Spare Parts Ltd, TANESCO"
                  value={formData.payee_name}
                  onChange={(e) => setFormData({ ...formData, payee_name: e.target.value })}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <Label htmlFor="payment_method" className="text-xs font-medium">Payment Method</Label>
                <Select
                  value={formData.payment_method}
                  onValueChange={(val) => setFormData({ ...formData, payment_method: val })}
                >
                  <SelectTrigger id="payment_method">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cash">Cash Voucher</SelectItem>
                    <SelectItem value="bank_transfer">Bank Transfer (EFT/TISS)</SelectItem>
                    <SelectItem value="mobile_money">Mobile Money (M-Pesa/Tigo)</SelectItem>
                    <SelectItem value="cheque">Company Cheque</SelectItem>
                    <SelectItem value="card">Company Fuel/Credit Card</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label htmlFor="payment_date" className="text-xs font-medium">Payment Date</Label>
                <Input
                  id="payment_date"
                  type="date"
                  value={formData.payment_date}
                  onChange={(e) => setFormData({ ...formData, payment_date: e.target.value })}
                />
              </div>

              <div>
                <Label htmlFor="notes" className="text-xs font-medium">Invoice / Receipt Ref (Optional)</Label>
                <Input
                  id="notes"
                  placeholder="e.g. INV-2026-014 / EFD #"
                  value={formData.notes}
                  onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                />
              </div>
            </div>

            <DialogFooter className="gap-2 sm:gap-0 pt-2">
              <Button type="button" variant="outline" onClick={() => setAddModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting ? "Saving..." : "Record Disbursement"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
