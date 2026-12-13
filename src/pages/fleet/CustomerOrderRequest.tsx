import { useEffect, useState, useMemo, useCallback } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { PageLoader, EmptyState } from "@/components/PageLoader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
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
import {
  ClipboardList,
  Plus,
  Search,
  Truck,
  User,
  Phone,
  CreditCard,
  BookOpen,
  FileDown,
  Printer,
  Edit2,
  Trash2,
  CheckCircle2,
  Clock,
  Sparkles,
  Building2,
  AlertCircle,
  Lock,
} from "lucide-react";
import { toast } from "sonner";
import { formatDate } from "@/lib/format";
import {
  getRegisteredCustomers,
  isLogistixwareAccount,
  type RegisteredCustomer,
} from "@/services/customerService";
import {
  parseMachine,
  type FleetVehicle,
  type FleetDriver,
} from "@/lib/fleet-metadata";
import {
  listCustomerOrderRequests,
  createCustomerOrderRequest,
  updateCustomerOrderRequest,
  deleteCustomerOrderRequest,
  loadRegisteredDriversForOrder,
  extractDriverOrderAutofill,
  generateNextOrderNumber,
  type CustomerOrderRequest,
  type CustomerOrderStatus,
} from "@/services/customerOrderRequestService";
import { CustomerOrderPdfDialog } from "@/components/fleet/CustomerOrderPdfDialog";

