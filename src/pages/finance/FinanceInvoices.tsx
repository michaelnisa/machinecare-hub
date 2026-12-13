import { ConsolidatedInvoiceModal } from "@/components/fleet/ConsolidatedInvoiceModal";
import { RealisticBarcode } from "@/components/fleet/WaybillDocumentView";
import { useEffect, useState, useMemo } from "react";
import { Link, useSearchParams } from "react-router-dom";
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
  SelectItem,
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
import { parseCargoMeta, extractCleanCargo } from "@/lib/fleet-metadata";
import { Badge } from "@/components/ui/badge";
import { FinanceNavHeader } from "./FinanceNavHeader";
import {
  getFinanceInvoices,
  createFinanceInvoice,
  updateFinanceInvoicePayment,
  computeTripBillingEstimate,
  isTripLinkedToActiveInvoice,
  type FinanceInvoice,
  type InvoiceStatus,
} from "@/services/financeService";
import { convertToTzs } from "@/services/crossBorderCorridors";
import { printDomElementCleanly } from "@/lib/longListPdf";
import {
  FileText,
  Search,
  Plus,
  Filter,
  DollarSign,
  Calendar,
  CreditCard,
  Printer,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Truck,
  Building2,
  Check,
  Landmark,
  Smartphone,
  Layers,
  Mail,
  Phone,
  MapPin,
} from "lucide-react";
import { toast } from "sonner";
import { CustomerSelect } from "@/components/fleet/CustomerSelect";
import { PaymentTermsInput } from "@/components/fleet/PaymentTermsInput";
import {
  isLogistixwareAccount,
  resolveCompanyContactDetails,
  getRegisteredCustomers,
} from "@/services/customerService";
import {
  parsePaymentTerms,
  formatPaymentScheduleSummary,
  extractPaymentTermsFromNotes,
  upsertPaymentTermsInNotes,
  formatTermAmount,
} from "@/lib/payment-terms";

function renderInvoiceItemDescription(desc: string) {
  if (desc.includes("[WB-") || desc.includes("Route:") || desc.includes("Truck:")) {
    const waybillMatch = desc.match(/\[(WB-[^\]]+)\]/);
    const waybill = waybillMatch ? waybillMatch[1] : null;

    const routeMatch = desc.match(/Route:\s*([^·]+)/);
    const route = routeMatch ? routeMatch[1].trim() : null;

    const truckMatch = desc.match(/Truck:\s*([^·]+)/);
    const truck = truckMatch ? truckMatch[1].trim() : null;

    const cargoMatch = desc.match(/Cargo:\s*(.+)$/);
    const cargo = cargoMatch ? cargoMatch[1].trim() : null;

    return (
      <div className="space-y-1 py-0.5">
        <div className="flex items-center gap-2 flex-wrap">
          {waybill && (
            <span className="font-mono font-bold text-[10px] bg-slate-900 text-white px-2 py-0.5 rounded shadow-2xs">
              {waybill}
            </span>
          )}
          {truck && (
            <span className="font-mono font-semibold text-slate-800 bg-slate-100 border border-slate-200 px-1.5 py-0.5 rounded text-[10.5px]">
              {truck}
            </span>
          )}
          {cargo && (
            <span className="text-slate-700 font-medium text-xs">
              {cargo}
            </span>
          )}
        </div>
        {route && (
          <div className="text-[11px] text-slate-500 font-medium">
            <span className="text-slate-400 font-normal">Route:</span> {route}
          </div>
        )}
      </div>
    );
  }

  return <span className="font-medium text-slate-900">{desc}</span>;
}

