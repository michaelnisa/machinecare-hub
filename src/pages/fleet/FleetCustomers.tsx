import { useEffect, useMemo, useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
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
import { EmptyState } from "@/components/PageLoader";
import { DataPaginationBar, usePagination } from "@/components/ui/data-pagination";
import { RegisterCustomerModal } from "@/components/fleet/RegisterCustomerModal";
import {
  getRegisteredCustomers,
  deleteCustomCustomer,
  type RegisteredCustomer,
} from "@/services/customerService";
import {
  Building2,
  Plus,
  Search,
  Pencil,
  Trash2,
  Eye,
  Phone,
  Mail,
  MapPin,
  Globe,
  FileText,
  Download,
  User,
  Fuel,
  ShieldCheck,
} from "lucide-react";
import { toast } from "sonner";

export default function FleetCustomers() {
  const { organisation } = useAuth();
  const [customers, setCustomers] = useState<RegisteredCustomer[]>([]);
  const [search, setSearch] = useState("");
  const [countryFilter, setCountryFilter] = useState<string>("all");

  const [modalOpen, setModalOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<RegisteredCustomer | null>(null);
  const [viewingCustomer, setViewingCustomer] = useState<RegisteredCustomer | null>(null);

  const loadCustomers = () => {
    try {
      const list = getRegisteredCustomers(organisation);
      setCustomers(Array.isArray(list) ? list : []);
    } catch {
      setCustomers([]);
    }
  };

  useEffect(() => {
    loadCustomers();
    const onUpdated = () => loadCustomers();
    window.addEventListener("mc_customers_updated", onUpdated);
    window.addEventListener("mc_org_data_synced", onUpdated);
    return () => {
      window.removeEventListener("mc_customers_updated", onUpdated);
      window.removeEventListener("mc_org_data_synced", onUpdated);
    };
  }, [organisation]);

  const countries = useMemo(() => {
    const set = new Set<string>();
    customers.forEach((c) => {
      if (c.country?.trim()) set.add(c.country.trim());
    });
    return Array.from(set).sort();
  }, [customers]);

  const filteredCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customers.filter((c) => {
      if (countryFilter !== "all" && (c.country || "").trim().toLowerCase() !== countryFilter.toLowerCase()) {
        return false;
      }
      if (!q) return true;
      return (
        (c.name || "").toLowerCase().includes(q) ||
        (c.shortName || "").toLowerCase().includes(q) ||
        (c.address || "").toLowerCase().includes(q) ||
        (c.contactDetails || "").toLowerCase().includes(q) ||
        (c.tin || "").toLowerCase().includes(q) ||
        (c.vrn || "").toLowerCase().includes(q) ||
        (c.phone || "").toLowerCase().includes(q) ||
        (c.email || "").toLowerCase().includes(q) ||
        (c.country || "").toLowerCase().includes(q) ||
        (c.city || "").toLowerCase().includes(q) ||
        (c.industryCategory || "").toLowerCase().includes(q)
      );
    });
  }, [customers, search, countryFilter]);

  const pagination = usePagination(filteredCustomers, 12);

  const kpis = useMemo(() => {
    const withTax = customers.filter((c) => Boolean(c.tin?.trim() || c.vrn?.trim())).length;
    const fuelCarriers = customers.filter((c) => c.isFuelCarrier).length;
    const uniqueCountries = new Set(customers.map((c) => (c.country || "Tanzania").trim()).filter(Boolean)).size;
    return {
      total: customers.length,
      withTax,
      fuelCarriers,
      uniqueCountries,
    };
  }, [customers]);

  const handleOpenCreate = () => {
    setEditingCustomer(null);
    setModalOpen(true);
  };

  const handleOpenEdit = (cust: RegisteredCustomer) => {
    setEditingCustomer(cust);
    setModalOpen(true);
  };

  const handleDelete = (cust: RegisteredCustomer) => {
    if (!cust.isCustom) {
      toast.info("Default account customers can be edited to update their profile, rather than deleted.");
      return;
    }
    if (!window.confirm(`Remove customer "${cust.name}" from the directory?`)) return;
    deleteCustomCustomer(cust.id);
    toast.success(`Customer "${cust.name}" removed.`);
    loadCustomers();
  };

  const handleExportCsv = () => {
    if (filteredCustomers.length === 0) {
      toast.info("No customers to export.");
      return;
    }
    const headers = [
      "Customer Name",
      "Address",
      "Contact Details",
      "TIN",
      "VRN",
      "Phone / Mobile",
      "Email",
      "Country",
      "City",
      "Industry Category",
      "Default Cargo",
      "Payment Terms",
    ];
    const rows = filteredCustomers.map((c) => [
      c.name,
      c.address || "",
      c.contactDetails || "",
      c.tin || "",
      c.vrn || "",
      c.phone || "",
      c.email || "",
      c.country || "",
      c.city || "",
      c.industryCategory || "",
      c.defaultCargo || "",
      c.defaultPaymentTerms || "",
    ]);
    const csv = [headers, ...rows]
      .map((r) => r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(","))
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const slug = (organisation?.name || "fleet")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "fleet";
    a.download = `${slug}-customers-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success("Exported Customer Directory CSV");
  };

  return (
    <div className="space-y-5 pb-12">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2.5">
            <Building2 className="h-6 w-6 text-primary" />
            Customers &amp; Commercial Client Directory
          </h1>
          <p className="text-xs sm:text-sm text-muted-foreground mt-0.5">
            Manage registered customers with full profiles (Address, Contact Details, TIN, VRN, Phone/Mobile, Email, Country &amp; City). Every customer added here appears automatically in Trips, Customer Order Requests, Waybills, and Invoices.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={handleExportCsv} className="gap-1.5 text-xs">
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </Button>
          <Button size="sm" onClick={handleOpenCreate} className="gap-1.5 text-xs font-semibold shadow-xs">
            <Plus className="h-4 w-4" />
            Create Customer
          </Button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            <span>Total Customers</span>
            <Building2 className="h-4 w-4 text-primary" />
          </div>
          <p className="mt-2 text-2xl font-bold text-foreground">{kpis.total}</p>
          <p className="text-[11px] text-muted-foreground mt-0.5">Synced across all fleet modules</p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            <span>TIN / VRN Recorded</span>
            <ShieldCheck className="h-4 w-4 text-emerald-500" />
          </div>
          <p className="mt-2 text-2xl font-bold text-emerald-600">{kpis.withTax}</p>
          <p className="text-[11px] text-muted-foreground mt-0.5">Tax-ready commercial profiles</p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            <span>Countries Served</span>
            <Globe className="h-4 w-4 text-sky-500" />
          </div>
          <p className="mt-2 text-2xl font-bold text-foreground">{kpis.uniqueCountries}</p>
          <p className="text-[11px] text-muted-foreground mt-0.5">Regional &amp; domestic coverage</p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            <span>Fuel / Petroleum Clients</span>
            <Fuel className="h-4 w-4 text-amber-500" />
          </div>
          <p className="mt-2 text-2xl font-bold text-amber-600">{kpis.fuelCarriers}</p>
          <p className="text-[11px] text-muted-foreground mt-0.5">Bulk tanker accounts</p>
        </div>
      </div>

      {/* Search & Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[240px] max-w-md">
          <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
          <Input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              pagination.setPage(1);
            }}
            placeholder="Search customer name, TIN, VRN, phone, email, city, contact..."
            className="pl-9 h-9 text-xs"
          />
        </div>

        {countries.length > 0 && (
          <Select
            value={countryFilter}
            onValueChange={(v) => {
              setCountryFilter(v);
              pagination.setPage(1);
            }}
          >
            <SelectTrigger className="w-[180px] h-9 text-xs">
              <Globe className="h-3.5 w-3.5 mr-1.5 text-muted-foreground" />
              <SelectValue placeholder="All Countries" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Countries ({customers.length})</SelectItem>
              {countries.map((c) => (
                <SelectItem key={c} value={c}>
                  {c}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>

      {/* Customer Directory Table */}
      {filteredCustomers.length === 0 ? (
        <EmptyState
          icon={<Building2 className="h-7 w-7 text-muted-foreground" />}
          title="No matching customers found"
          description="Create your first customer profile with address, contact details, TIN, VRN, phone, email, country, and city."
          action={
            <Button size="sm" onClick={handleOpenCreate} className="gap-1.5">
              <Plus className="h-4 w-4" /> Create Customer
            </Button>
          }
        />
      ) : (
        <div className="space-y-3">
          <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border bg-muted/40 text-muted-foreground uppercase text-[10.5px]">
                  <tr>
                    <th className="py-3 px-4 font-semibold">Customer Name &amp; Address</th>
                    <th className="py-3 px-4 font-semibold">Contact Details</th>
                    <th className="py-3 px-4 font-semibold">TIN / VRN</th>
                    <th className="py-3 px-4 font-semibold">Phone / Email</th>
                    <th className="py-3 px-4 font-semibold">City &amp; Country</th>
                    <th className="py-3 px-4 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {(pagination.pageItems ?? []).map((c) => (
                    <tr key={c.id} className="hover:bg-muted/20 align-top transition-colors">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-1.5">
                          <span className="font-bold text-foreground text-xs">{c.name}</span>
                          {c.isFuelCarrier && (
                            <Badge variant="outline" className="text-[9.5px] px-1.5 py-0 border-amber-500/30 text-amber-600 bg-amber-500/10">
                              Fuel
                            </Badge>
                          )}
                        </div>
                        <div className="text-[11px] text-muted-foreground mt-0.5">
                          {c.address || c.industryCategory || "—"}
                        </div>
                      </td>

                      <td className="py-3 px-4">
                        <div className="text-foreground font-medium">
                          {c.contactDetails || <span className="text-muted-foreground italic">Not set</span>}
                        </div>
                        <div className="text-[10.5px] text-muted-foreground mt-0.5 truncate max-w-[200px]">
                          {c.defaultPaymentTerms}
                        </div>
                      </td>

                      <td className="py-3 px-4 font-mono text-[11px] whitespace-nowrap">
                        <div>
                          <span className="text-muted-foreground">TIN: </span>
                          <span className="font-semibold text-foreground">{c.tin || "—"}</span>
                        </div>
                        <div>
                          <span className="text-muted-foreground">VRN: </span>
                          <span className="font-semibold text-foreground">{c.vrn || "—"}</span>
                        </div>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap text-[11px]">
                        <div className="flex items-center gap-1 font-mono text-foreground">
                          <Phone className="h-3 w-3 text-muted-foreground shrink-0" />
                          <span>{c.phone || "—"}</span>
                        </div>
                        <div className="flex items-center gap-1 text-muted-foreground mt-0.5">
                          <Mail className="h-3 w-3 shrink-0" />
                          <span className="truncate max-w-[180px]">{c.email || "—"}</span>
                        </div>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap text-[11px]">
                        <div className="font-semibold text-foreground">{c.city || "—"}</div>
                        <div className="text-muted-foreground">{c.country || "Tanzania"}</div>
                      </td>

                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1">
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
                            title="View Full Customer Profile"
                            onClick={() => setViewingCustomer(c)}
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 px-2 text-[11px] gap-1"
                            title="Edit Customer Profile"
                            onClick={() => handleOpenEdit(c)}
                          >
                            <Pencil className="h-3 w-3" /> Edit
                          </Button>
                          {c.isCustom && (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
                              title="Delete Customer"
                              onClick={() => handleDelete(c)}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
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

          <DataPaginationBar
            page={pagination.page}
            totalPages={pagination.totalPages}
            totalItems={pagination.totalItems}
            pageSize={pagination.pageSize}
            startIndex={pagination.startIndex}
            endIndex={pagination.endIndex}
            onPageChange={pagination.setPage}
            onPageSizeChange={pagination.setPageSize}
            itemLabel="customers"
          />
        </div>
      )}

      {/* Create / Edit Customer Modal */}
      <RegisterCustomerModal
        open={modalOpen}
        onOpenChange={(v) => {
          setModalOpen(v);
          if (!v) setEditingCustomer(null);
        }}
        editingCustomer={editingCustomer}
        onCustomerRegistered={() => loadCustomers()}
      />

      {/* Customer Profile View Modal */}
      <Dialog open={Boolean(viewingCustomer)} onOpenChange={(v) => !v && setViewingCustomer(null)}>
        <DialogContent className="sm:max-w-lg">
          {viewingCustomer && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-base font-bold">
                  <Building2 className="h-5 w-5 text-primary" />
                  {viewingCustomer.name}
                </DialogTitle>
                <DialogDescription className="text-xs">
                  {viewingCustomer.industryCategory || "Commercial Fleet Customer"}
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-3 py-2 text-xs">
                <div className="grid grid-cols-2 gap-3 rounded-lg border border-border bg-muted/20 p-3">
                  <div>
                    <div className="text-[10px] uppercase font-semibold text-muted-foreground">TIN</div>
                    <div className="font-mono font-bold text-foreground mt-0.5">{viewingCustomer.tin || "Not set"}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase font-semibold text-muted-foreground">VRN</div>
                    <div className="font-mono font-bold text-foreground mt-0.5">{viewingCustomer.vrn || "Not set"}</div>
                  </div>
                </div>

                <div className="space-y-2 rounded-lg border border-border p-3">
                  <div className="flex items-start gap-2">
                    <MapPin className="h-4 w-4 text-primary shrink-0 mt-0.5" />
                    <div>
                      <div className="text-[10px] uppercase font-semibold text-muted-foreground">Address</div>
                      <div className="text-foreground font-medium">{viewingCustomer.address || "Not specified"}</div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-1 border-t border-border/60">
                    <div>
                      <div className="text-[10px] uppercase font-semibold text-muted-foreground">City</div>
                      <div className="text-foreground font-medium">{viewingCustomer.city || "—"}</div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase font-semibold text-muted-foreground">Country</div>
                      <div className="text-foreground font-medium">{viewingCustomer.country || "—"}</div>
                    </div>
                  </div>

                  <div className="flex items-start gap-2 pt-1 border-t border-border/60">
                    <User className="h-4 w-4 text-primary shrink-0 mt-0.5" />
                    <div>
                      <div className="text-[10px] uppercase font-semibold text-muted-foreground">Contact Details</div>
                      <div className="text-foreground font-medium">{viewingCustomer.contactDetails || "Not specified"}</div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-1 border-t border-border/60">
                    <div>
                      <div className="text-[10px] uppercase font-semibold text-muted-foreground">Phone / Mobile</div>
                      <div className="font-mono text-foreground">{viewingCustomer.phone || "—"}</div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase font-semibold text-muted-foreground">Email</div>
                      <div className="text-foreground break-all">{viewingCustomer.email || "—"}</div>
                    </div>
                  </div>
                </div>

                <div className="rounded-lg border border-border p-3 space-y-1.5">
                  <div className="flex items-center gap-1.5 font-semibold text-foreground">
                    <FileText className="h-3.5 w-3.5 text-primary" />
                    Commercial Defaults
                  </div>
                  <div className="text-muted-foreground">
                    <strong className="text-foreground">Default Cargo:</strong> {viewingCustomer.defaultCargo || "—"}
                  </div>
                  <div className="text-muted-foreground">
                    <strong className="text-foreground">Payment Terms:</strong> {viewingCustomer.defaultPaymentTerms || "—"}
                  </div>
                  {viewingCustomer.notes && (
                    <div className="text-muted-foreground pt-1 border-t border-border/60">
                      <strong className="text-foreground">Notes:</strong> {viewingCustomer.notes}
                    </div>
                  )}
                </div>
              </div>

              <DialogFooter>
                <Button variant="outline" size="sm" onClick={() => setViewingCustomer(null)}>
                  Close
                </Button>
                <Button
                  size="sm"
                  className="gap-1.5"
                  onClick={() => {
                    const target = viewingCustomer;
                    setViewingCustomer(null);
                    handleOpenEdit(target);
                  }}
                >
                  <Pencil className="h-3.5 w-3.5" /> Edit Customer
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