export default function CustomerOrderRequestPage() {
  const { organisation, profile } = useAuth();
  const orgId = organisation?.id;
  const isLogistix = isLogistixwareAccount(organisation);

  const [loading, setLoading] = useState(true);
  const [orders, setOrders] = useState<CustomerOrderRequest[]>([]);
  const [trucks, setTrucks] = useState<FleetVehicle[]>([]);
  const [trailers, setTrailers] = useState<FleetVehicle[]>([]);
  const [drivers, setDrivers] = useState<FleetDriver[]>([]);
  const [customers, setCustomers] = useState<RegisteredCustomer[]>([]);

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");

  // Create / Edit Modal state
  const [formOpen, setFormOpen] = useState(false);
  const [editingOrder, setEditingOrder] = useState<CustomerOrderRequest | null>(null);
  const [saving, setSaving] = useState(false);

  const [orderNumber, setOrderNumber] = useState("");
  const [orderDate, setOrderDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [clientName, setClientName] = useState("");
  const [truckId, setTruckId] = useState<string>("");
  const [truckNumber, setTruckNumber] = useState("");
  const [trailerId, setTrailerId] = useState<string>("");
  const [trailerNumber, setTrailerNumber] = useState("");
  const [driverId, setDriverId] = useState<string>("");
  const [driverFullName, setDriverFullName] = useState("");
  const [driverLicense, setDriverLicense] = useState("");
  const [driverPassport, setDriverPassport] = useState("");
  const [driverPhone, setDriverPhone] = useState("");
  const [driverAutofilled, setDriverAutofilled] = useState(false);
  const [origin, setOrigin] = useState("");
  const [destination, setDestination] = useState("");
  const [cargoDescription, setCargoDescription] = useState("");
  const [notes, setNotes] = useState("");
  const [status, setStatus] = useState<CustomerOrderStatus>("pending");

  // PDF & Print Preview Dialog
  const [previewOrder, setPreviewOrder] = useState<CustomerOrderRequest | null>(null);
  const [pdfOpen, setPdfOpen] = useState(false);

  const loadAll = useCallback(async () => {
    if (!orgId) return;
    setLoading(true);
    try {
      const [orderRows, driverRows, machinesRes] = await Promise.all([
        listCustomerOrderRequests(orgId),
        loadRegisteredDriversForOrder(orgId),
        (supabase as any)
          .from("machines")
          .select("*")
          .eq("organisation_id", orgId)
          .order("name", { ascending: true }),
      ]);

      const parsedVehicles: FleetVehicle[] = (machinesRes.data || []).map((m: any, idx: number) =>
        parseMachine(m, idx)
      );

      setOrders(orderRows);
      setDrivers(driverRows);
      setTrucks(parsedVehicles.filter((v) => !v.is_trailer));
      setTrailers(parsedVehicles.filter((v) => v.is_trailer));
      setCustomers(getRegisteredCustomers(organisation));
    } catch (err: any) {
      console.error("Failed to load customer order requests:", err);
      toast.error(err?.message || "Failed to load Customer Order Requests");
    } finally {
      setLoading(false);
    }
  }, [orgId, organisation]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    const refreshCust = () => setCustomers(getRegisteredCustomers(organisation));
    window.addEventListener("mc_customers_updated", refreshCust);
    window.addEventListener("mc_org_data_synced", refreshCust);
    return () => {
      window.removeEventListener("mc_customers_updated", refreshCust);
      window.removeEventListener("mc_org_data_synced", refreshCust);
    };
  }, [organisation]);

  const resetForm = (existingOrders: CustomerOrderRequest[] = orders) => {
    const today = new Date().toISOString().slice(0, 10);
    setEditingOrder(null);
    setOrderNumber(generateNextOrderNumber(existingOrders, today));
    setOrderDate(today);
    setClientName("");
    setTruckId("");
    setTruckNumber("");
    setTrailerId("");
    setTrailerNumber("");
    setDriverId("");
    setDriverFullName("");
    setDriverLicense("");
    setDriverPassport("");
    setDriverPhone("");
    setDriverAutofilled(false);
    setOrigin("");
    setDestination("");
    setCargoDescription("");
    setNotes("");
    setStatus("pending");
  };

  const handleOpenNew = () => {
    resetForm(orders);
    setFormOpen(true);
  };

  const handleOpenEdit = (order: CustomerOrderRequest) => {
    setEditingOrder(order);
    setOrderNumber(order.order_number);
    setOrderDate(order.order_date);
    setClientName(order.client_name);
    setTruckId(order.truck_id || "");
    setTruckNumber(order.truck_number);
    setTrailerId(order.trailer_id || "");
    setTrailerNumber(order.trailer_number || "");
    setDriverId(order.driver_id || "");
    setDriverFullName(order.driver_full_name);
    setDriverLicense(order.driver_license_number || "");
    setDriverPassport(order.driver_passport || "");
    setDriverPhone(order.driver_phone || "");
    setDriverAutofilled(Boolean(order.driver_id));
    setOrigin(order.origin || "");
    setDestination(order.destination || "");
    setCargoDescription(order.cargo_description || "");
    setNotes(order.notes || "");
    setStatus(order.status);
    setFormOpen(true);
  };

  const handlePickClient = (selectedName: string) => {
    setClientName(selectedName);
    const match = customers.find((c) => c.name.toLowerCase() === selectedName.toLowerCase());
    if (match && !cargoDescription) {
      setCargoDescription(match.defaultCargo || "");
    }
  };

  const handlePickTruck = (selectedId: string) => {
    if (selectedId === "manual") {
      setTruckId("");
      return;
    }
    const found = trucks.find((t) => t.id === selectedId);
    if (!found) return;
    setTruckId(found.id);
    setTruckNumber(found.plate_number || found.name);

    // Auto-fill linked trailer if registered on this truck
    if (found.linked_trailer_id || found.linked_trailer_plate) {
      const linkedTr = trailers.find(
        (tr) =>
          (found.linked_trailer_id && tr.id === found.linked_trailer_id) ||
          (found.linked_trailer_plate &&
            (tr.plate_number || "").toLowerCase() === found.linked_trailer_plate.toLowerCase())
      );
      setTrailerId(linkedTr?.id || found.linked_trailer_id || "");
      setTrailerNumber(linkedTr?.plate_number || found.linked_trailer_plate || "");
    }

    // If a driver in Driver Management is assigned to this truck and no driver picked yet, auto-fill driver too!
    if (!driverId) {
      const plateUpper = (found.plate_number || found.name || "").trim().toUpperCase();
      const matchedDriver = drivers.find(
        (d) => d.assigned_vehicle && d.assigned_vehicle.trim().toUpperCase() === plateUpper
      );
      if (matchedDriver) {
        applyDriverSelection(matchedDriver);
      }
    }
  };

  const handlePickTrailer = (selectedId: string) => {
    if (selectedId === "none") {
      setTrailerId("");
      setTrailerNumber("");
      return;
    }
    const found = trailers.find((t) => t.id === selectedId);
    if (!found) return;
    setTrailerId(found.id);
    setTrailerNumber(found.plate_number || found.name);
  };

  const applyDriverSelection = (driver: FleetDriver) => {
    const filled = extractDriverOrderAutofill(driver);
    setDriverId(filled.driver_id || "");
    setDriverFullName(filled.driver_full_name);
    setDriverLicense(filled.driver_license_number);
    setDriverPassport(filled.driver_passport);
    setDriverPhone(filled.driver_phone);
    setDriverAutofilled(true);
  };

  const handlePickDriver = (selectedDriverId: string) => {
    if (selectedDriverId === "manual") {
      setDriverId("");
      setDriverAutofilled(false);
      return;
    }
    const found = drivers.find((d) => d.id === selectedDriverId);
    if (!found) return;
    applyDriverSelection(found);
    toast.success(`Auto-filled details for ${found.full_name} from Driver Management`);
  };

  const handleSave = async (openPdfAfter = false) => {
    if (!orgId) return;
    if (!clientName.trim()) {
      toast.error("Please enter or select the Client Name.");
      return;
    }
    if (!truckNumber.trim()) {
      toast.error("Please enter or select the Truck Number.");
      return;
    }
    if (!driverFullName.trim()) {
      toast.error("Please select a Driver or enter the Driver Full Name.");
      return;
    }

    setSaving(true);
    try {
      let saved: CustomerOrderRequest;
      if (editingOrder) {
        saved = await updateCustomerOrderRequest(editingOrder.id, {
          order_number: orderNumber,
          order_date: orderDate,
          client_name: clientName,
          truck_id: truckId || null,
          truck_number: truckNumber,
          trailer_id: trailerId || null,
          trailer_number: trailerNumber || null,
          driver_id: driverId || null,
          driver_full_name: driverFullName,
          driver_license_number: driverLicense || null,
          driver_passport: driverPassport || null,
          driver_phone: driverPhone || null,
          origin: origin || null,
          destination: destination || null,
          cargo_description: cargoDescription || null,
          notes: notes || null,
          status,
        });
        setOrders((prev) => prev.map((o) => (o.id === saved.id ? saved : o)));
        toast.success(`Updated Customer Order Request ${saved.order_number}`);
      } else {
        saved = await createCustomerOrderRequest({
          organisation_id: orgId,
          order_number: orderNumber,
          order_date: orderDate,
          client_name: clientName,
          truck_id: truckId || null,
          truck_number: truckNumber,
          trailer_id: trailerId || null,
          trailer_number: trailerNumber || null,
          driver_id: driverId || null,
          driver_full_name: driverFullName,
          driver_license_number: driverLicense || null,
          driver_passport: driverPassport || null,
          driver_phone: driverPhone || null,
          origin: origin || null,
          destination: destination || null,
          cargo_description: cargoDescription || null,
          notes: notes || null,
          status,
          created_by: profile?.id || null,
        });
        setOrders((prev) => [saved, ...prev]);
        toast.success(`Created Customer Order Request ${saved.order_number}`);
      }

      setFormOpen(false);
      if (openPdfAfter) {
        setPreviewOrder(saved);
        setPdfOpen(true);
      }
    } catch (err: any) {
      console.error("Failed to save Customer Order Request:", err);
      toast.error(err?.message || "Failed to save Customer Order Request");
    } finally {
      setSaving(false);
    }
  };

  const handleQuickStatus = async (order: CustomerOrderRequest, nextStatus: CustomerOrderStatus) => {
    try {
      const updated = await updateCustomerOrderRequest(order.id, { status: nextStatus });
      setOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
      toast.success(`Order ${order.order_number} marked as ${nextStatus}`);
    } catch (err: any) {
      toast.error(err?.message || "Failed to update status");
    }
  };

  const handleDelete = async (order: CustomerOrderRequest) => {
    if (!window.confirm(`Delete Customer Order Request ${order.order_number} (${order.client_name})?`)) {
      return;
    }
    try {
      await deleteCustomerOrderRequest(order.id);
      setOrders((prev) => prev.filter((o) => o.id !== order.id));
      toast.success(`Deleted order ${order.order_number}`);
    } catch (err: any) {
      toast.error(err?.message || "Failed to delete order");
    }
  };

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((o) => {
      if (statusFilter !== "all" && o.status !== statusFilter) return false;
      if (!q) return true;
      return (
        o.order_number.toLowerCase().includes(q) ||
        o.client_name.toLowerCase().includes(q) ||
        o.truck_number.toLowerCase().includes(q) ||
        (o.trailer_number || "").toLowerCase().includes(q) ||
        o.driver_full_name.toLowerCase().includes(q) ||
        (o.driver_license_number || "").toLowerCase().includes(q) ||
        (o.driver_passport || "").toLowerCase().includes(q) ||
        (o.driver_phone || "").toLowerCase().includes(q)
      );
    });
  }, [orders, search, statusFilter]);

  const kpis = useMemo(() => {
    return {
      total: orders.length,
      pending: orders.filter((o) => o.status === "pending").length,
      dispatched: orders.filter((o) => o.status === "dispatched").length,
      completed: orders.filter((o) => o.status === "completed").length,
    };
  }, [orders]);

  if (loading) return <PageLoader />;

  if (!isLogistix) {
    return (
      <div className="p-6 max-w-2xl mx-auto">
        <EmptyState
          icon={<Lock className="h-7 w-7 text-muted-foreground" />}
          title="Logistixware Special Feature"
          description="Customer Order Request is enabled exclusively for the Logistixware account."
        />
      </div>
    );
  }

  return (
    <div className="space-y-5 p-6 pb-12 animate-fade-in">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2.5">
            <ClipboardList className="h-6 w-6 text-primary" />
            Customer Order Request
            <Badge variant="secondary" className="text-[10px] font-semibold uppercase">
              Logistixware Fleet Ops
            </Badge>
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            Create client dispatch order requests with truck, trailer, and auto-filled driver KYC (full name, license, passport, phone) ready to print or download in PDF.
          </p>
        </div>

        <Button onClick={handleOpenNew} className="gap-1.5 font-semibold shadow-xs">
          <Plus className="h-4 w-4" />
          New Customer Order Request
        </Button>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="rounded-xl border border-border bg-card p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground uppercase">
            <span>Total Requests</span>
            <ClipboardList className="h-4 w-4 text-primary" />
          </div>
          <div className="mt-2 text-2xl font-bold font-mono text-foreground">{kpis.total}</div>
        </div>
        <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-semibold text-amber-700 dark:text-amber-300 uppercase">
            <span>Pending</span>
            <Clock className="h-4 w-4 text-amber-600" />
          </div>
          <div className="mt-2 text-2xl font-bold font-mono text-amber-700 dark:text-amber-300">{kpis.pending}</div>
        </div>
        <div className="rounded-xl border border-blue-500/20 bg-blue-500/5 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-semibold text-blue-700 dark:text-blue-300 uppercase">
            <span>Dispatched</span>
            <Truck className="h-4 w-4 text-blue-600" />
          </div>
          <div className="mt-2 text-2xl font-bold font-mono text-blue-700 dark:text-blue-300">{kpis.dispatched}</div>
        </div>
        <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-4 shadow-xs">
          <div className="flex items-center justify-between text-xs font-semibold text-emerald-700 dark:text-emerald-300 uppercase">
            <span>Completed</span>
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 text-2xl font-bold font-mono text-emerald-700 dark:text-emerald-300">{kpis.completed}</div>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[240px] max-w-md">
          <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search client, truck, trailer, driver, license, passport, phone..."
            className="pl-9 h-9 text-xs"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {[
            { key: "all", label: `All (${orders.length})` },
            { key: "pending", label: `Pending (${kpis.pending})` },
            { key: "dispatched", label: `Dispatched (${kpis.dispatched})` },
            { key: "completed", label: `Completed (${kpis.completed})` },
          ].map((pill) => (
            <button
              key={pill.key}
              type="button"
              onClick={() => setStatusFilter(pill.key)}
              className={`px-2.5 py-1 rounded-full border text-[11px] font-medium transition-colors ${
                statusFilter === pill.key
                  ? "bg-primary text-primary-foreground border-primary"
                  : "bg-card text-muted-foreground border-border hover:text-foreground"
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>
      </div>

      {/* Orders Table */}
      {filteredOrders.length === 0 ? (
        <EmptyState
          icon={<ClipboardList className="h-7 w-7 text-muted-foreground" />}
          title="No Customer Order Requests yet"
          description="Create your first Customer Order Request with client, truck, trailer, and auto-filled driver details ready for PDF download and printing."
          action={
            <Button onClick={handleOpenNew} className="gap-1.5">
              <Plus className="h-4 w-4" />
              Create Customer Order Request
            </Button>
          }
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-border bg-card shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-muted/40 text-muted-foreground uppercase text-[10.5px]">
                <tr>
                  <th className="py-3 px-4 font-semibold">Order Ref &amp; Date</th>
                  <th className="py-3 px-4 font-semibold">Client Name</th>
                  <th className="py-3 px-4 font-semibold">Truck &amp; Trailer</th>
                  <th className="py-3 px-4 font-semibold">Driver Full Name &amp; Contact</th>
                  <th className="py-3 px-4 font-semibold">License &amp; Passport</th>
                  <th className="py-3 px-4 font-semibold text-center">Status</th>
                  <th className="py-3 px-4 font-semibold text-right">PDF / Print &amp; Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredOrders.map((order) => (
                  <tr key={order.id} className="hover:bg-muted/20 align-top">
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <div className="font-mono font-bold text-primary">{order.order_number}</div>
                      <div className="text-[11px] text-muted-foreground mt-0.5">
                        {formatDate(order.order_date)}
                      </div>
                    </td>

                    <td className="py-3.5 px-4">
                      <div className="font-bold text-foreground flex items-center gap-1.5">
                        <Building2 className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                        <span>{order.client_name}</span>
                      </div>
                      {(order.origin || order.destination) && (
                        <div className="text-[11px] text-muted-foreground mt-0.5">
                          {order.origin || "Depot"} → {order.destination || "Site"}
                        </div>
                      )}
                      {order.cargo_description && (
                        <div className="text-[10.5px] text-muted-foreground truncate max-w-[200px]">
                          {order.cargo_description}
                        </div>
                      )}
                    </td>

                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <div className="font-mono font-bold text-foreground flex items-center gap-1">
                        <Truck className="h-3.5 w-3.5 text-primary" />
                        {order.truck_number}
                      </div>
                      <div className="text-[11px] text-muted-foreground font-mono mt-0.5">
                        Trailer: {order.trailer_number || "—"}
                      </div>
                    </td>

                    <td className="py-3.5 px-4">
                      <div className="font-semibold text-foreground flex items-center gap-1.5">
                        <User className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                        <span>{order.driver_full_name}</span>
                      </div>
                      <div className="text-[11px] text-muted-foreground font-mono flex items-center gap-1 mt-0.5">
                        <Phone className="h-3 w-3" />
                        {order.driver_phone || "No phone"}
                      </div>
                    </td>

                    <td className="py-3.5 px-4 whitespace-nowrap font-mono text-[11px]">
                      <div className="flex items-center gap-1 text-foreground">
                        <CreditCard className="h-3 w-3 text-muted-foreground" />
                        Lic: {order.driver_license_number || "—"}
                      </div>
                      <div className="flex items-center gap-1 text-muted-foreground mt-0.5">
                        <BookOpen className="h-3 w-3" />
                        Pass: {order.driver_passport || "—"}
                      </div>
                    </td>

                    <td className="py-3.5 px-4 text-center whitespace-nowrap">
                      <Select
                        value={order.status}
                        onValueChange={(v) => void handleQuickStatus(order, v as CustomerOrderStatus)}
                      >
                        <SelectTrigger className="h-7 w-[112px] text-[11px] font-semibold mx-auto">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="pending">Pending</SelectItem>
                          <SelectItem value="dispatched">Dispatched</SelectItem>
                          <SelectItem value="completed">Completed</SelectItem>
                          <SelectItem value="cancelled">Cancelled</SelectItem>
                        </SelectContent>
                      </Select>
                    </td>

                    <td className="py-3.5 px-4 text-right whitespace-nowrap">
                      <div className="flex items-center justify-end gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-[11px] gap-1 border-primary/40 text-primary hover:bg-primary/5"
                          onClick={() => {
                            setPreviewOrder(order);
                            setPdfOpen(true);
                          }}
                          title="Preview, Download PDF or Print"
                        >
                          <FileDown className="h-3.5 w-3.5" />
                          PDF / Print
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
                          onClick={() => handleOpenEdit(order)}
                          title="Edit Order Request"
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 w-7 p-0 text-rose-500 hover:text-rose-600 hover:bg-rose-500/10"
                          onClick={() => void handleDelete(order)}
                          title="Delete Order Request"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Create / Edit Customer Order Request Modal */}
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="max-w-2xl max-h-[92vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ClipboardList className="h-5 w-5 text-primary" />
              {editingOrder ? `Edit Customer Order Request (${editingOrder.order_number})` : "New Customer Order Request"}
            </DialogTitle>
            <DialogDescription>
              Pick a registered driver from Driver Management to automatically fill Full Name, License Number, Passport, and Phone Number.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            {/* Row 1: Order Ref, Date, Status */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <Label className="text-xs font-semibold">Order Reference #</Label>
                <Input
                  value={orderNumber}
                  onChange={(e) => setOrderNumber(e.target.value)}
                  className="mt-1 font-mono text-xs"
                />
              </div>
              <div>
                <Label className="text-xs font-semibold">Order Date</Label>
                <Input
                  type="date"
                  value={orderDate}
                  onChange={(e) => setOrderDate(e.target.value)}
                  className="mt-1 text-xs"
                />
              </div>
              <div>
                <Label className="text-xs font-semibold">Status</Label>
                <Select value={status} onValueChange={(v) => setStatus(v as CustomerOrderStatus)}>
                  <SelectTrigger className="mt-1 h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="pending">Pending</SelectItem>
                    <SelectItem value="dispatched">Dispatched</SelectItem>
                    <SelectItem value="completed">Completed</SelectItem>
                    <SelectItem value="cancelled">Cancelled</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* Client Name */}
            <div className="rounded-lg border border-border bg-muted/20 p-3.5 space-y-2.5">
              <Label className="text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-1.5">
                <Building2 className="h-3.5 w-3.5 text-primary" />
                Client Name *
              </Label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <Select
                  value={
                    customers.some((c) => c.name === clientName) ? clientName : "__custom__"
                  }
                  onValueChange={(v) => {
                    if (v !== "__custom__") handlePickClient(v);
                  }}
                >
                  <SelectTrigger className="h-9 text-xs bg-card">
                    <SelectValue placeholder="Pick Registered Client..." />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__custom__">— Type custom client name —</SelectItem>
                    {customers.map((c) => (
                      <SelectItem key={c.id} value={c.name}>
                        {c.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                <Input
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  placeholder="Enter or confirm Client Name"
                  className="h-9 text-xs bg-card"
                />
              </div>
            </div>

            {/* Truck Number & Trailer Number */}
            <div className="rounded-lg border border-border bg-muted/20 p-3.5 space-y-3">
              <div className="text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-1.5">
                <Truck className="h-3.5 w-3.5 text-primary" />
                Truck &amp; Trailer Assignment
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">Truck Number *</Label>
                  <Select value={truckId || "manual"} onValueChange={handlePickTruck}>
                    <SelectTrigger className="h-9 text-xs bg-card">
                      <SelectValue placeholder="Select Truck from Fleet..." />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="manual">— Enter Truck Number manually —</SelectItem>
                      {trucks.map((t) => (
                        <SelectItem key={t.id} value={t.id}>
                          {t.plate_number || t.name}
                          {t.linked_trailer_plate ? ` (Trailer: ${t.linked_trailer_plate})` : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Input
                    value={truckNumber}
                    onChange={(e) => setTruckNumber(e.target.value.toUpperCase())}
                    placeholder="e.g. T 482 DXK"
                    className="h-9 font-mono text-xs uppercase bg-card"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">Trailer Number</Label>
                  <Select value={trailerId || "none"} onValueChange={handlePickTrailer}>
                    <SelectTrigger className="h-9 text-xs bg-card">
                      <SelectValue placeholder="Select Trailer..." />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">— None / Enter manually —</SelectItem>
                      {trailers.map((tr) => (
                        <SelectItem key={tr.id} value={tr.id}>
                          {tr.plate_number || tr.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Input
                    value={trailerNumber}
                    onChange={(e) => setTrailerNumber(e.target.value.toUpperCase())}
                    placeholder="e.g. T 812 CQS (auto-fills if linked)"
                    className="h-9 font-mono text-xs uppercase bg-card"
                  />
                </div>
              </div>
            </div>

            {/* Driver Details (Auto-Filled from Driver Management) */}
            <div className="rounded-lg border border-primary/30 bg-primary/[0.03] p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-1.5">
                  <User className="h-3.5 w-3.5 text-primary" />
                  Driver Details (Linked to Driver Management)
                </div>
                {driverAutofilled && (
                  <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 text-[10px] gap-1">
                    <Sparkles className="h-3 w-3" />
                    Auto-filled from Driver Management
                  </Badge>
                )}
              </div>

              <div>
                <Label className="text-xs font-semibold">Pick Registered Driver</Label>
                <Select value={driverId || "manual"} onValueChange={handlePickDriver}>
                  <SelectTrigger className="mt-1 h-9 text-xs bg-card">
                    <SelectValue placeholder="Select a driver from Driver Management..." />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="manual">— Enter Driver Details manually —</SelectItem>
                    {drivers.map((d) => (
                      <SelectItem key={d.id} value={d.id}>
                        {d.full_name}
                        {d.phone ? ` · ${d.phone}` : ""}
                        {d.license_number ? ` · Lic: ${d.license_number}` : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <Label className="text-xs font-semibold">Driver Full Name *</Label>
                  <Input
                    value={driverFullName}
                    onChange={(e) => setDriverFullName(e.target.value)}
                    placeholder="Driver Full Name"
                    className="mt-1 h-9 text-xs bg-card"
                  />
                </div>
                <div>
                  <Label className="text-xs font-semibold">Driver Phone Number</Label>
                  <Input
                    value={driverPhone}
                    onChange={(e) => setDriverPhone(e.target.value)}
                    placeholder="+255 7..."
                    className="mt-1 h-9 font-mono text-xs bg-card"
                  />
                </div>
                <div>
                  <Label className="text-xs font-semibold">Driver License Number</Label>
                  <Input
                    value={driverLicense}
                    onChange={(e) => setDriverLicense(e.target.value)}
                    placeholder="License number"
                    className="mt-1 h-9 font-mono text-xs bg-card"
                  />
                </div>
                <div>
                  <Label className="text-xs font-semibold">Driver Passport</Label>
                  <Input
                    value={driverPassport}
                    onChange={(e) => setDriverPassport(e.target.value)}
                    placeholder="Passport number"
                    className="mt-1 h-9 font-mono text-xs bg-card"
                  />
                </div>
              </div>

              {driverAutofilled && (!driverLicense || !driverPassport || !driverPhone) && (
                <div className="flex items-start gap-1.5 text-[11px] text-amber-700 dark:text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-md px-2.5 py-1.5">
                  <AlertCircle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                  <span>
                    Some fields (
                    {[
                      !driverLicense && "License",
                      !driverPassport && "Passport",
                      !driverPhone && "Phone",
                    ]
                      .filter(Boolean)
                      .join(", ")}
                    ) are not yet saved on this driver&apos;s Driver Management profile — you can type them above for this order.
                  </span>
                </div>
              )}
            </div>

            {/* Optional Route, Cargo & Remarks */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <Label className="text-xs font-semibold">Origin (Optional)</Label>
                <Input
                  value={origin}
                  onChange={(e) => setOrigin(e.target.value)}
                  placeholder="e.g. Dar es Salaam Port"
                  className="mt-1 h-9 text-xs"
                />
              </div>
              <div>
                <Label className="text-xs font-semibold">Destination (Optional)</Label>
                <Input
                  value={destination}
                  onChange={(e) => setDestination(e.target.value)}
                  placeholder="e.g. Lusaka / Lubumbashi"
                  className="mt-1 h-9 text-xs"
                />
              </div>
              <div>
                <Label className="text-xs font-semibold">Cargo Description (Optional)</Label>
                <Input
                  value={cargoDescription}
                  onChange={(e) => setCargoDescription(e.target.value)}
                  placeholder="e.g. Container / Diesel / Beverages"
                  className="mt-1 h-9 text-xs"
                />
              </div>
            </div>

            <div>
              <Label className="text-xs font-semibold">Loading Instructions / Remarks (Optional)</Label>
              <Textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Special client loading instructions, gate pass notes..."
                className="mt-1 text-xs"
              />
            </div>
          </div>

          <DialogFooter className="gap-2 sm:gap-2">
            <Button variant="outline" onClick={() => setFormOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="outline"
              disabled={saving}
              onClick={() => void handleSave(true)}
              className="gap-1.5 border-primary/40 text-primary hover:bg-primary/5"
            >
              <Printer className="h-4 w-4" />
              Save &amp; PDF / Print
            </Button>
            <Button disabled={saving} onClick={() => void handleSave(false)}>
              {saving ? "Saving..." : editingOrder ? "Update Order Request" : "Save Order Request"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* PDF Download & Print Preview Dialog */}
      <CustomerOrderPdfDialog
        open={pdfOpen}
        onOpenChange={setPdfOpen}
        order={previewOrder}
        organisation={organisation}
      />
    </div>
  );
}