export default function FinanceInvoices() {
  const { organisation } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [loading, setLoading] = useState(true);
  const [invoices, setInvoices] = useState<FinanceInvoice[]>([]);
  const [machines, setMachines] = useState<{ id: string; name: string; plate_number: string | null }[]>([]);
  const [availableTrips, setAvailableTrips] = useState<any[]>([]);
  const [selectedTripIds, setSelectedTripIds] = useState<string[]>([]);
  const [selectedTripForInvoice, setSelectedTripForInvoice] = useState<string | null>(null);
  const [bankSettings, setBankSettings] = useState<any>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");

  // Create Invoice Modal
  const [consolidatedModalOpen, setConsolidatedModalOpen] = useState(false);
  const [consolidatedClient, setConsolidatedClient] = useState("");
  const [consolidatedTripIds, setConsolidatedTripIds] = useState<string[]>([]);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [submittingInvoice, setSubmittingInvoice] = useState(false);
  const [clientName, setClientName] = useState("");
  const [clientEmail, setClientEmail] = useState("");
  const [clientPhone, setClientPhone] = useState("");
  const [selectedMachine, setSelectedMachine] = useState("none");
  const [paymentTerms, setPaymentTerms] = useState("30 days after delivery Invoicing");
  const [dueDate, setDueDate] = useState(
    () => parsePaymentTerms("30 days after delivery Invoicing").dueDate
  );
  const [taxRate, setTaxRate] = useState("0");
  const [discount, setDiscount] = useState("0");
  const [notes, setNotes] = useState("");
  const [lineItems, setLineItems] = useState<
    { description: string; quantity: number; unit_price: number }[]
  >([{ description: "Freight Transport Services", quantity: 1, unit_price: 1500000 }]);

  // Record Payment Modal
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [selectedInvoice, setSelectedInvoice] = useState<FinanceInvoice | null>(null);
  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState("bank_transfer");
  const [payRef, setPayRef] = useState("");
  const [submittingPayment, setSubmittingPayment] = useState(false);

  // Print Invoice Preview
  const [printInvoice, setPrintInvoice] = useState<FinanceInvoice | null>(null);

  const loadData = async () => {
    if (!organisation?.id) return;
    setLoading(true);
    try {
      const [invs, { data: machs }, { data: trps }] = await Promise.all([
        getFinanceInvoices(organisation.id),
        (supabase as any)
          .from("machines")
          .select("id, name, plate_number")
          .eq("organisation_id", organisation.id)
          .order("name"),
        (supabase as any)
          .from("trips")
          .select(`
            id,
            origin,
            destination,
            cargo_description,
            start_at,
            status,
            client_name,
            machine_id,
            cost,
            machines:machines(id, name, plate_number)
          `)
          .eq("organisation_id", organisation.id)
          .order("start_at", { ascending: false }),
      ]);
      setInvoices(invs);
      setMachines(machs || []);
      setAvailableTrips(trps || []);

      try {
        const scopedKey = organisation?.id ? `fleet_corridor_bank_settings_${organisation.id}` : null;
        const saved =
          (scopedKey ? localStorage.getItem(scopedKey) : null) ||
          localStorage.getItem("fleet_corridor_bank_settings");
        if (saved) setBankSettings(JSON.parse(saved));
      } catch (_e) {
        // ignore malformed bank settings
      }
    } catch (err) {
      console.error("Failed to load invoices:", err);
      toast.error("Failed to load invoices");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [organisation?.id]);

  // Totals calculations
  const invoiceSubtotal = useMemo(() => {
    return lineItems.reduce((acc, item) => acc + (Number(item.quantity || 1) * Number(item.unit_price || 0)), 0);
  }, [lineItems]);

  const invoiceTaxAmount = useMemo(() => {
    return Math.round((invoiceSubtotal * Number(taxRate || 0)) / 100);
  }, [invoiceSubtotal, taxRate]);

  const invoiceTotal = useMemo(() => {
    return Math.max(invoiceSubtotal + invoiceTaxAmount - Number(discount || 0), 0);
  }, [invoiceSubtotal, invoiceTaxAmount, discount]);

  // Overall KPI (normalized to TZS across currencies, excluding cancelled invoices)
  const metrics = useMemo(() => {
    let totalInvoiced = 0;
    let totalCollected = 0;
    let totalOutstanding = 0;
    let overdueCount = 0;
    const now = Date.now();

    invoices.forEach((inv) => {
      if (inv.status === "cancelled") return;
      const tot = convertToTzs(Number(inv.total_amount || 0), inv.currency);
      const paid = convertToTzs(Number(inv.paid_amount || 0), inv.currency);
      const balance = Math.max(tot - paid, 0);

      totalInvoiced += tot;
      totalCollected += paid;
      totalOutstanding += balance;

      if (balance > 0 && new Date(inv.due_date).getTime() < now) {
        overdueCount++;
      }
    });

    return {
      totalInvoiced,
      totalCollected,
      totalOutstanding,
      overdueCount,
      count: invoices.filter((inv) => inv.status !== "cancelled").length,
    };
  }, [invoices]);

  const filteredInvoices = useMemo(() => {
    const now = Date.now();
    return invoices.filter((inv) => {
      if (statusFilter === "overdue") {
        const bal = Math.max(Number(inv.total_amount || 0) - Number(inv.paid_amount || 0), 0);
        if (inv.status === "cancelled" || inv.status === "paid" || bal <= 0 || new Date(inv.due_date).getTime() >= now) {
          return false;
        }
      } else if (statusFilter !== "all" && inv.status !== statusFilter) {
        return false;
      }
      if (String(search || "").trim()) {
        const q = String(search || "").toLowerCase();
        const matchNum = String(inv?.invoice_number || "").toLowerCase().includes(q);
        const matchClient = String(inv?.client_name || "").toLowerCase().includes(q);
        const matchPlate = String(inv?.machine?.plate_number || "").toLowerCase().includes(q);
        if (!matchNum && !matchClient && !matchPlate) return false;
      }
      return true;
    });
  }, [invoices, statusFilter, search]);

  // Matching trips for the entered client
  const matchingCustomerTrips = useMemo(() => {
    if (!clientName.trim()) return [];
    const q = clientName.trim().toLowerCase();
    return availableTrips.filter((t) => {
      const meta = parseCargoMeta(t.cargo_description);
      const cName = (meta?.client || t.client_name || "").toLowerCase();
      return cName.includes(q);
    });
  }, [availableTrips, clientName]);

  // Unique client names from available trips for quick selection
  const uniqueClientsFromTrips = useMemo(() => {
    const set = new Set<string>();
    availableTrips.forEach((t) => {
      const meta = parseCargoMeta(t.cargo_description);
      const c = (meta?.client || t.client_name || "").trim();
      if (c) set.add(c);
    });
    return Array.from(set);
  }, [availableTrips]);

  // Trips not yet linked to any active (non-cancelled) invoice
  const uninvoicedTrips = useMemo(() => {
    return availableTrips.filter((t) => {
      if (t?.status === "cancelled") return false;
      return !isTripLinkedToActiveInvoice(t, invoices);
    });
  }, [availableTrips, invoices]);

  const uninvoicedSummary = useMemo(() => {
    const count = uninvoicedTrips.length;
    let estimatedValue = 0;
    uninvoicedTrips.forEach((t) => {
      estimatedValue += computeTripBillingEstimate(t).amountTzs;
    });
    return { count, estimatedValue };
  }, [uninvoicedTrips]);

  const resolveInvoicePaymentTerms = (inv: FinanceInvoice | null | undefined): string => {
    if (!inv) return "30 days after delivery Invoicing";
    const fromNotes = extractPaymentTermsFromNotes(inv.notes);
    if (fromNotes) return fromNotes;
    if (inv.trip_id) {
      const linked = availableTrips.find((t) => t.id === inv.trip_id);
      const linkedMeta = parseCargoMeta(linked?.cargo_description);
      if (linkedMeta?.payment_terms) return linkedMeta.payment_terms;
    }
    return "30 days after delivery Invoicing";
  };

  const handlePaymentTermsChange = (nextTerms: string) => {
    setPaymentTerms(nextTerms);
    const parsed = parsePaymentTerms(nextTerms, {
      totalAmount: invoiceTotal,
      currency: "TZS",
    });
    setDueDate(parsed.dueDate);
  };

  const startInvoiceForTrip = (trip: any) => {
    const meta = parseCargoMeta(trip.cargo_description);
    const tzsAmt = computeTripBillingEstimate(trip).amountTzs;
    const cargo = extractCleanCargo(trip.cargo_description, trip.purpose || meta?.purpose);
    const vehicleRef = trip.machines?.plate_number || trip.machines?.name || "Heavy Fleet Truck";
    const client = (meta?.client || trip.client_name || "").trim() || "Commercial Client";
    const orderRef = meta?.order_no ? ` · DO #${meta.order_no}` : "";
    const tripTerms = meta?.payment_terms || "Upon Delivery & Offloading";
    const tripTaxPct = Number(meta?.tax_percent) || 0;
    const estTotalTzs = Math.round((tzsAmt > 0 ? tzsAmt : 1500000) * (1 + tripTaxPct / 100));
    const parsedPlan = parsePaymentTerms(tripTerms, {
      totalAmount: estTotalTzs,
      currency: "TZS",
      startDate: trip.start_at || new Date(),
      estimatedReturnDate: meta?.estimated_return_at || null,
      estimatedTurnaroundDays: meta?.est_hours ? Math.max(1, Math.round(Number(meta.est_hours) / 24)) : 2,
    });

    setClientName(client);
    setSelectedMachine(trip.machine_id || "none");
    setSelectedTripForInvoice(trip.id);
    setSelectedTripIds([trip.id]);
    setPaymentTerms(tripTerms);
    setDueDate(parsedPlan.dueDate);
    setTaxRate(String(tripTaxPct));
    setNotes(
      upsertPaymentTermsInNotes(
        meta?.order_no ? `Client Order / DO: ${meta.order_no}` : "",
        tripTerms,
        {
          totalAmount: estTotalTzs,
          currency: "TZS",
          startDate: trip.start_at || new Date(),
          estimatedReturnDate: meta?.estimated_return_at || null,
          estimatedTurnaroundDays: meta?.est_hours ? Math.max(1, Math.round(Number(meta.est_hours) / 24)) : 2,
        }
      )
    );
    setLineItems([
      {
        description: `Commercial Freight Haulage: ${trip.origin || "Origin"} to ${trip.destination || "Destination"} [${vehicleRef}${orderRef}] - ${cargo || "General Freight"}`,
        quantity: 1,
        unit_price: tzsAmt > 0 ? tzsAmt : 1500000,
      },
    ]);
    setCreateModalOpen(true);
  };

  useEffect(() => {
    const targetTripId = searchParams.get("tripId");
    if (targetTripId && availableTrips.length > 0) {
      const match = availableTrips.find((t) => t.id === targetTripId);
      if (match) {
        startInvoiceForTrip(match);
        const newParams = new URLSearchParams(searchParams);
        newParams.delete("tripId");
        setSearchParams(newParams, { replace: true });
      }
    }
  }, [availableTrips, searchParams]);

  const toggleSelectTrip = (tripId: string) => {
    setSelectedTripIds((prev) =>
      prev.includes(tripId) ? prev.filter((id) => id !== tripId) : [...prev, tripId]
    );
  };

  const selectAllCustomerTrips = () => {
    if (selectedTripIds.length === matchingCustomerTrips.length) {
      setSelectedTripIds([]);
    } else {
      setSelectedTripIds(matchingCustomerTrips.map((t) => t.id));
    }
  };

  const handleApplyConsolidatedTrips = () => {
    if (selectedTripIds.length === 0) {
      toast.error("Please check at least one trip to consolidate");
      return;
    }

    const chosen = matchingCustomerTrips.filter((t) => selectedTripIds.includes(t.id));
    const newItems = chosen.map((t) => {
      const meta = parseCargoMeta(t.cargo_description);
      const tzsAmt = computeTripBillingEstimate(t).amountTzs;
      const cargo = extractCleanCargo(t.cargo_description, t.purpose || meta?.purpose);
      const vehicleRef = t.machines?.plate_number || t.machines?.name || "Heavy Fleet Truck";
      const orderRef = meta?.order_no ? ` · DO #${meta.order_no}` : "";

      return {
        description: `Commercial Freight Haulage: ${t.origin || "Origin"} to ${t.destination || "Destination"} [${vehicleRef}${orderRef}] - ${cargo || "General Freight"}`,
        quantity: 1,
        unit_price: tzsAmt > 0 ? tzsAmt : 1500000,
      };
    });

    setLineItems(newItems);
    const firstMeta = parseCargoMeta(chosen[0]?.cargo_description);
    if (firstMeta?.payment_terms) {
      const combinedSubtotal = newItems.reduce((s, it) => s + it.unit_price * it.quantity, 0);
      const parsed = parsePaymentTerms(firstMeta.payment_terms, {
        totalAmount: combinedSubtotal,
        currency: "TZS",
        startDate: chosen[0]?.start_at || new Date(),
        estimatedReturnDate: firstMeta?.estimated_return_at || null,
        estimatedTurnaroundDays: firstMeta?.est_hours ? Math.max(1, Math.round(Number(firstMeta.est_hours) / 24)) : 2,
      });
      setPaymentTerms(firstMeta.payment_terms);
      setDueDate(parsed.dueDate);
      if (firstMeta.tax_percent != null) setTaxRate(String(firstMeta.tax_percent));
    }
    toast.success(`Consolidated ${newItems.length} trips into invoice line items!`);
  };

  const handleAddItem = () => {
    setLineItems([...lineItems, { description: "", quantity: 1, unit_price: 0 }]);
  };

  const handleRemoveItem = (index: number) => {
    if (lineItems.length === 1) return;
    setLineItems(lineItems.filter((_, i) => i !== index));
  };

  const handleItemChange = (index: number, field: string, val: any) => {
    const updated = [...lineItems];
    (updated[index] as any)[field] = val;
    setLineItems(updated);
  };

  const handleCreateInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!organisation?.id) return;
    if (!clientName.trim()) {
      toast.error("Please enter a customer/client name.");
      return;
    }

    setSubmittingInvoice(true);
    try {
      const tripIdToLink = selectedTripForInvoice || (selectedTripIds.length === 1 ? selectedTripIds[0] : undefined);
      const enrichedNotes = upsertPaymentTermsInNotes(notes, paymentTerms, {
        totalAmount: invoiceTotal,
        currency: "TZS",
      });
      const res = await createFinanceInvoice(organisation.id, {
        client_name: clientName,
        client_email: clientEmail,
        client_phone: clientPhone,
        trip_id: tripIdToLink,
        machine_id: selectedMachine !== "none" ? selectedMachine : undefined,
        due_date: dueDate,
        tax_rate_percent: Number(taxRate || 0),
        discount_amount: Number(discount || 0),
        notes: enrichedNotes,
        items: lineItems,
      });

      if (!res.success) {
        throw new Error(res.error || "Failed to create invoice");
      }

      toast.success("Invoice generated successfully!");
      setCreateModalOpen(false);
      setSelectedTripForInvoice(null);
      setSelectedTripIds([]);
      setClientName("");
      setClientEmail("");
      setClientPhone("");
      setSelectedMachine("none");
      setPaymentTerms("30 days after delivery Invoicing");
      setDueDate(parsePaymentTerms("30 days after delivery Invoicing").dueDate);
      setTaxRate("0");
      setDiscount("0");
      setNotes("");
      setLineItems([{ description: "Freight Transport Services", quantity: 1, unit_price: 1500000 }]);
      loadData();
    } catch (err: any) {
      toast.error(err.message || "Failed to create invoice");
    } finally {
      setSubmittingInvoice(false);
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedInvoice) return;
    if (!payAmount || Number(payAmount) <= 0) {
      toast.error("Enter a valid payment amount.");
      return;
    }

    setSubmittingPayment(true);
    try {
      const res = await updateFinanceInvoicePayment(selectedInvoice.id, {
        paid_amount: Number(payAmount),
        payment_method: payMethod,
        payment_reference: payRef,
      });

      if (!res.success) {
        throw new Error(res.error || "Payment recording failed");
      }

      toast.success("Payment recorded successfully!");
      setPaymentModalOpen(false);
      setSelectedInvoice(null);
      setPayAmount("");
      setPayRef("");
      loadData();
    } catch (err: any) {
      toast.error(err.message || "Failed to record payment");
    } finally {
      setSubmittingPayment(false);
    }
  };

  const openPaymentDialog = (inv: FinanceInvoice) => {
    setSelectedInvoice(inv);
    const balance = Math.max(Number(inv.total_amount) - Number(inv.paid_amount || 0), 0);
    setPayAmount(String(balance));
    setPaymentModalOpen(true);
  };

  if (loading) return <PageLoader />;

  return (
    <div className="space-y-6 p-6">
      <FinanceNavHeader
        title="Customers & Invoicing"
        subtitle="Freight billing, commercial client accounts, payment receipts, and Accounts Receivable."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              onClick={() => {
                setConsolidatedClient("");
                setConsolidatedTripIds([]);
                setConsolidatedModalOpen(true);
              }}
              className="gap-1.5 shadow-xs"
            >
              <Layers className="h-4 w-4" />
              Consolidated Invoice (Multi-Trip)
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setCreateModalOpen(true)}
              className="gap-1.5"
            >
              <Plus className="h-4 w-4" />
              Single Invoice
            </Button>
          </div>
        }
      />

      {/* KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-border bg-card p-4 shadow-sm hover:border-primary/40 transition-colors">
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span className="uppercase tracking-wider">Total Invoiced</span>
            <span className="rounded-md bg-primary/10 p-1.5 text-primary">
              <DollarSign className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 text-2xl font-bold tracking-tight text-foreground">
            {formatMoney(metrics.totalInvoiced)}
          </p>
          <p className="text-xs text-muted-foreground mt-1">
            {metrics.count} commercial invoices issued
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 shadow-sm hover:border-primary/40 transition-colors">
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span className="uppercase tracking-wider">Paid / Collected</span>
            <span className="rounded-md bg-emerald-500/10 p-1.5 text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 text-2xl font-bold tracking-tight text-foreground">
            {formatMoney(metrics.totalCollected)}
          </p>
          <p className="text-xs text-muted-foreground mt-1">
            Cash deposited & cleared
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 shadow-sm hover:border-primary/40 transition-colors">
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span className="uppercase tracking-wider">Accounts Receivable</span>
            <span className="rounded-md bg-amber-500/10 p-1.5 text-amber-600 dark:text-amber-400">
              <Calendar className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 text-2xl font-bold tracking-tight text-foreground">
            {formatMoney(metrics.totalOutstanding)}
          </p>
          <p className="text-xs text-muted-foreground mt-1">
            Pending client balances
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 shadow-sm hover:border-primary/40 transition-colors">
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span className="uppercase tracking-wider">Overdue Invoices</span>
            <span className="rounded-md bg-rose-500/10 p-1.5 text-rose-600 dark:text-rose-400">
              <AlertCircle className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 text-2xl font-bold tracking-tight text-foreground">
            {metrics.overdueCount}
          </p>
          <p className="text-xs text-muted-foreground mt-1">
            Past agreed credit term
          </p>
        </div>
      </div>

      {/* Uninvoiced Fleet Trips Queue */}
      {uninvoicedTrips.length > 0 && (
        <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400">
                <Truck className="h-4 w-4" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="font-semibold text-foreground text-sm">
                    Fleet Trips Pending Commercial Invoicing
                  </h3>
                  <Badge variant="outline" className="text-amber-600 dark:text-amber-400 border-amber-500/30 bg-amber-500/10 text-xs">
                    {uninvoicedSummary.count} Unbilled {uninvoicedSummary.count === 1 ? "Trip" : "Trips"}
                  </Badge>
                </div>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Accrued freight value: <span className="font-semibold text-foreground">{formatMoney(uninvoicedSummary.estimatedValue)}</span>. Create commercial invoice with 1 click.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                onClick={() => {
                  setConsolidatedClient("");
                  setConsolidatedTripIds([]);
                  setConsolidatedModalOpen(true);
                }}
                className="text-xs gap-1.5 shadow-xs"
              >
                <Layers className="h-3.5 w-3.5" />
                Consolidate Into 1 Invoice
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="text-xs border-amber-500/30 hover:bg-amber-500/10 text-foreground"
                onClick={() => {
                  if (uninvoicedTrips.length > 0) {
                    startInvoiceForTrip(uninvoicedTrips[0]);
                  }
                }}
              >
                <Plus className="h-3.5 w-3.5 mr-1.5" />
                Bill Next Single Trip
              </Button>
            </div>
          </div>

          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 max-h-60 overflow-y-auto pr-1">
            {uninvoicedTrips.slice(0, 6).map((trip) => {
              const meta = parseCargoMeta(trip.cargo_description);
              const tzsAmt = computeTripBillingEstimate(trip).amountTzs;
              const client = meta?.client || trip.client_name || "Commercial Client";
              const plate = trip.machines?.plate_number || trip.machines?.name || "Truck";
              const tripTermsPlan = parsePaymentTerms(meta?.payment_terms, {
                totalAmount: tzsAmt,
                currency: "TZS",
                startDate: trip.start_at,
                estimatedReturnDate: meta?.estimated_return_at,
                estimatedTurnaroundDays: meta?.est_hours ? Math.max(1, Math.round(Number(meta.est_hours) / 24)) : 2,
              });

              return (
                <div
                  key={trip.id}
                  className="flex items-center justify-between p-2.5 rounded-lg border border-border/80 bg-background/90 hover:bg-background transition-colors text-xs"
                >
                  <div className="min-w-0 pr-2">
                    <div className="font-semibold text-foreground truncate">{client}</div>
                    <div className="text-muted-foreground truncate">
                      {trip.origin} → {trip.destination} · <span className="font-mono">{plate}</span>
                    </div>
                    <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                      <span className="font-semibold text-primary">
                        {formatMoney(tzsAmt)}
                      </span>
                      <span
                        title={tripTermsPlan.rawTerms}
                        className="text-[10px] px-1.5 py-0 rounded bg-primary/10 text-primary border border-primary/20 font-medium"
                      >
                        {tripTermsPlan.shortBadge}
                      </span>
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="h-7 text-xs px-2.5 shrink-0"
                    onClick={() => startInvoiceForTrip(trip)}
                  >
                    Bill Trip
                  </Button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4 shadow-sm">
        <div className="flex flex-1 flex-wrap items-center gap-3 min-w-[280px]">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search invoice number, client name, vehicle..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9"
            />
          </div>

          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-[180px]">
              <Filter className="h-4 w-4 mr-2 text-muted-foreground" />
              <SelectValue placeholder="Invoice Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Statuses</SelectItem>
              <SelectItem value="sent">Sent / Pending</SelectItem>
              <SelectItem value="partially_paid">Partially Paid</SelectItem>
              <SelectItem value="paid">Paid</SelectItem>
              <SelectItem value="overdue">Overdue</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="text-xs font-medium text-muted-foreground">
          Showing {filteredInvoices.length} of {invoices.length} invoices
        </div>
      </div>

      {/* Invoices Table */}
      {filteredInvoices.length === 0 ? (
        <EmptyState
          icon={<FileText className="h-6 w-6 text-muted-foreground" />}
          title="No customer invoices found"
          description={
            search || statusFilter !== "all"
              ? "Try adjusting your search criteria."
              : "Generate professional commercial freight invoices with automatic serial numbering, tax, and PDF print."
          }
          action={
            <Button size="sm" onClick={() => setCreateModalOpen(true)}>
              <Plus className="h-4 w-4 mr-1.5" />
              Create First Invoice
            </Button>
          }
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="py-3 px-4 font-semibold">Invoice #</th>
                  <th className="py-3 px-4 font-semibold">Client / Customer</th>
                  <th className="py-3 px-4 font-semibold">Vehicle</th>
                  <th className="py-3 px-4 font-semibold">Issued Date</th>
                  <th className="py-3 px-4 font-semibold">Due Date</th>
                  <th className="py-3 px-4 font-semibold text-right">Total Amount</th>
                  <th className="py-3 px-4 font-semibold text-right">Balance Due</th>
                  <th className="py-3 px-4 font-semibold text-center">Status</th>
                  <th className="py-3 px-4 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredInvoices.map((inv) => {
                  const balance = Math.max(Number(inv.total_amount) - Number(inv.paid_amount || 0), 0);
                  const isPaid = inv.status === "paid" || balance === 0;
                  const invTermsStr = resolveInvoicePaymentTerms(inv);
                  const invPlan = parsePaymentTerms(invTermsStr, {
                    totalAmount: Number(inv.total_amount) || 0,
                    currency: (inv.currency || "TZS").toUpperCase() === "USD" ? "USD" : "TZS",
                    startDate: inv.issued_at,
                  });

                  return (
                    <tr key={inv.id} className="hover:bg-muted/30 transition-colors">
                      <td className="py-3.5 px-4 font-mono font-bold text-primary whitespace-nowrap">
                        {inv.invoice_number}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-foreground">{inv.client_name}</div>
                        {inv.client_phone && (
                          <div className="text-xs text-muted-foreground">{inv.client_phone}</div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-xs font-medium whitespace-nowrap">
                        {inv.machine ? (
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-muted text-foreground border border-border">
                            <Truck className="h-3 w-3 text-muted-foreground" />
                            {inv.machine.plate_number || inv.machine.name}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-xs text-muted-foreground whitespace-nowrap">
                        {formatDate(inv.issued_at)}
                      </td>
                      <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                        <span
                          className={
                            !isPaid && new Date(inv.due_date).getTime() < Date.now()
                              ? "font-semibold text-rose-600 block"
                              : "text-muted-foreground block"
                          }
                        >
                          {formatDate(inv.due_date)}
                        </span>
                        <span
                          title={`${invPlan.rawTerms} · ${formatPaymentScheduleSummary(invPlan)}`}
                          className="inline-flex items-center gap-1 mt-0.5 px-1.5 py-0 rounded bg-primary/10 text-primary border border-primary/20 text-[10px] font-medium"
                        >
                          {invPlan.shortBadge}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-right font-bold text-foreground whitespace-nowrap">
                        {formatMoney(inv.total_amount, inv.currency)}
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        {balance > 0 ? (
                          <span className="font-semibold text-amber-600">
                            {formatMoney(balance, inv.currency)}
                          </span>
                        ) : (
                          <span className="text-xs font-medium text-emerald-600">Paid in Full</span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-center whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                            isPaid
                              ? "bg-emerald-500/10 text-emerald-600 border-emerald-500/20"
                              : inv.status === "partially_paid"
                              ? "bg-sky-500/10 text-sky-600 border-sky-500/20"
                              : new Date(inv.due_date).getTime() < Date.now()
                              ? "bg-rose-500/10 text-rose-600 border-rose-500/20"
                              : "bg-amber-500/10 text-amber-600 border-amber-500/20"
                          }`}
                        >
                          {String(inv?.status || "draft").replace(/_/g, " ").toUpperCase()}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1.5">
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-8 w-8 p-0"
                            title="Print Invoice"
                            onClick={() => setPrintInvoice(inv)}
                          >
                            <Printer className="h-4 w-4" />
                          </Button>
                          {!isPaid && (
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-8 text-xs font-medium"
                              onClick={() => openPaymentDialog(inv)}
                            >
                              Record Payment
                            </Button>
                          )}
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

      {/* Create Invoice Dialog */}
      <Dialog open={createModalOpen} onOpenChange={setCreateModalOpen}>
        <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileText className="h-5 w-5 text-primary" />
              Create Commercial Customer Invoice
            </DialogTitle>
            <DialogDescription>
              Bill your client for freight transportation, logistics services, or specialized fleet contracts.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCreateInvoice} className="space-y-4 py-2">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2 space-y-1.5">
                <Label htmlFor="clientName" className="text-xs font-medium">Customer / Client Name *</Label>
                <CustomerSelect
                  value={clientName}
                  onChange={(name, meta) => {
                    setClientName(name);
                    if (meta?.email) setClientEmail(meta.email);
                    if (meta?.phone) setClientPhone(meta.phone);
                  }}
                  organisation={organisation}
                  placeholder="Select registered customer or enter client name..."
                />
                {!isLogistixwareAccount(organisation) && uniqueClientsFromTrips.length > 0 && !clientName && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1.5">
                    <span className="text-[11px] text-muted-foreground">Recent Fleet Clients:</span>
                    {uniqueClientsFromTrips.slice(0, 5).map((c) => (
                      <Badge
                        key={c}
                        variant="outline"
                        className="cursor-pointer hover:bg-primary/10 text-[11px] py-0 px-2 font-normal transition-colors"
                        onClick={() => setClientName(c)}
                      >
                        {c}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <Label htmlFor="selectedMachine" className="text-xs font-medium">Assigned Vehicle</Label>
                <Select value={selectedMachine} onValueChange={setSelectedMachine}>
                  <SelectTrigger id="selectedMachine">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">General / Unassigned</SelectItem>
                    {machines.map((m) => (
                      <SelectItem key={m.id} value={m.id}>
                        {m.plate_number || m.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* Multi-Trip Consolidation Card */}
            {matchingCustomerTrips.length > 0 && (
              <div className="rounded-lg border border-primary/25 bg-primary/5 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Layers className="h-4 w-4 text-primary shrink-0" />
                    <div>
                      <span className="text-xs font-semibold text-primary block">
                        Consolidate Multiple Trips for "{clientName}"
                      </span>
                      <span className="text-[11px] text-muted-foreground">
                        Found {matchingCustomerTrips.length} commercial trip{matchingCustomerTrips.length > 1 ? "s" : ""} for this customer
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 text-xs px-2"
                      onClick={selectAllCustomerTrips}
                    >
                      {selectedTripIds.length === matchingCustomerTrips.length ? "Deselect All" : "Select All"}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      className="h-7 text-xs px-2.5 gap-1.5 bg-primary text-primary-foreground hover:bg-primary/90"
                      onClick={handleApplyConsolidatedTrips}
                      disabled={selectedTripIds.length === 0}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add {selectedTripIds.length} {selectedTripIds.length === 1 ? "Trip" : "Trips"} to Invoice
                    </Button>
                  </div>
                </div>

                <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1 divide-y divide-border/40">
                  {matchingCustomerTrips.map((t) => {
                    const meta = parseCargoMeta(t.cargo_description);
                    const cargo = extractCleanCargo(t.cargo_description, t.purpose || meta?.purpose);
                    const tzsAmt = computeTripBillingEstimate(t).amountTzs;
                    const isChecked = selectedTripIds.includes(t.id);

                    return (
                      <div
                        key={t.id}
                        onClick={() => toggleSelectTrip(t.id)}
                        className={`flex items-center justify-between p-2 rounded text-xs cursor-pointer border transition-colors ${
                          isChecked ? "bg-primary/10 border-primary/40 font-medium" : "bg-card border-border hover:bg-accent/40"
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => {}}
                            className="rounded border-gray-300 text-primary focus:ring-primary h-3.5 w-3.5"
                          />
                          <div className="truncate">
                            <span className="font-semibold text-foreground">
                              {t.origin || "Origin"} to {t.destination || "Destination"}
                            </span>
                            <span className="text-muted-foreground ml-1.5 text-[11px]">
                              ({t.machines?.plate_number || "Truck"} · {cargo || "Cargo"})
                            </span>
                          </div>
                        </div>
                        <div className="text-right shrink-0 ml-2 font-mono text-xs">
                          {formatMoney(tzsAmt)}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <Label htmlFor="clientPhone" className="text-xs font-medium">Client Phone</Label>
                <Input
                  id="clientPhone"
                  placeholder="+255 7..."
                  value={clientPhone}
                  onChange={(e) => setClientPhone(e.target.value)}
                />
              </div>

              <div>
                <Label htmlFor="clientEmail" className="text-xs font-medium">Client Email</Label>
                <Input
                  id="clientEmail"
                  type="email"
                  placeholder="finance@client.com"
                  value={clientEmail}
                  onChange={(e) => setClientEmail(e.target.value)}
                />
              </div>

              <div>
                <Label htmlFor="dueDate" className="text-xs font-medium">Payment Due Date</Label>
                <Input
                  id="dueDate"
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                />
              </div>
            </div>

            {/* Payment Terms Model */}
            <div className="pt-2 border-t border-border">
              <PaymentTermsInput
                label="Payment Terms Model (Auto-calculates Due Date & Settlement Schedule)"
                value={paymentTerms}
                onChange={handlePaymentTermsChange}
                freightAmount={invoiceTotal}
                currency="TZS"
                showSchedulePreview={true}
              />
            </div>

            {/* Line Items */}
            <div className="space-y-2 pt-2 border-t border-border">
              <div className="flex items-center justify-between">
                <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  Invoice Items / Services
                </Label>
                <Button type="button" variant="outline" size="sm" onClick={handleAddItem} className="h-7 text-xs gap-1">
                  <Plus className="h-3 w-3" /> Add Item
                </Button>
              </div>

              <div className="space-y-2">
                {lineItems.map((item, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <Input
                      placeholder="Service / cargo description"
                      className="flex-1 text-xs"
                      value={item.description}
                      onChange={(e) => handleItemChange(idx, "description", e.target.value)}
                      required
                    />
                    <Input
                      type="number"
                      placeholder="Qty"
                      className="w-20 text-xs text-center"
                      min="1"
                      value={item.quantity}
                      onChange={(e) => handleItemChange(idx, "quantity", Number(e.target.value))}
                      required
                    />
                    <Input
                      type="number"
                      placeholder="Unit Price (TZS)"
                      className="w-36 text-xs text-right"
                      min="0"
                      value={item.unit_price}
                      onChange={(e) => handleItemChange(idx, "unit_price", Number(e.target.value))}
                      required
                    />
                    <div className="w-28 text-right font-semibold text-xs text-foreground">
                      {formatMoney(item.quantity * item.unit_price)}
                    </div>
                    {lineItems.length > 1 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-8 w-8 p-0 text-muted-foreground hover:text-rose-500"
                        onClick={() => handleRemoveItem(idx)}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Totals & Taxes */}
            <div className="pt-3 border-t border-border space-y-2 text-right">
              <div className="flex justify-between items-center text-xs text-muted-foreground">
                <span>Subtotal:</span>
                <span className="font-semibold text-foreground">{formatMoney(invoiceSubtotal)}</span>
              </div>

              <div className="flex justify-between items-center text-xs">
                <span className="flex items-center gap-1.5">
                  <span>VAT / Tax Rate (%):</span>
                  <Input
                    type="number"
                    min="0"
                    max="100"
                    className="h-6 w-16 text-center text-xs inline-block"
                    value={taxRate}
                    onChange={(e) => setTaxRate(e.target.value)}
                  />
                </span>
                <span className="font-semibold">{formatMoney(invoiceTaxAmount)}</span>
              </div>

              <div className="flex justify-between items-center text-xs">
                <span className="flex items-center gap-1.5">
                  <span>Discount (TZS):</span>
                  <Input
                    type="number"
                    min="0"
                    className="h-6 w-24 text-right text-xs inline-block"
                    value={discount}
                    onChange={(e) => setDiscount(e.target.value)}
                  />
                </span>
                <span className="font-semibold text-rose-600">- {formatMoney(Number(discount || 0))}</span>
              </div>

              <div className="flex justify-between items-center text-sm font-bold text-primary pt-1 border-t border-border">
                <span>Total Due:</span>
                <span className="text-lg">{formatMoney(invoiceTotal)}</span>
              </div>
            </div>

            <div>
              <Label htmlFor="notes" className="text-xs font-medium">Bank Details / Payment Instructions</Label>
              <Textarea
                id="notes"
                rows={2}
                placeholder="Include bank account details, SWIFT, M-Pesa Lipa Namba, or terms..."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>

            <DialogFooter className="gap-2 sm:gap-0 pt-2">
              <Button type="button" variant="outline" onClick={() => setCreateModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={submittingInvoice}>
                {submittingInvoice ? "Generating..." : "Generate Invoice"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Record Payment Dialog */}
      <Dialog open={paymentModalOpen} onOpenChange={setPaymentModalOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CreditCard className="h-5 w-5 text-emerald-500" />
              Record Customer Payment
            </DialogTitle>
            <DialogDescription>
              Apply customer payment against invoice{" "}
              <span className="font-mono font-semibold text-foreground">
                {selectedInvoice?.invoice_number}
              </span>
              .
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleRecordPayment} className="space-y-4 py-2">
            {selectedInvoice && (() => {
              const cur: "USD" | "TZS" = (selectedInvoice.currency || "TZS").toUpperCase() === "USD" ? "USD" : "TZS";
              const total = Number(selectedInvoice.total_amount) || 0;
              const paid = Number(selectedInvoice.paid_amount || 0);
              const remaining = Math.max(total - paid, 0);
              const payPlan = parsePaymentTerms(resolveInvoicePaymentTerms(selectedInvoice), {
                totalAmount: total,
                currency: cur,
                startDate: selectedInvoice.issued_at,
              });
              const remainingAdvance = Math.max(payPlan.advanceAmount - paid, 0);

              return (
                <div className="rounded-lg border border-primary/20 bg-primary/5 p-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-foreground">{payPlan.rawTerms}</span>
                    <Badge variant="outline" className="text-[10px] font-mono text-primary border-primary/30">
                      {payPlan.shortBadge}
                    </Badge>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    {formatPaymentScheduleSummary(payPlan, cur)}
                  </p>
                  {payPlan.model === "split" && remaining > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1 border-t border-border/60">
                      {remainingAdvance > 0 && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-6 text-[11px] px-2 border-emerald-500/40 text-emerald-700 dark:text-emerald-400"
                          onClick={() => setPayAmount(String(remainingAdvance))}
                        >
                          Fill {payPlan.advancePercent}% Advance ({formatTermAmount(remainingAdvance, cur)})
                        </Button>
                      )}
                      {payPlan.balanceAmount > 0 && payPlan.balanceAmount <= remaining && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-6 text-[11px] px-2 border-amber-500/40 text-amber-700 dark:text-amber-400"
                          onClick={() => setPayAmount(String(payPlan.balanceAmount))}
                        >
                          Fill {payPlan.balancePercent}% Balance ({formatTermAmount(payPlan.balanceAmount, cur)})
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-6 text-[11px] px-2"
                        onClick={() => setPayAmount(String(remaining))}
                      >
                        Full Balance ({formatTermAmount(remaining, cur)})
                      </Button>
                    </div>
                  )}
                </div>
              );
            })()}

            <div>
              <Label htmlFor="payAmount" className="text-xs font-medium">Payment Amount ({selectedInvoice?.currency || "TZS"}) *</Label>
              <Input
                id="payAmount"
                type="number"
                required
                min="1"
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
              />
            </div>

            <div>
              <Label htmlFor="payMethod" className="text-xs font-medium">Payment Method *</Label>
              <Select value={payMethod} onValueChange={setPayMethod}>
                <SelectTrigger id="payMethod">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="bank_transfer">Bank Wire / EFT / TISS</SelectItem>
                  <SelectItem value="mobile_money">Mobile Money (M-Pesa / Tigo / Airtel)</SelectItem>
                  <SelectItem value="cheque">Cheque</SelectItem>
                  <SelectItem value="cash">Cash Receipt</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div>
              <Label htmlFor="payRef" className="text-xs font-medium">Reference / Transaction Number</Label>
              <Input
                id="payRef"
                placeholder="e.g. FT234898394 or Cheque #0045"
                value={payRef}
                onChange={(e) => setPayRef(e.target.value)}
              />
            </div>

            <DialogFooter className="gap-2 sm:gap-0 pt-2">
              <Button type="button" variant="outline" onClick={() => setPaymentModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={submittingPayment}>
                {submittingPayment ? "Recording..." : "Confirm Payment"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Consolidated Multi-Trip Invoice Modal */}
      <ConsolidatedInvoiceModal
        open={consolidatedModalOpen}
        onOpenChange={setConsolidatedModalOpen}
        availableTrips={availableTrips}
        existingInvoices={invoices}
        onInvoiceCreated={loadData}
        preselectedClient={consolidatedClient}
        preselectedTripIds={consolidatedTripIds}
      />

      {/* Printable Invoice Modal */}
      {printInvoice && (() => {
        const isLogistix = isLogistixwareAccount(organisation);
        const companyContact = resolveCompanyContactDetails(organisation);
        const isConsolidated =
          printInvoice.notes?.includes("[CONSOLIDATED_TRIPS:") ||
          (printInvoice.items && printInvoice.items.length > 1);
        const cleanNotes = (printInvoice.notes || "")
          .replace(/\[CONSOLIDATED_TRIPS:[^\]]+\]/g, "")
          .trim();
        const printTermsStr = resolveInvoicePaymentTerms(printInvoice);
        const printCur: "USD" | "TZS" = (printInvoice.currency || "TZS").toUpperCase() === "USD" ? "USD" : "TZS";
        const printPlan = parsePaymentTerms(printTermsStr, {
          totalAmount: Number(printInvoice.total_amount) || 0,
          currency: printCur,
          startDate: printInvoice.issued_at,
        });

        return (
          <Dialog open={!!printInvoice} onOpenChange={() => setPrintInvoice(null)}>
            <DialogContent className="sm:max-w-4xl max-h-[92vh] overflow-y-auto p-4 sm:p-6">
              {/* Isolated Print CSS: When printing, hides EVERYTHING except #printable-invoice */}
              <style>{`
                @media print {
                  body * {
                    visibility: hidden !important;
                  }
                  #printable-invoice,
                  #printable-invoice * {
                    visibility: visible !important;
                  }
                  #printable-invoice {
                    position: fixed !important;
                    left: 0 !important;
                    top: 0 !important;
                    width: 100vw !important;
                    max-width: 100% !important;
                    height: auto !important;
                    margin: 0 !important;
                    padding: 10mm 14mm !important;
                    box-shadow: none !important;
                    border: none !important;
                    background: white !important;
                    color: #0f172a !important;
                    z-index: 9999999 !important;
                  }
                  @page {
                    size: A4 portrait;
                    margin: 6mm;
                  }
                }
              `}</style>

              <div id="printable-invoice" className="p-6 md:p-8 space-y-6 bg-white text-slate-900 rounded-xl border border-slate-200 shadow-sm print:border-none print:shadow-none print:p-0">
                {/* Header */}
                <div className="flex justify-between items-start border-b-2 border-slate-900 pb-5">
                  <div className="max-w-[55%]">
                    {isLogistix ? (
                      <div className="space-y-2">
                        {organisation?.logo_url ? (
                          <img
                            src={organisation.logo_url}
                            alt="LOGISTIXWARE"
                            crossOrigin="anonymous"
                            className="h-16 w-auto max-w-[240px] object-contain"
                          />
                        ) : (
                          <div className="h-12 px-3 rounded-lg bg-slate-950 text-white font-black text-xl tracking-tight flex items-center">
                            LOGISTIXWARE
                          </div>
                        )}
                        <div className="text-[11px] text-slate-500 leading-snug space-y-0.5">
                          <div className="flex items-start gap-1.5 font-medium text-slate-600">
                            <MapPin className="h-3 w-3 text-slate-400 shrink-0 mt-0.5" />
                            <span>{companyContact.address}</span>
                          </div>
                          <div className="flex items-center gap-2.5 text-[10px] text-slate-500 pt-0.5 flex-wrap">
                            {companyContact.phone && (
                              <span>Tel: <strong className="text-slate-700">{companyContact.phone}</strong></span>
                            )}
                            {companyContact.email && (
                              <>
                                {companyContact.phone && <span>·</span>}
                                <span>Email: <strong className="text-slate-700">{companyContact.email}</strong></span>
                              </>
                            )}
                            {(organisation as any)?.tin_number && (
                              <>
                                <span>·</span>
                                <span>TIN: <strong className="font-mono text-slate-700">{(organisation as any).tin_number}</strong></span>
                              </>
                            )}
                            {(organisation as any)?.vrn_number && (
                              <>
                                <span>·</span>
                                <span>VRN: <strong className="font-mono text-slate-700">{(organisation as any).vrn_number}</strong></span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center gap-3">
                        {organisation?.logo_url ? (
                          <img
                            src={organisation.logo_url}
                            alt={organisation?.name || "Company Logo"}
                            crossOrigin="anonymous"
                            className="h-14 w-auto max-w-[170px] object-contain rounded"
                          />
                        ) : (
                          <div className="h-12 w-12 rounded-lg bg-primary/10 border border-primary/20 flex items-center justify-center text-primary font-bold text-xl">
                            {(organisation?.name || "MC").substring(0, 2).toUpperCase()}
                          </div>
                        )}
                        <div>
                          <h2 className="text-2xl font-bold tracking-tight text-gray-900">
                            {organisation?.name || "MachineCare Fleet Hub"}
                          </h2>
                          <p className="text-xs text-gray-500">Commercial Freight &amp; Fleet Operations</p>
                          {organisation?.email && <p className="text-[11px] text-gray-400">{organisation.email}</p>}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="text-right flex flex-col items-end space-y-1.5">
                    <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-950 text-white text-[9.5px] font-black uppercase tracking-wider shadow-xs">
                      {isConsolidated
                        ? "CONSOLIDATED FREIGHT INVOICE"
                        : "COMMERCIAL FREIGHT TAX INVOICE"}
                    </div>
                    <span className="text-2xl font-black font-mono text-slate-950 tracking-tight">
                      {printInvoice.invoice_number}
                    </span>
                    <RealisticBarcode code={printInvoice.invoice_number} />
                    <div className="flex items-center gap-3 text-[11px] text-slate-500 pt-1">
                      <span>
                        Issued: <strong className="text-slate-800">{formatDate(printInvoice.issued_at)}</strong>
                      </span>
                      <span>·</span>
                      <span>
                        Due Date: <strong className="text-rose-600 font-bold">{formatDate(printInvoice.due_date)}</strong>
                      </span>
                    </div>
                  </div>
                </div>

                {/* Bill To & Dispatch Reference */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1.5">
                    <span className="font-bold uppercase tracking-wider text-slate-400 text-[10px] block">
                      Billed To / Consignee
                    </span>
                    {(() => {
                      const matchedCust = getRegisteredCustomers(organisation).find(
                        (c) =>
                          c.name.trim().toLowerCase() ===
                          String(printInvoice.client_name || "").trim().toLowerCase()
                      );
                      const displayEmail = printInvoice.client_email || matchedCust?.email;
                      const displayPhone = printInvoice.client_phone || matchedCust?.phone;
                      const cityCountry = [matchedCust?.city, matchedCust?.country]
                        .filter(Boolean)
                        .join(", ");
                      return (
                        <>
                          <p className="text-base font-bold text-slate-950">{printInvoice.client_name}</p>
                          {matchedCust?.address && (
                            <p className="text-[11px] text-slate-600 flex items-start gap-1.5">
                              <MapPin className="h-3 w-3 text-slate-400 shrink-0 mt-0.5" />
                              <span>
                                {matchedCust.address}
                                {cityCountry ? ` · ${cityCountry}` : ""}
                              </span>
                            </p>
                          )}
                          {!matchedCust?.address && cityCountry && (
                            <p className="text-[11px] text-slate-600 flex items-center gap-1.5">
                              <MapPin className="h-3 w-3 text-slate-400 shrink-0" />
                              <span>{cityCountry}</span>
                            </p>
                          )}
                          {matchedCust?.contactDetails && (
                            <p className="text-[11px] text-slate-600">
                              Attn: <strong className="text-slate-700">{matchedCust.contactDetails}</strong>
                            </p>
                          )}
                          {(matchedCust?.tin || matchedCust?.vrn) && (
                            <p className="text-[10.5px] font-mono text-slate-600">
                              {matchedCust?.tin ? `TIN: ${matchedCust.tin}` : ""}
                              {matchedCust?.tin && matchedCust?.vrn ? " · " : ""}
                              {matchedCust?.vrn ? `VRN: ${matchedCust.vrn}` : ""}
                            </p>
                          )}
                          {displayEmail && (
                            <p className="text-slate-600 flex items-center gap-1.5">
                              <Mail className="h-3 w-3 text-slate-400 shrink-0" />
                              {displayEmail}
                            </p>
                          )}
                          {displayPhone && (
                            <p className="text-slate-600 flex items-center gap-1.5">
                              <Phone className="h-3 w-3 text-slate-400 shrink-0" />
                              {displayPhone}
                            </p>
                          )}
                        </>
                      );
                    })()}
                    <div className="text-[10px] text-slate-500 pt-1 border-t border-slate-200/60 mt-2">
                      Commercial Account · Payment Terms: <strong className="text-slate-700">{printPlan.rawTerms}</strong>
                    </div>
                  </div>

                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1.5 text-right">
                    <span className="font-bold uppercase tracking-wider text-slate-400 text-[10px] block">
                      Operational Dispatch Reference
                    </span>
                    {isConsolidated ? (
                      <>
                        <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-primary/10 text-primary font-bold text-xs">
                          <Layers className="h-3.5 w-3.5" /> Multi-Trip Consignment Schedule
                        </div>
                        <p className="text-xs text-slate-600 mt-1">
                          Consolidated commercial freight master invoice covering{" "}
                          <strong>{printInvoice.items?.length || 0}</strong> trips.
                        </p>
                      </>
                    ) : (
                      <>
                        {printInvoice.machine && (
                          <p className="text-sm font-semibold text-slate-900 mt-1">
                            Vehicle Plate: <span className="font-mono font-bold">{printInvoice.machine.plate_number || printInvoice.machine.name}</span>
                          </p>
                        )}
                        {printInvoice.trip && (
                          <p className="text-xs text-slate-600">
                            Route: <strong>{printInvoice.trip.origin || "Origin"}</strong> ➔ <strong>{printInvoice.trip.destination || "Destination"}</strong>
                          </p>
                        )}
                      </>
                    )}
                    <div className="text-[10px] text-slate-500 pt-1 border-t border-slate-200/60 mt-2">
                      Billing Currency: <strong className="font-mono text-slate-800">{printInvoice.currency || "TZS"}</strong> · Official Commercial Settlement
                    </div>
                  </div>
                </div>

                {/* Items Table */}
                <div className="overflow-hidden rounded-xl border border-slate-200 shadow-2xs">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-900 text-white uppercase text-[10px] tracking-wider font-bold">
                      <tr>
                        <th className="p-3 w-10 text-center text-slate-400">#</th>
                        <th className="p-3">Freight Consignment Description &amp; Waybill Schedule</th>
                        <th className="p-3 text-center w-14">Qty</th>
                        <th className="p-3 text-right w-32">Rate ({printInvoice.currency || "TZS"})</th>
                        <th className="p-3 text-right w-36">Total Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 bg-white">
                      {(printInvoice.items || []).map((it, i) => (
                        <tr key={i} className={i % 2 === 1 ? "bg-slate-50/50" : ""}>
                          <td className="p-3 text-center font-mono text-slate-400 text-[11px] align-top">{i + 1}</td>
                          <td className="p-3 align-top">
                            {renderInvoiceItemDescription(it.description)}
                          </td>
                          <td className="p-3 text-center font-mono text-slate-700 align-top">{it.quantity}</td>
                          <td className="p-3 text-right font-mono text-slate-700 align-top">
                            {formatMoney(it.unit_price, printInvoice.currency)}
                          </td>
                          <td className="p-3 text-right font-mono font-bold text-slate-950 align-top">
                            {formatMoney(it.total_amount, printInvoice.currency)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Totals Breakdown */}
                <div className="flex justify-end text-xs">
                  <div className="w-80 space-y-2 rounded-xl bg-slate-50 p-4 border border-slate-200/80">
                    <div className="flex justify-between text-slate-600">
                      <span>Freight Subtotal:</span>
                      <span className="font-mono font-semibold text-slate-900">
                        {formatMoney(printInvoice.subtotal, printInvoice.currency)}
                      </span>
                    </div>
                    {printInvoice.tax_amount > 0 ? (
                      <div className="flex justify-between text-slate-600">
                        <span>VAT ({printInvoice.tax_rate_percent}%):</span>
                        <span className="font-mono font-semibold text-slate-900">
                          {formatMoney(printInvoice.tax_amount, printInvoice.currency)}
                        </span>
                      </div>
                    ) : (
                      <div className="flex justify-between text-slate-500 text-[11px]">
                        <span>VAT (0% Cross-Border Transit Exempt):</span>
                        <span className="font-mono font-semibold">0</span>
                      </div>
                    )}
                    {printInvoice.discount_amount > 0 && (
                      <div className="flex justify-between text-rose-600">
                        <span>Discount Applied:</span>
                        <span className="font-mono font-semibold">
                          -{formatMoney(printInvoice.discount_amount, printInvoice.currency)}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between items-center text-sm font-black text-slate-950 border-t-2 border-slate-900 pt-2">
                      <span>Total Invoice Due:</span>
                      <span className="font-mono text-base">
                        {formatMoney(printInvoice.total_amount, printInvoice.currency)}
                      </span>
                    </div>
                    {(printInvoice.paid_amount || 0) > 0 && (
                      <div className="flex justify-between text-emerald-600 pt-1 border-t border-slate-200">
                        <span>Paid to Date:</span>
                        <span className="font-mono font-semibold">
                          {formatMoney(printInvoice.paid_amount, printInvoice.currency)}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between font-bold text-slate-900 pt-1 border-t border-slate-200">
                      <span>Outstanding Balance:</span>
                      <span className="font-mono font-black text-amber-700">
                        {formatMoney(
                          Math.max(printInvoice.total_amount - (printInvoice.paid_amount || 0), 0),
                          printInvoice.currency
                        )}
                      </span>
                    </div>
                    {printPlan.model === "split" && printPlan.totalAmount > 0 && (
                      <div className="pt-1.5 mt-1 border-t border-slate-200 space-y-0.5 text-[10.5px] text-slate-600">
                        <div className="flex justify-between">
                          <span>Advance ({printPlan.advancePercent}%):</span>
                          <span className="font-mono font-semibold text-emerald-700">
                            {formatTermAmount(printPlan.advanceAmount, printCur)}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span>Balance ({printPlan.balancePercent}% · {printPlan.balanceMilestone}):</span>
                          <span className="font-mono font-semibold text-slate-900">
                            {formatTermAmount(printPlan.balanceAmount, printCur)}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Official Settlement & Bank Wire Details (CRDB Bank & Lipa Namba) */}
                <div className="border-t pt-3 grid grid-cols-1 md:grid-cols-2 gap-3 text-xs bg-slate-50 p-3 rounded-lg border border-slate-200">
                  <div>
                    <span className="font-bold uppercase tracking-wider text-slate-700 block mb-1">
                      Official Settlement &amp; Commercial Wire Accounts
                    </span>
                    <p className="text-slate-600">
                      <span className="font-semibold text-slate-900">Beneficiary:</span>{" "}
                      {bankSettings?.accountName || organisation?.name || "Company Settlement Account"}
                    </p>
                    <p className="text-slate-600">
                      <span className="font-semibold text-slate-900">Primary Bank:</span>{" "}
                      {bankSettings?.bankName || "Not configured — set in Bank & Settlement Settings"}
                    </p>
                    {(bankSettings?.branch || bankSettings?.swiftCode) && (
                      <p className="text-slate-600">
                        <span className="font-semibold text-slate-900">Branch:</span>{" "}
                        {bankSettings?.branch || "—"}
                        {bankSettings?.swiftCode ? ` · SWIFT: ${bankSettings.swiftCode}` : ""}
                      </p>
                    )}
                  </div>
                  <div>
                    <span className="font-bold uppercase tracking-wider text-slate-700 block mb-1">
                      Direct Account Numbers
                    </span>
                    <p className="text-slate-600">
                      <span className="font-semibold text-slate-900">TZS Account:</span>{" "}
                      <span className="font-mono">{bankSettings?.accountNumberTzs || "Not configured"}</span>
                    </p>
                    <p className="text-slate-600">
                      <span className="font-semibold text-slate-900">USD Account:</span>{" "}
                      <span className="font-mono">{bankSettings?.accountNumberUsd || "Not configured"}</span>
                    </p>
                    {(bankSettings?.mobileMoneyNumber || bankSettings?.lipaNumber) && (
                      <p className="text-slate-600">
                        <span className="font-semibold text-slate-900">Merchant / Lipa Namba:</span>{" "}
                        <span className="font-mono font-bold text-slate-900">
                          {bankSettings?.mobileMoneyNumber
                            ? `${bankSettings.mobileMoneyNumber}${bankSettings?.mobileMoneyName ? ` (${bankSettings.mobileMoneyName})` : ""}`
                            : bankSettings.lipaNumber}
                        </span>
                      </p>
                    )}
                  </div>
                </div>

                {cleanNotes && (
                  <div className="border-t pt-3 text-xs text-slate-500">
                    <span className="font-bold text-slate-700">Remarks / Instructions:</span>
                    <p className="mt-1 whitespace-pre-line">{cleanNotes}</p>
                  </div>
                )}

                {/* Carrier Dispatch & Consignee Receiving Stamps (Corporate Standard) */}
                <div className="grid grid-cols-2 gap-6 pt-2 text-xs border-t border-slate-200">
                  <div className="border border-slate-200 rounded-xl p-3.5 bg-slate-50/50 space-y-2">
                    <div className="flex items-center justify-between text-[9px] font-black uppercase tracking-wider text-slate-500">
                      <span>01. Carrier Dispatch &amp; Authorization</span>
                      <span className="text-primary font-bold">OFFICIAL STAMP</span>
                    </div>
                    <div className="h-10 border-b border-dashed border-slate-300 flex items-end pb-1">
                      <span className="text-[10px] text-slate-400 italic font-serif">
                        Authorized Finance &amp; Fleet Operations Officer
                      </span>
                    </div>
                    <div className="flex justify-between items-baseline text-[9px] text-slate-500">
                      <span className="font-bold text-slate-800">{organisation?.name || "MachineCare Fleet"}</span>
                      <span className="font-mono">Date: {formatDate(printInvoice.issued_at)}</span>
                    </div>
                  </div>

                  <div className="border border-slate-200 rounded-xl p-3.5 bg-slate-50/50 space-y-2">
                    <div className="flex items-center justify-between text-[9px] font-black uppercase tracking-wider text-slate-500">
                      <span>02. Consignee / Client Acceptance</span>
                      <span className="text-slate-400 font-bold">CLIENT SIGN-OFF</span>
                    </div>
                    <div className="h-10 border-b border-dashed border-slate-300 flex items-end pb-1">
                      <span className="text-[10px] text-slate-400 italic font-serif">
                        Accounts Payable &amp; Receiving Officer
                      </span>
                    </div>
                    <div className="flex justify-between items-baseline text-[9px] text-slate-500">
                      <span className="font-bold text-slate-800 truncate max-w-[150px]">{printInvoice.client_name}</span>
                      <span className="font-mono">Date: __________________</span>
                    </div>
                  </div>
                </div>

                <div className="text-center text-[10px] text-slate-400 pt-3 border-t border-slate-100">
                  Thank you for your business. Generated electronically by MachineCare Enterprise Fleet Operations System.
                </div>
              </div>

              <DialogFooter className="gap-2 pt-2 print:hidden">
                <Button variant="outline" onClick={() => setPrintInvoice(null)}>
                  Close
                </Button>
                <Button
                  onClick={() => {
                    printDomElementCleanly(document.getElementById("printable-invoice"), {
                      title: `Invoice ${printInvoice.invoice_number} - ${printInvoice.client_name}`,
                      orientation: "portrait",
                    });
                  }}
                  className="gap-1.5 shadow-xs"
                >
                  <Printer className="h-4 w-4" />
                  Print / Save PDF
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        );
      })()}
    </div>
  );
}
