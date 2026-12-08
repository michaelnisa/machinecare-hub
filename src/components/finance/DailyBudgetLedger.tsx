import React, { useState, useEffect, useMemo, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { isLogistixwareAccount } from "@/services/customerService";
import { toast } from "sonner";
import jsPDF from "jspdf";
import html2canvas from "html2canvas";
import {
  Plus,
  Trash2,
  Edit2,
  Printer,
  Download,
  FileDown,
  FileSpreadsheet,
  Upload,
  Search,
  DollarSign,
  Coins,
  CheckCircle,
  CheckCheck,
  Clock,
  Truck,
  AlertCircle,
  RefreshCw,
  Route,
  MapPin,
  Sparkles,
  Loader2,
  User,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
  getAllCorridors,
  CROSS_BORDER_CORRIDORS,
} from "@/services/crossBorderCorridors";
import {
  EXPENSE_CODE_PRESETS,
  suggestExpenseCode,
  computeDailyBudgetSettlement,
  parseBudgetImportGrid,
  buildBudgetLedgerXlsx,
  buildBudgetImportTemplateXlsx,
  type ImportedBudgetLine,
} from "@/lib/dailyBudgetUtils";
import { parseSpreadsheetGrid } from "@/lib/spreadsheetParser";

export interface DailyBudgetEntry {
  id: string;
  organisation_id?: string;
  budget_date: string;
  description: string;
  expenses_for?: string;
  expenses_code: string;
  requested_by: string;
  category: string;
  truck_no: string;
  vehicle_id?: string | null;
  trip_id?: string | null;
  amount_usd: number;
  paid_usd: number;
  balance_usd: number;
  amount_tzs: number;
  paid_tzs: number;
  balance_tzs: number;
  received_by: string;
  payment_method?: string;
  voucher_no?: string;
  wht_applicable?: boolean;
  wht_rate_pct?: number;
  wht_amount_tzs?: number;
  gross_amount_tzs?: number;
  notes?: string;
  created_at?: string;
}

export const BUDGET_CATEGORIES = [
  "Fuel & Lubricants",
  "Workshop & Repairs",
  "Tyres & Tubes",
  "Driver & Turnboy Posho",
  "Tolls & Weighbridges",
  "Border Clearance & Transit",
  "COMESA & Regional Road Permits",
  "Customs Bonds & Clearing Fees",
  "Port Demurrage & Yard Parking",
  "Emergency Roadside Field Rescue",
  "Casual Stevedoring & Offloading (Kibarua)",
  "Escort & Convoy Security",
  "AdBlue / DEF & Lubricants",
  "Withholding Tax (WHT) Remittances",
  "Depot, Workshop & Yard Rent",
  "GPS Telematics & Airtime Subscriptions",
  "Transit Insurance & Regulatory Compliance",
  "Statutory Levies (SDL & WCF Remittances)",
  "Overhead & Admin",
  "Contingency / Other",
];

export function mapCorridorCategoryToBudget(cat?: string, title?: string): string {
  const t = (title || "").toLowerCase();
  const c = (cat || "").toLowerCase();
  if (t.includes("fuel") || t.includes("diesel") || c === "fuel") return "Fuel & Lubricants";
  if (t.includes("posho") || t.includes("allowance") || t.includes("driver") || t.includes("turnboy")) return "Driver & Turnboy Posho";
  if (t.includes("weighbridge") || t.includes("toll") || c === "toll") return "Tolls & Weighbridges";
  if (t.includes("clearance") || t.includes("customs") || t.includes("border") || t.includes("transit") || c === "receipt") return "Border Clearance & Transit";
  if (t.includes("comesa") || t.includes("permit") || t.includes("carbon")) return "COMESA & Regional Road Permits";
  if (t.includes("bond")) return "Customs Bonds & Clearing Fees";
  if (t.includes("parking") || t.includes("yard") || t.includes("demurrage") || c === "parking") return "Port Demurrage & Yard Parking";
  if (t.includes("tyre") || t.includes("tire") || t.includes("tube")) return "Tyres & Tubes";
  if (t.includes("escort") || t.includes("security") || t.includes("convoy")) return "Escort & Convoy Security";
  if (t.includes("repair") || t.includes("rescue") || t.includes("breakdown") || c === "repair") return "Emergency Roadside Field Rescue";
  if (t.includes("adblue") || t.includes("def") || t.includes("oil")) return "AdBlue / DEF & Lubricants";
  if (t.includes("kibarua") || t.includes("offload") || t.includes("load") || t.includes("stevedoring")) return "Casual Stevedoring & Offloading (Kibarua)";
  return "Tolls & Weighbridges";
}

const DEFAULT_SAMPLE_ENTRIES: Omit<DailyBudgetEntry, "id">[] = [
  {
    budget_date: new Date().toISOString().slice(0, 10),
    description: "Tunduma border customs transit clearance",
    expenses_code: "EXP-BORDER",
    requested_by: "Fleet Operations",
    category: "Border Clearance & Transit",
    truck_no: "T 482 DXK",
    amount_usd: 450,
    paid_usd: 450,
    balance_usd: 0,
    amount_tzs: 0,
    paid_tzs: 0,
    balance_tzs: 0,
    received_by: "Hamisi J. (Agent)",
  },
  {
    budget_date: new Date().toISOString().slice(0, 10),
    description: "Diesel fuel top-up 350L - ASAS FUEL",
    expenses_code: "EXP-FUEL",
    requested_by: "Fleet Operations",
    category: "Fuel & Lubricants",
    truck_no: "T 915 DBM",
    amount_usd: 0,
    paid_usd: 0,
    balance_usd: 0,
    amount_tzs: 1050000,
    paid_tzs: 1050000,
    balance_tzs: 0,
    received_by: "ASAS FUEL",
  },
  {
    budget_date: new Date().toISOString().slice(0, 10),
    description: "Driver route posho (Dar es Salaam to South Africa)",
    expenses_code: "EXP-POSHO",
    requested_by: "Dispatch Officer",
    category: "Driver & Turnboy Posho",
    truck_no: "T 915 DBM",
    amount_usd: 500,
    paid_usd: 500,
    balance_usd: 0,
    amount_tzs: 300000,
    paid_tzs: 300000,
    balance_tzs: 0,
    received_by: "Rashid Ally (Driver)",
  },
  {
    budget_date: new Date().toISOString().slice(0, 10),
    description: "Emergency brake chamber replacement parts",
    expenses_code: "EXP-REP",
    requested_by: "Workshop Lead",
    category: "Workshop & Repairs",
    truck_no: "T 230 CTY",
    amount_usd: 85,
    paid_usd: 85,
    balance_usd: 0,
    amount_tzs: 220000,
    paid_tzs: 100000,
    balance_tzs: 120000,
    received_by: "AutoSpares Mwenge",
  },
];

interface DailyBudgetLedgerProps {
  selectedDate?: string;
  onDateChange?: (date: string) => void;
  onEntriesChanged?: () => void;
  className?: string;
}

function isLocalBudgetId(id: string): boolean {
  return (
    id.startsWith("sample-") ||
    id.startsWith("local-") ||
    id.startsWith("corridor-") ||
    id.startsWith("excel-")
  );
}

export function DailyBudgetLedger({
  selectedDate: propDate,
  onDateChange,
  onEntriesChanged,
  className,
}: DailyBudgetLedgerProps) {
  const { organisation, profile } = useAuth();
  const orgId = organisation?.id;

  const [date, setDate] = useState<string>(
    propDate || new Date().toISOString().slice(0, 10)
  );

  useEffect(() => {
    if (propDate && propDate !== date) {
      setDate(propDate);
    }
  }, [propDate]);

  const handleDateSelect = (newDate: string) => {
    setDate(newDate);
    onDateChange?.(newDate);
  };

  const [entries, setEntries] = useState<DailyBudgetEntry[]>([]);
  const [vehicles, setVehicles] = useState<{ id: string; plate_number: string; name: string }[]>([]);
  const [, setLoading] = useState(true);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");

  // Active Trips for linking
  const [activeTrips, setActiveTrips] = useState<{ id: string; origin: string; destination: string; machine_name?: string }[]>([]);

  const allCorridors = useMemo(() => getAllCorridors(), []);

  // Corridor Template modal state
  const [corridorModalOpen, setCorridorModalOpen] = useState(false);
  const [selectedCorridorId, setSelectedCorridorId] = useState<string>(
    allCorridors[0]?.id || CROSS_BORDER_CORRIDORS[0]?.id || ""
  );
  const [templateTruckNo, setTemplateTruckNo] = useState<string>("");
  const [templateTripId, setTemplateTripId] = useState<string>("");
  const [selectedFeeIds, setSelectedFeeIds] = useState<Record<string, boolean>>({});

  // Modal State
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formData, setFormData] = useState({
    description: "",
    expenses_for: "",
    expenses_code: suggestExpenseCode(BUDGET_CATEGORIES[0]),
    requested_by: "",
    category: BUDGET_CATEGORIES[0],
    truck_no: "",
    trip_id: "",
    amount_usd: "",
    paid_usd: "",
    amount_tzs: "",
    paid_tzs: "",
    received_by: "",
    payment_method: "cash",
    voucher_no: "",
    wht_applicable: false,
    wht_rate_pct: "10",
    notes: "",
  });

  // Print & PDF export refs
  const printRef = useRef<HTMLDivElement>(null);
  const pdfSheetRef = useRef<HTMLDivElement>(null);
  const excelInputRef = useRef<HTMLInputElement>(null);

  // Excel Bulk Import Modal State (Daily Budget -> rolls up to Week / Month / Year)
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importFileName, setImportFileName] = useState("");
  const [importTargetDate, setImportTargetDate] = useState<string>(date);
  const [importUseRowDates, setImportUseRowDates] = useState<boolean>(true);
  const [importPreviewRows, setImportPreviewRows] = useState<ImportedBudgetLine[]>([]);
  const [importSkippedCount, setImportSkippedCount] = useState(0);
  const [importParsing, setImportParsing] = useState(false);
  const [importSaving, setImportSaving] = useState(false);

  // Load Vehicles for dropdown
  useEffect(() => {
    async function fetchVehicles() {
      try {
        const { data, error } = await supabase
          .from("machines")
          .select("id, plate_number, name")
          .order("name");
        if (!error && data) {
          setVehicles(
            data.map((m: any) => ({
              id: m.id,
              plate_number: m.plate_number || m.name,
              name: m.name,
            }))
          );
        }
      } catch (err) {
        console.warn("Failed to fetch vehicles list:", err);
      }
    }
    fetchVehicles();
  }, []);

  // Load Active Trips for linking
  useEffect(() => {
    async function fetchTrips() {
      if (!orgId) return;
      try {
        const { data, error } = await (supabase as any)
          .from("trips")
          .select("id, origin, destination, machines:machines(plate_number, name)")
          .eq("organisation_id", orgId)
          .order("start_at", { ascending: false })
          .limit(40);
        if (!error && data) {
          setActiveTrips(
            data.map((t: any) => {
              const mObj = Array.isArray(t.machines) ? t.machines[0] : t.machines;
              const mName = mObj?.plate_number || mObj?.name || "";
              return {
                id: t.id,
                origin: t.origin || "Origin",
                destination: t.destination || "Destination",
                machine_name: mName,
              };
            })
          );
        }
      } catch (err) {
        console.warn("Failed to fetch active trips:", err);
      }
    }
    fetchTrips();
  }, [orgId]);

  // Load daily budget entries
  const loadEntries = async () => {
    setLoading(true);
    const storageKey = `mc_daily_budget_${orgId || "default"}_${date}`;
    try {
      if (orgId) {
        const { data, error } = await supabase
          .from("finance_daily_budget_entries" as any)
          .select("*")
          .eq("organisation_id", orgId)
          .eq("budget_date", date)
          .order("created_at", { ascending: true });

        if (!error && Array.isArray(data)) {
          const isLogistix = isLogistixwareAccount(organisation) || (orgId && orgId.toLowerCase().includes("logistix"));
          if (data.length > 0 || isLogistix) {
            const mapped: DailyBudgetEntry[] = data.map((d: any) => ({
              id: d.id,
              organisation_id: d.organisation_id,
              budget_date: d.budget_date,
              description: d.description || "",
              expenses_for: d.expenses_for || "",
              expenses_code: d.expenses_code || suggestExpenseCode(d.category),
              requested_by: d.requested_by || "",
              category: d.category || "Contingency / Other",
              truck_no: d.truck_no || "--",
              vehicle_id: d.vehicle_id,
              trip_id: d.trip_id || null,
              amount_usd: Number(d.amount_usd || 0),
              paid_usd: Number(d.paid_usd || 0),
              balance_usd: Number(d.balance_usd ?? (Number(d.amount_usd || 0) - Number(d.paid_usd || 0))),
              amount_tzs: Number(d.amount_tzs || 0),
              paid_tzs: Number(d.paid_tzs || 0),
              balance_tzs: Number(d.balance_tzs ?? (Number(d.amount_tzs || 0) - Number(d.paid_tzs || 0))),
              received_by: d.received_by || "",
              payment_method: d.payment_method || "cash",
              voucher_no: d.voucher_no || "",
              wht_applicable: d.wht_applicable || false,
              wht_rate_pct: d.wht_rate_pct ? Number(d.wht_rate_pct) : undefined,
              wht_amount_tzs: d.wht_amount_tzs ? Number(d.wht_amount_tzs) : undefined,
              gross_amount_tzs: d.gross_amount_tzs ? Number(d.gross_amount_tzs) : undefined,
              notes: d.notes || "",
              created_at: d.created_at,
            }));
            setEntries(mapped);
            localStorage.setItem(storageKey, JSON.stringify(mapped));
            setLoading(false);
            return;
          }
        }
      }

      // Fallback to local storage or initial sample data for today
      const isLogistix = isLogistixwareAccount(organisation) || (orgId && orgId.toLowerCase().includes("logistix"));
      const cached = localStorage.getItem(storageKey);
      if (cached) {
        try {
          const parsed = JSON.parse(cached);
          if (Array.isArray(parsed)) {
            if (isLogistix) {
              const cleaned = parsed.filter((item: any) => !String(item.id || "").startsWith("sample-"));
              localStorage.setItem(storageKey, JSON.stringify(cleaned));
              setEntries(cleaned);
            } else {
              setEntries(parsed);
            }
            setLoading(false);
            return;
          }
        } catch {
          // parse error
        }
      }

      if (isLogistix) {
        setEntries([]);
        localStorage.setItem(storageKey, JSON.stringify([]));
        setLoading(false);
        return;
      }

      // If empty for today and no cache, seed with realistic East African fleet samples
      const seeded = DEFAULT_SAMPLE_ENTRIES.map((sample, idx) => ({
        ...sample,
        id: `sample-${date}-${idx}`,
        budget_date: date,
        balance_usd: sample.amount_usd - sample.paid_usd,
        balance_tzs: sample.amount_tzs - sample.paid_tzs,
      }));
      setEntries(seeded);
      localStorage.setItem(storageKey, JSON.stringify(seeded));
    } catch (err) {
      console.error("Error loading daily budget entries:", err);
      // Fallback
      const isLogistix = isLogistixwareAccount(organisation) || (orgId && orgId.toLowerCase().includes("logistix"));
      const cached = localStorage.getItem(storageKey);
      if (cached) {
        try {
          const parsed = JSON.parse(cached);
          setEntries(isLogistix && Array.isArray(parsed) ? parsed.filter((item: any) => !String(item.id || "").startsWith("sample-")) : parsed);
        } catch {
          setEntries([]);
        }
      } else {
        setEntries([]);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadEntries();
  }, [date, orgId]);

  useEffect(() => {
    const handleSync = () => {
      void loadEntries();
    };
    window.addEventListener("mc_org_data_synced", handleSync);
    return () => window.removeEventListener("mc_org_data_synced", handleSync);
  }, [date, orgId]);

  // Save entry (insert or update)
  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.description.trim()) {
      toast.error("Please enter a description");
      return;
    }

    const amtUsd = parseFloat(formData.amount_usd) || 0;
    const paidUsd = parseFloat(formData.paid_usd) || 0;
    const balUsd = amtUsd - paidUsd;

    const amtTzs = parseFloat(formData.amount_tzs) || 0;
    const whtRate = formData.wht_applicable ? parseFloat(formData.wht_rate_pct) || 0 : 0;
    const whtAmount = formData.wht_applicable ? Math.round((amtTzs * whtRate) / 100) : 0;
    const netDisbursedTzs = formData.wht_applicable ? Math.max(0, amtTzs - whtAmount) : amtTzs;

    let paidTzs = parseFloat(formData.paid_tzs);
    if (isNaN(paidTzs)) {
      paidTzs = formData.wht_applicable ? netDisbursedTzs : 0;
    }
    const balTzs = amtTzs - paidTzs;

    let finalNotes = formData.notes.trim();
    if (formData.wht_applicable && whtAmount > 0 && !finalNotes.includes("WHT Withheld")) {
      finalNotes = finalNotes
        ? `${finalNotes} | [WHT Withheld: TZS ${whtAmount.toLocaleString()} (${whtRate}% TRA Payable)]`
        : `[WHT Withheld: TZS ${whtAmount.toLocaleString()} (${whtRate}% TRA Payable)]`;
    }

    const storageKey = `mc_daily_budget_${orgId || "default"}_${date}`;

    const resolvedExpensesFor = formData.expenses_for.trim();
    const resolvedExpensesCode = formData.expenses_code.trim().toUpperCase() || suggestExpenseCode(formData.category);
    const resolvedRequestedBy = formData.requested_by.trim() || profile?.full_name || "--";

    if (editingId) {
      // Update
      const updatedList = entries.map((entry) => {
        if (entry.id === editingId) {
          return {
            ...entry,
            description: formData.description.trim(),
            expenses_for: resolvedExpensesFor,
            expenses_code: resolvedExpensesCode,
            requested_by: resolvedRequestedBy,
            category: formData.category,
            truck_no: formData.truck_no.trim() || "--",
            trip_id: formData.trip_id.trim() || null,
            amount_usd: amtUsd,
            paid_usd: paidUsd,
            balance_usd: balUsd,
            amount_tzs: amtTzs,
            paid_tzs: paidTzs,
            balance_tzs: balTzs,
            received_by: formData.received_by.trim() || "--",
            payment_method: formData.payment_method,
            voucher_no: formData.voucher_no.trim(),
            wht_applicable: formData.wht_applicable,
            wht_rate_pct: whtRate,
            wht_amount_tzs: whtAmount,
            gross_amount_tzs: amtTzs,
            notes: finalNotes,
          };
        }
        return entry;
      });

      setEntries(updatedList);
      localStorage.setItem(storageKey, JSON.stringify(updatedList));

      // Attempt Supabase sync
      if (orgId && !editingId.startsWith("sample-") && !editingId.startsWith("local-")) {
        try {
          await supabase
            .from("finance_daily_budget_entries" as any)
            .update({
              description: formData.description.trim(),
              expenses_for: resolvedExpensesFor || null,
              expenses_code: resolvedExpensesCode,
              requested_by: resolvedRequestedBy === "--" ? null : resolvedRequestedBy,
              category: formData.category,
              truck_no: formData.truck_no.trim() || null,
              trip_id: formData.trip_id.trim() || null,
              amount_usd: amtUsd,
              paid_usd: paidUsd,
              balance_usd: balUsd,
              amount_tzs: amtTzs,
              paid_tzs: paidTzs,
              balance_tzs: balTzs,
              received_by: formData.received_by.trim() || null,
              payment_method: formData.payment_method,
              voucher_no: formData.voucher_no.trim() || null,
              notes: finalNotes || null,
              updated_at: new Date().toISOString(),
            })
            .eq("id", editingId);
        } catch (err) {
          console.warn("Could not sync update to Supabase:", err);
        }
      }

      toast.success("Budget entry updated");
    } else {
      // Create new
      const newId = `local-${Date.now()}`;
      const newEntry: DailyBudgetEntry = {
        id: newId,
        organisation_id: orgId,
        budget_date: date,
        description: formData.description.trim(),
        expenses_for: resolvedExpensesFor,
        expenses_code: resolvedExpensesCode,
        requested_by: resolvedRequestedBy,
        category: formData.category,
        truck_no: formData.truck_no.trim() || "--",
        trip_id: formData.trip_id.trim() || null,
        amount_usd: amtUsd,
        paid_usd: paidUsd,
        balance_usd: balUsd,
        amount_tzs: amtTzs,
        paid_tzs: paidTzs,
        balance_tzs: balTzs,
        received_by: formData.received_by.trim() || "--",
        payment_method: formData.payment_method,
        voucher_no: formData.voucher_no.trim(),
        wht_applicable: formData.wht_applicable,
        wht_rate_pct: whtRate,
        wht_amount_tzs: whtAmount,
        gross_amount_tzs: amtTzs,
        notes: finalNotes,
        created_at: new Date().toISOString(),
      };

      // Try Supabase insert
      if (orgId) {
        try {
          const { data, error } = await supabase
            .from("finance_daily_budget_entries" as any)
            .insert({
              organisation_id: orgId,
              budget_date: date,
              description: newEntry.description,
              expenses_for: newEntry.expenses_for || null,
              expenses_code: newEntry.expenses_code,
              requested_by: newEntry.requested_by === "--" ? null : newEntry.requested_by,
              category: newEntry.category,
              truck_no: newEntry.truck_no === "--" ? null : newEntry.truck_no,
              trip_id: newEntry.trip_id,
              amount_usd: newEntry.amount_usd,
              paid_usd: newEntry.paid_usd,
              balance_usd: newEntry.balance_usd,
              amount_tzs: newEntry.amount_tzs,
              paid_tzs: newEntry.paid_tzs,
              balance_tzs: newEntry.balance_tzs,
              received_by: newEntry.received_by === "--" ? null : newEntry.received_by,
              payment_method: newEntry.payment_method,
              voucher_no: newEntry.voucher_no || null,
              notes: newEntry.notes || null,
            })
            .select()
            .single();

          if (!error && data) {
            newEntry.id = data.id;
          }
        } catch (err) {
          console.warn("Supabase insert fallback to local:", err);
        }
      }

      const updatedList = [...entries, newEntry];
      setEntries(updatedList);
      localStorage.setItem(storageKey, JSON.stringify(updatedList));
      toast.success("Daily budget entry added — Weekly, Monthly & Yearly totals updated");
    }

    onEntriesChanged?.();
    setModalOpen(false);
    resetForm();
  };

  // One-click Mark Paid (settles both Tsh and USD balances)
  const handleMarkPaid = async (entry: DailyBudgetEntry) => {
    const storageKey = `mc_daily_budget_${orgId || "default"}_${date}`;
    const updatedList = entries.map((e) =>
      e.id === entry.id
        ? {
            ...e,
            paid_tzs: e.amount_tzs,
            balance_tzs: 0,
            paid_usd: e.amount_usd,
            balance_usd: 0,
          }
        : e
    );
    setEntries(updatedList);
    localStorage.setItem(storageKey, JSON.stringify(updatedList));

    if (orgId && !isLocalBudgetId(entry.id)) {
      try {
        const { error } = await supabase
          .from("finance_daily_budget_entries" as any)
          .update({
            paid_tzs: entry.amount_tzs,
            balance_tzs: 0,
            paid_usd: entry.amount_usd,
            balance_usd: 0,
            updated_at: new Date().toISOString(),
          })
          .eq("id", entry.id);
        if (error) console.warn("Could not sync Mark Paid to Supabase:", error.message);
      } catch (err) {
        console.warn("Could not sync Mark Paid to Supabase:", err);
      }
    }
    onEntriesChanged?.();
    toast.success(`Marked "${entry.description}" as Paid`);
  };

  // Delete entry
  const handleDeleteEntry = async (id: string) => {
    if (!window.confirm("Are you sure you want to delete this daily budget entry?")) return;

    const storageKey = `mc_daily_budget_${orgId || "default"}_${date}`;
    const updatedList = entries.filter((e) => e.id !== id);
    setEntries(updatedList);
    localStorage.setItem(storageKey, JSON.stringify(updatedList));

    if (orgId && !isLocalBudgetId(id)) {
      try {
        const { error } = await supabase
          .from("finance_daily_budget_entries" as any)
          .delete()
          .eq("id", id);
        if (error) console.warn("Could not delete from Supabase:", error.message);
      } catch (err) {
        console.warn("Could not delete from Supabase:", err);
      }
    }
    onEntriesChanged?.();
    toast.success("Entry removed");
  };

  const handleEditClick = (entry: DailyBudgetEntry) => {
    setEditingId(entry.id);
    setFormData({
      description: entry.description,
      expenses_for: entry.expenses_for === "--" ? "" : entry.expenses_for || "",
      expenses_code: entry.expenses_code || suggestExpenseCode(entry.category),
      requested_by: entry.requested_by === "--" ? "" : entry.requested_by || "",
      category: entry.category,
      truck_no: entry.truck_no === "--" ? "" : entry.truck_no,
      trip_id: entry.trip_id || "",
      amount_usd: entry.amount_usd ? String(entry.amount_usd) : "",
      paid_usd: entry.paid_usd ? String(entry.paid_usd) : "",
      amount_tzs: entry.amount_tzs ? String(entry.amount_tzs) : "",
      paid_tzs: entry.paid_tzs ? String(entry.paid_tzs) : "",
      received_by: entry.received_by === "--" ? "" : entry.received_by,
      payment_method: entry.payment_method || "cash",
      voucher_no: entry.voucher_no || "",
      wht_applicable: entry.wht_applicable || false,
      wht_rate_pct: entry.wht_rate_pct ? String(entry.wht_rate_pct) : "10",
      notes: entry.notes || "",
    });
    setModalOpen(true);
  };

  const resetForm = () => {
    setEditingId(null);
    setFormData({
      description: "",
      expenses_for: "",
      expenses_code: suggestExpenseCode(BUDGET_CATEGORIES[0]),
      requested_by: profile?.full_name || "",
      category: BUDGET_CATEGORIES[0],
      truck_no: "",
      trip_id: "",
      amount_usd: "",
      paid_usd: "",
      amount_tzs: "",
      paid_tzs: "",
      received_by: "",
      payment_method: "cash",
      voucher_no: "",
      wht_applicable: false,
      wht_rate_pct: "10",
      notes: "",
    });
  };

  // Corridor Template Auto-Fill Insert
  const handleInsertCorridorTemplate = async () => {
    const corridor = allCorridors.find((c) => c.id === selectedCorridorId);
    if (!corridor) {
      toast.error("Please select a corridor template");
      return;
    }

    const truck = templateTruckNo.trim() || vehicles[0]?.plate_number || "--";
    const newItems: DailyBudgetEntry[] = [];
    const storageKey = `mc_daily_budget_${orgId || "default"}_${date}`;

    corridor.expenses.forEach((item, idx) => {
      if (selectedFeeIds[item.id] !== false) {
        const isNativeTzs = item.countryStage === "Driver Posho" && item.localCurrency === "TZS";
        const isNativeUsd = item.countryStage === "Driver Posho" && item.localCurrency === "USD";
        const amtUsd = isNativeTzs ? 0 : Number(item.defaultAmountUsd || 0);
        const amtTzs = isNativeUsd ? 0 : isNativeTzs ? Number(item.defaultAmountTzs || 0) : amtUsd > 0 ? 0 : Number(item.defaultAmountTzs || 0);
        const cat = mapCorridorCategoryToBudget(item.category, item.title);
        const expCode = suggestExpenseCode(cat);
        const newId = `corridor-${Date.now()}-${idx}`;

        newItems.push({
          id: newId,
          organisation_id: orgId,
          budget_date: date,
          description: `${item.title} (${corridor.name.split("(")[0].trim()})`,
          expenses_code: expCode,
          requested_by: profile?.full_name || "Fleet Operations",
          category: cat,
          truck_no: truck,
          trip_id: templateTripId || null,
          amount_usd: amtUsd,
          paid_usd: 0,
          balance_usd: amtUsd,
          amount_tzs: amtTzs,
          paid_tzs: 0,
          balance_tzs: amtTzs,
          received_by: item.countryStage === "Driver Posho" ? "Assigned Driver" : item.countryStage ? `${item.countryStage} Agent` : "Corridor Clearing Agent",
          payment_method: "cash",
          voucher_no: `COR-${item.id.slice(0, 6).toUpperCase()}`,
          notes: item.notes || `Auto-filled from ${corridor.name}`,
          created_at: new Date().toISOString(),
        });
      }
    });

    if (newItems.length === 0) {
      toast.info("No corridor items selected");
      return;
    }

    if (orgId) {
      try {
        const payload = newItems.map((n) => ({
          organisation_id: orgId,
          budget_date: date,
          description: n.description,
          expenses_code: n.expenses_code,
          requested_by: n.requested_by,
          category: n.category,
          truck_no: n.truck_no === "--" ? null : n.truck_no,
          trip_id: n.trip_id,
          amount_usd: n.amount_usd,
          paid_usd: n.paid_usd,
          balance_usd: n.balance_usd,
          amount_tzs: n.amount_tzs,
          paid_tzs: n.paid_tzs,
          balance_tzs: n.balance_tzs,
          received_by: n.received_by === "--" ? null : n.received_by,
          payment_method: n.payment_method,
          voucher_no: n.voucher_no || null,
          notes: n.notes || null,
        }));
        const { data: insertedRows } = await (supabase as any)
          .from("finance_daily_budget_entries")
          .insert(payload)
          .select();
        if (Array.isArray(insertedRows) && insertedRows.length === newItems.length) {
          insertedRows.forEach((row: any, i: number) => {
            newItems[i].id = row.id;
          });
        }
      } catch (err) {
        console.warn("Could not batch insert to Supabase:", err);
      }
    }

    const updated = [...entries, ...newItems];
    setEntries(updated);
    localStorage.setItem(storageKey, JSON.stringify(updated));
    onEntriesChanged?.();
    toast.success(`Inserted ${newItems.length} corridor budget items for ${corridor.name}`);
    setCorridorModalOpen(false);
  };

  // Filter entries
  const filteredEntries = useMemo(() => {
    const q = String(searchTerm || "").toLowerCase();
    return entries.filter((e) => {
      if (!e) return false;
      const matchSearch =
        q === "" ||
        String(e.description || "").toLowerCase().includes(q) ||
        String(e.expenses_for || "").toLowerCase().includes(q) ||
        String(e.expenses_code || "").toLowerCase().includes(q) ||
        String(e.requested_by || "").toLowerCase().includes(q) ||
        String(e.truck_no || "").toLowerCase().includes(q) ||
        String(e.received_by || "").toLowerCase().includes(q);
      const matchCategory =
        categoryFilter === "all" || e.category === categoryFilter;
      return matchSearch && matchCategory;
    });
  }, [entries, searchTerm, categoryFilter]);

  // Aggregate Totals
  const totals = useMemo(() => {
    return entries.reduce(
      (acc, cur) => {
        acc.amount_usd += cur.amount_usd || 0;
        acc.paid_usd += cur.paid_usd || 0;
        acc.balance_usd += cur.balance_usd || 0;
        acc.amount_tzs += cur.amount_tzs || 0;
        acc.paid_tzs += cur.paid_tzs || 0;
        acc.balance_tzs += cur.balance_tzs || 0;
        return acc;
      },
      {
        amount_usd: 0,
        paid_usd: 0,
        balance_usd: 0,
        amount_tzs: 0,
        paid_tzs: 0,
        balance_tzs: 0,
      }
    );
  }, [entries]);

  // Download Real Excel (.xlsx) in Budget Request Details format (includes all manual & imported lines)
  const exportToExcel = () => {
    if (entries.length === 0) {
      toast.error("No budget lines to download. Add or import lines first.");
      return;
    }
    try {
      const xlsxBytes = buildBudgetLedgerXlsx(entries, {
        date,
        organisationName: organisation?.name || "LOGISTIXWARE",
        includeTotalsRow: true,
      });
      const blob = new Blob([new Uint8Array(xlsxBytes)], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `Budget_Request_Details_${date}.xlsx`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      toast.success(`Downloaded Budget_Request_Details_${date}.xlsx (${entries.length} lines)`);
    } catch (err) {
      console.error("Excel export failed:", err);
      toast.error("Failed to generate Excel workbook.");
    }
  };

  // Download Blank Excel Template (.xlsx) matching Budget Request Details
  const handleDownloadImportTemplate = () => {
    try {
      const xlsxBytes = buildBudgetImportTemplateXlsx(date);
      const blob = new Blob([new Uint8Array(xlsxBytes)], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `Budget_Request_Details_Template_${date}.xlsx`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      toast.success("Downloaded Excel import template (.xlsx)");
    } catch (err) {
      console.error("Template export failed:", err);
      toast.error("Failed to generate Excel template.");
    }
  };

  // Parse uploaded Excel (.xlsx / .xls / .csv) file into Daily Budget preview rows
  const handleExcelFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportParsing(true);
    setImportFileName(file.name);
    try {
      const grid = await parseSpreadsheetGrid(file);
      const parsed = parseBudgetImportGrid(
        grid,
        importTargetDate || date,
        profile?.full_name || "Fleet Operations"
      );
      if (parsed.items.length === 0) {
        toast.error("No valid Daily Budget rows found. Ensure the sheet has a DESCRIPTION column and Tsh/USD amounts.");
        setImportPreviewRows([]);
        setImportSkippedCount(parsed.skippedCount);
        return;
      }
      setImportPreviewRows(parsed.items);
      setImportSkippedCount(parsed.skippedCount);
      const distinctDates = Array.from(new Set(parsed.items.map((i) => i.budget_date)));
      toast.success(
        `Parsed ${parsed.items.length} Daily Budget line(s) across ${distinctDates.length} day(s) from ${file.name}`
      );
    } catch (err: any) {
      console.error("Excel parse error:", err);
      toast.error(err?.message || "Could not read Excel file. Please use .xlsx, .xls, or .csv format.");
      setImportPreviewRows([]);
    } finally {
      setImportParsing(false);
      if (excelInputRef.current) excelInputRef.current.value = "";
    }
  };

  // Confirm & persist all imported Daily Budget lines to Supabase + Live Ledger + Weekly/Monthly/Yearly rollup
  const handleConfirmExcelImport = async () => {
    if (importPreviewRows.length === 0) {
      toast.error("No parsed Daily Budget rows to import.");
      return;
    }
    setImportSaving(true);
    const fallbackDate = importTargetDate || date;
    try {
      const newEntries: DailyBudgetEntry[] = importPreviewRows.map((row, idx) => {
        const effectiveDate = importUseRowDates && row.budget_date ? row.budget_date : fallbackDate;
        const matchedVeh = vehicles.find(
          (v) =>
            row.truck_no &&
            row.truck_no !== "--" &&
            (v.plate_number.toLowerCase() === row.truck_no.toLowerCase() ||
              v.name.toLowerCase() === row.truck_no.toLowerCase())
        );
        return {
          id: `excel-${Date.now()}-${idx}`,
          organisation_id: orgId,
          budget_date: effectiveDate,
          description: row.description,
          expenses_for: row.expenses_for || "",
          expenses_code: row.expenses_code,
          requested_by: row.requested_by,
          category: row.category,
          truck_no: row.truck_no || "--",
          vehicle_id: matchedVeh?.id || null,
          trip_id: null,
          amount_usd: row.amount_usd,
          paid_usd: row.paid_usd,
          balance_usd: row.balance_usd,
          amount_tzs: row.amount_tzs,
          paid_tzs: row.paid_tzs,
          balance_tzs: row.balance_tzs,
          received_by: row.received_by || "--",
          payment_method: "cash",
          voucher_no: "",
          notes: row.notes || `Daily Budget imported from Excel (${importFileName})`,
          created_at: new Date().toISOString(),
        };
      });

      if (orgId) {
        const payload = newEntries.map((n) => ({
          organisation_id: orgId,
          budget_date: n.budget_date,
          description: n.description,
          expenses_for: n.expenses_for || null,
          expenses_code: n.expenses_code,
          requested_by: n.requested_by,
          category: n.category,
          truck_no: n.truck_no === "--" ? null : n.truck_no,
          vehicle_id: n.vehicle_id || null,
          trip_id: null,
          amount_usd: n.amount_usd,
          paid_usd: n.paid_usd,
          balance_usd: n.balance_usd,
          amount_tzs: n.amount_tzs,
          paid_tzs: n.paid_tzs,
          balance_tzs: n.balance_tzs,
          received_by: n.received_by === "--" ? null : n.received_by,
          payment_method: n.payment_method,
          notes: n.notes || null,
        }));
        const { data: insertedRows, error: insertErr } = await (supabase as any)
          .from("finance_daily_budget_entries")
          .insert(payload)
          .select();
        if (!insertErr && Array.isArray(insertedRows) && insertedRows.length === newEntries.length) {
          insertedRows.forEach((dbRow: any, i: number) => {
            newEntries[i].id = dbRow.id;
          });
        } else if (insertErr) {
          console.warn("Could not batch insert Daily Budget Excel rows to Supabase:", insertErr.message);
        }
      }

      // Persist per-date into localStorage cache so multi-day Excel imports reflect across every date
      const groupedByDate = new Map<string, DailyBudgetEntry[]>();
      for (const item of newEntries) {
        if (!groupedByDate.has(item.budget_date)) groupedByDate.set(item.budget_date, []);
        groupedByDate.get(item.budget_date)!.push(item);
      }

      for (const [dayKey, dayRows] of groupedByDate.entries()) {
        const dayStorageKey = `mc_daily_budget_${orgId || "default"}_${dayKey}`;
        if (dayKey === date) {
          const updated = [...entries, ...dayRows];
          setEntries(updated);
          localStorage.setItem(dayStorageKey, JSON.stringify(updated));
        } else {
          try {
            const existingRaw = localStorage.getItem(dayStorageKey);
            const existingArr = existingRaw ? JSON.parse(existingRaw) : [];
            const merged = [...(Array.isArray(existingArr) ? existingArr : []), ...dayRows];
            localStorage.setItem(dayStorageKey, JSON.stringify(merged));
          } catch {
            localStorage.setItem(dayStorageKey, JSON.stringify(dayRows));
          }
        }
      }

      const importedDates = Array.from(groupedByDate.keys()).sort();
      // If none of the imported rows matched the currently viewed date, switch to the latest imported Daily Budget date
      if (!groupedByDate.has(date) && importedDates.length > 0) {
        handleDateSelect(importedDates[importedDates.length - 1]);
      }

      onEntriesChanged?.();
      toast.success(
        `Imported ${newEntries.length} Daily Budget line(s) across ${importedDates.length} day(s) — Weekly, Monthly & Yearly spend totals updated!`
      );
      setImportPreviewRows([]);
      setImportFileName("");
      setImportModalOpen(false);
    } catch (err: any) {
      toast.error(err?.message || "Failed to save imported Daily Budget lines");
    } finally {
      setImportSaving(false);
    }
  };

  // CSV Export
  const exportToCSV = () => {
    if (entries.length === 0) {
      toast.error("No entries to export");
      return;
    }
    const headers = [
      "DESCRIPTION",
      "EXPENSES FOR",
      "EXPENSES CODE",
      "REQUESTED BY",
      "TRUCK NO",
      "AMOUNT (TSH)",
      "AMOUNT PAID (TSH)",
      "BALANCE (TSH)",
      "AMOUNT (USD)",
      "AMOUNT PAID (USD)",
      "BALANCE (USD)",
      "PAID STATUS",
      "RECEIVED BY",
      "DATE",
    ];

    const rows = entries.map((e) => {
      const settlement = computeDailyBudgetSettlement(e);
      return [
        `"${e.description.replace(/"/g, '""')}"`,
        `"${(e.expenses_for || "").replace(/"/g, '""')}"`,
        `"${(e.expenses_code || suggestExpenseCode(e.category)).replace(/"/g, '""')}"`,
        `"${(e.requested_by || "").replace(/"/g, '""')}"`,
        `"${e.truck_no}"`,
        Math.round(e.amount_tzs),
        Math.round(e.paid_tzs),
        Math.round(e.balance_tzs),
        e.amount_usd.toFixed(2),
        e.paid_usd.toFixed(2),
        e.balance_usd.toFixed(2),
        settlement.paidStatus.toUpperCase(),
        `"${(e.received_by || "").replace(/"/g, '""')}"`,
        e.budget_date,
      ];
    });

    const csvContent =
      "data:text/csv;charset=utf-8," +
      [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `Daily_Budget_Ledger_${date}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success("CSV export downloaded");
  };

  // Download PDF (Landscape A4)
  const handleDownloadPdf = async () => {
    if (entries.length === 0) {
      toast.info("No budget lines to export as PDF.");
      return;
    }
    setExportingPdf(true);
    try {
      await new Promise((resolve) => setTimeout(resolve, 80));
      if (!pdfSheetRef.current) throw new Error("PDF sheet container unavailable");

      const canvas = await html2canvas(pdfSheetRef.current, {
        scale: 2,
        useCORS: true,
        backgroundColor: "#ffffff",
        logging: false,
      });

      const pdf = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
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

      const fileName = `Daily_Budget_${date}.pdf`;
      pdf.save(fileName);
      toast.success(`Downloaded ${fileName}`);
    } catch (err) {
      console.error("Daily budget PDF export failed:", err);
      toast.error("Could not generate PDF directly. Please use Print Voucher.");
    } finally {
      setExportingPdf(false);
    }
  };

  // Print Handling
  const handlePrint = () => {
    window.print();
  };

  // Live modal balance preview
  const modalBalanceUsd =
    (parseFloat(formData.amount_usd) || 0) - (parseFloat(formData.paid_usd) || 0);
  const modalBalanceTzs =
    (parseFloat(formData.amount_tzs) || 0) - (parseFloat(formData.paid_tzs) || 0);

  return (
    <div className={cn("space-y-4", className)}>
      {/* Header and Controls */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 bg-card border border-border p-4 rounded-xl shadow-xs">
        <div>
          <div className="flex items-center gap-2">
            <div className="h-8 w-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center font-bold">
              <Coins className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-foreground flex items-center gap-2">
                Daily Budget & Expenditure Ledger
                <Badge variant="secondary" className="text-[10px] font-mono uppercase">
                  Dual Currency USD / TZS
                </Badge>
              </h2>
              <p className="text-xs text-muted-foreground">
                Itemized operating budget disbursements, truck fuel, trip posho, border transit, and vendor vouchers.
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center flex-wrap gap-2 w-full sm:w-auto">
          {/* Quick Date Picker */}
          <div className="flex items-center gap-1.5 bg-muted/40 border border-border rounded-lg px-2 py-1">
            <Clock className="h-3.5 w-3.5 text-muted-foreground" />
            <Input
              type="date"
              value={date}
              onChange={(e) => handleDateSelect(e.target.value)}
              className="h-7 w-32 border-0 bg-transparent text-xs font-semibold p-0 focus-visible:ring-0"
            />
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={handleDownloadPdf}
            disabled={exportingPdf}
            className="h-8 text-xs font-semibold gap-1.5 border-primary/40 text-primary hover:bg-primary/5"
            title="Download Daily Budget as PDF"
          >
            {exportingPdf ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileDown className="h-3.5 w-3.5" />}
            {exportingPdf ? "Exporting…" : "Download PDF"}
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={exportToExcel}
            className="h-8 text-xs font-semibold gap-1.5 border-emerald-600/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10"
            title="Download live Budget Request Details workbook in Microsoft Excel (.xlsx)"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
            Download Excel
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setImportTargetDate(date);
              setImportUseRowDates(true);
              setImportPreviewRows([]);
              setImportFileName("");
              setImportSkippedCount(0);
              setImportModalOpen(true);
            }}
            className="h-8 text-xs font-semibold gap-1.5 border-blue-600/40 text-blue-700 dark:text-blue-300 hover:bg-blue-500/10"
            title="Import Daily Budget lines from Excel (.xlsx, .xls, .csv) — automatically rolls up into Weekly, Monthly & Yearly totals"
          >
            <Upload className="h-3.5 w-3.5 text-blue-600" />
            Import Daily Budget (Excel)
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={exportToCSV}
            className="h-8 text-xs font-semibold gap-1.5"
            title="Download CSV spreadsheet"
          >
            <Download className="h-3.5 w-3.5" />
            CSV
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={handlePrint}
            className="h-8 text-xs font-semibold gap-1.5"
            title="Print Daily Budget Disbursement Sheet"
          >
            <Printer className="h-3.5 w-3.5" />
            Print Voucher
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setSelectedFeeIds({});
              setCorridorModalOpen(true);
            }}
            className="h-8 text-xs font-semibold gap-1.5 border-emerald-500/30 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/20"
            title="Auto-fill corridor statutory fees and route tolls"
          >
            <Route className="h-3.5 w-3.5 text-emerald-600" />
            Apply Corridor Template
          </Button>

          <Button
            size="sm"
            onClick={() => {
              resetForm();
              setModalOpen(true);
            }}
            className="h-8 text-xs font-bold gap-1.5 bg-primary text-primary-foreground shadow-xs"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Expense Line
          </Button>
        </div>
      </div>

      {/* Summary KPI Cards for USD & TZS */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
        {/* USD Summary */}
        <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-3.5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-emerald-800 dark:text-emerald-300 uppercase tracking-wider">
              USD Budget Total
            </span>
            <DollarSign className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="mt-2 text-xl font-black font-mono text-emerald-950 dark:text-emerald-100">
            ${totals.amount_usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <div className="mt-1 flex items-center justify-between text-[11px] text-muted-foreground font-medium">
            <span>Disbursed: ${totals.paid_usd.toLocaleString("en-US", { minimumFractionDigits: 2 })}</span>
            <span className="font-bold text-foreground">
              Bal: ${totals.balance_usd.toLocaleString("en-US", { minimumFractionDigits: 2 })}
            </span>
          </div>
        </div>

        {/* USD Balance */}
        <div className="rounded-xl border border-border bg-card p-3.5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
              USD Pending Balance
            </span>
            <Clock className="h-4 w-4 text-amber-500" />
          </div>
          <div className={cn(
            "mt-2 text-xl font-black font-mono",
            totals.balance_usd > 0 ? "text-amber-600 dark:text-amber-400" : "text-emerald-600 dark:text-emerald-400"
          )}>
            ${totals.balance_usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {totals.balance_usd > 0 ? "Remaining payable to agents/suppliers" : "All USD vouchers fully settled"}
          </p>
        </div>

        {/* TZS Summary */}
        <div className="rounded-xl border border-blue-500/20 bg-blue-500/5 p-3.5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-blue-800 dark:text-blue-300 uppercase tracking-wider">
              TZS Budget Total
            </span>
            <Coins className="h-4 w-4 text-blue-600 dark:text-blue-400" />
          </div>
          <div className="mt-2 text-xl font-black font-mono text-blue-950 dark:text-blue-100">
            TZS {Math.round(totals.amount_tzs).toLocaleString("en-US")}
          </div>
          <div className="mt-1 flex items-center justify-between text-[11px] text-muted-foreground font-medium">
            <span>Disbursed: TZS {Math.round(totals.paid_tzs).toLocaleString("en-US")}</span>
            <span className="font-bold text-foreground">
              Bal: TZS {Math.round(totals.balance_tzs).toLocaleString("en-US")}
            </span>
          </div>
        </div>

        {/* TZS Balance */}
        <div className="rounded-xl border border-border bg-card p-3.5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
              TZS Pending Balance
            </span>
            <AlertCircle className="h-4 w-4 text-purple-500" />
          </div>
          <div className={cn(
            "mt-2 text-xl font-black font-mono",
            totals.balance_tzs > 0 ? "text-purple-600 dark:text-purple-400" : "text-emerald-600 dark:text-emerald-400"
          )}>
            TZS {Math.round(totals.balance_tzs).toLocaleString("en-US")}
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {totals.balance_tzs > 0 ? "Pending local vendor / fuel payments" : "All local currency vouchers cleared"}
          </p>
        </div>
      </div>

      {/* Search and Category Filter Toolbar */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-muted/20 border border-border p-3 rounded-xl">
        <div className="flex items-center gap-2 w-full sm:w-auto">
          <div className="relative flex-1 sm:w-64">
            <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              placeholder="Search truck, description, payee..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="pl-8 h-8 text-xs bg-background"
            />
          </div>

          <Select value={categoryFilter} onValueChange={setCategoryFilter}>
            <SelectTrigger className="h-8 text-xs w-44 bg-background">
              <SelectValue placeholder="All Categories" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Categories ({entries.length})</SelectItem>
              {BUDGET_CATEGORIES.map((cat) => (
                <SelectItem key={cat} value={cat}>
                  {cat}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span>
            Showing <strong className="text-foreground">{filteredEntries.length}</strong> of{" "}
            {entries.length} items for <span className="font-semibold text-foreground">{date}</span>
          </span>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            onClick={loadEntries}
            title="Refresh Ledger"
          >
            <RefreshCw className="h-3 w-3" />
          </Button>
        </div>
      </div>

      {/* Main Daily Budget Ledger Table: Description, Expenses Code, Requested By, Amount/Amount Paid/Balance (Tsh & USD), Paid, Received By */}
      <div className="rounded-xl border border-border bg-card shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              {/* Top grouping header for Tsh and USD separation */}
              <tr className="bg-muted/80 border-b border-border text-[11px] uppercase tracking-wider font-extrabold text-foreground">
                <th colSpan={4} className="py-2 px-3 border-r border-border text-left">
                  Budget Request Details
                </th>
                <th colSpan={3} className="py-2 px-3 border-r border-border text-center bg-blue-500/10 text-blue-950 dark:text-blue-300">
                  Tanzanian Shillings (Tsh)
                </th>
                <th colSpan={3} className="py-2 px-3 border-r border-border text-center bg-emerald-500/10 text-emerald-950 dark:text-emerald-300">
                  US Dollars (USD $)
                </th>
                <th colSpan={3} className="py-2 px-3 text-left">
                  Settlement &amp; Verification
                </th>
              </tr>
              <tr className="bg-muted/40 border-b border-border text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                <th className="py-3 px-3 min-w-[200px]">Description</th>
                <th className="py-3 px-3 min-w-[145px]">Expenses For</th>
                <th className="py-3 px-3 min-w-[115px]">Expenses Code</th>
                <th className="py-3 px-3 min-w-[125px] border-r border-border">Requested By</th>

                {/* Tsh (TZS) Columns */}
                <th className="py-3 px-3 text-right min-w-[105px] bg-blue-500/5 text-blue-900 dark:text-blue-300">
                  Amount (Tsh)
                </th>
                <th className="py-3 px-3 text-right min-w-[105px] bg-blue-500/5 text-blue-900 dark:text-blue-300">
                  Amount Paid (Tsh)
                </th>
                <th className="py-3 px-3 text-right min-w-[105px] bg-blue-500/10 text-blue-950 dark:text-blue-200 border-r border-border font-extrabold">
                  Balance (Tsh)
                </th>

                {/* USD Columns */}
                <th className="py-3 px-3 text-right min-w-[95px] bg-emerald-500/5 text-emerald-900 dark:text-emerald-300">
                  Amount (USD)
                </th>
                <th className="py-3 px-3 text-right min-w-[105px] bg-emerald-500/5 text-emerald-900 dark:text-emerald-300">
                  Amount Paid (USD)
                </th>
                <th className="py-3 px-3 text-right min-w-[95px] bg-emerald-500/10 text-emerald-950 dark:text-emerald-200 border-r border-border font-extrabold">
                  Balance (USD)
                </th>

                <th className="py-3 px-3 text-center min-w-[90px]">Paid</th>
                <th className="py-3 px-3 min-w-[130px]">Received By</th>
                <th className="py-3 px-2 text-center w-20">Actions</th>
              </tr>
            </thead>

            <tbody className="divide-y divide-border font-sans">
              {filteredEntries.length === 0 ? (
                <tr>
                  <td colSpan={13} className="py-12 text-center text-muted-foreground">
                    <p className="text-sm font-semibold">No budget line items recorded for this date.</p>
                    <p className="text-xs mt-1">
                      Click &quot;Add Expense Line&quot; or &quot;Import Excel&quot; above to add budget entries in Tsh and USD — all lines automatically appear in Download Excel (.xlsx).
                    </p>
                  </td>
                </tr>
              ) : (
                filteredEntries.map((row) => {
                  const settlement = computeDailyBudgetSettlement(row);
                  return (
                    <tr key={row.id} className="hover:bg-muted/30 transition-colors group">
                      {/* 1. DESCRIPTION */}
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-semibold text-foreground">{row.description}</span>
                          {row.trip_id && (
                            <Badge variant="outline" className="text-[9px] font-mono border-primary/30 text-primary bg-primary/5 py-0 px-1.5 gap-1">
                              <Route className="h-2.5 w-2.5" />
                              Trip
                            </Badge>
                          )}
                        </div>
                        <div className="flex items-center gap-2 mt-0.5 text-[10px] text-muted-foreground flex-wrap">
                          {row.truck_no && row.truck_no !== "--" && (
                            <span className="inline-flex items-center gap-0.5 font-mono font-semibold text-foreground/80">
                              <Truck className="h-2.5 w-2.5" /> {row.truck_no}
                            </span>
                          )}
                          <span>{row.category}</span>
                        </div>
                        {row.notes && <div className="text-[10px] text-muted-foreground mt-0.5">{row.notes}</div>}
                      </td>

                      {/* 2. EXPENSES FOR */}
                      <td className="py-2.5 px-3 text-foreground">
                        {row.expenses_for && row.expenses_for !== "--" ? (
                          <span>{row.expenses_for}</span>
                        ) : (
                          <span className="text-muted-foreground">--</span>
                        )}
                      </td>

                      {/* 3. EXPENSES CODE */}
                      <td className="py-2.5 px-3">
                        <Badge variant="outline" className="text-[10px] font-mono font-bold bg-muted/40">
                          {row.expenses_code || suggestExpenseCode(row.category)}
                        </Badge>
                      </td>

                      {/* 3. REQUESTED BY */}
                      <td className="py-2.5 px-3 border-r border-border font-medium text-foreground">
                        {row.requested_by && row.requested_by !== "--" ? (
                          <span className="inline-flex items-center gap-1">
                            <User className="h-3 w-3 text-muted-foreground shrink-0" />
                            <span>{row.requested_by}</span>
                          </span>
                        ) : (
                          <span className="text-muted-foreground">--</span>
                        )}
                      </td>

                      {/* 4. AMOUNT (Tsh) */}
                      <td className="py-2.5 px-3 text-right font-mono font-medium bg-blue-500/5">
                        {row.amount_tzs > 0 ? (
                          Math.round(row.amount_tzs).toLocaleString("en-US")
                        ) : (
                          <span className="text-muted-foreground/50">-</span>
                        )}
                      </td>

                      {/* 5. AMOUNT PAID (Tsh) */}
                      <td className="py-2.5 px-3 text-right font-mono font-medium bg-blue-500/5 text-blue-800 dark:text-blue-400">
                        {row.paid_tzs > 0 ? (
                          Math.round(row.paid_tzs).toLocaleString("en-US")
                        ) : (
                          <span className="text-muted-foreground/50">-</span>
                        )}
                      </td>

                      {/* 6. BALANCE (Tsh) */}
                      <td className="py-2.5 px-3 text-right font-mono font-bold border-r border-border bg-blue-500/10">
                        {row.balance_tzs > 0 ? (
                          <span className="text-purple-600 dark:text-purple-400">
                            {Math.round(row.balance_tzs).toLocaleString("en-US")}
                          </span>
                        ) : row.amount_tzs > 0 ? (
                          <span className="text-emerald-600 dark:text-emerald-400 font-bold">0</span>
                        ) : (
                          <span className="text-muted-foreground/50">-</span>
                        )}
                      </td>

                      {/* 7. AMOUNT (USD) */}
                      <td className="py-2.5 px-3 text-right font-mono font-medium bg-emerald-500/5">
                        {row.amount_usd > 0 ? (
                          `$${row.amount_usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                        ) : (
                          <span className="text-muted-foreground/50">-</span>
                        )}
                      </td>

                      {/* 8. AMOUNT PAID (USD) */}
                      <td className="py-2.5 px-3 text-right font-mono font-medium bg-emerald-500/5 text-emerald-800 dark:text-emerald-400">
                        {row.paid_usd > 0 ? (
                          `$${row.paid_usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                        ) : (
                          <span className="text-muted-foreground/50">-</span>
                        )}
                      </td>

                      {/* 9. BALANCE (USD) */}
                      <td className="py-2.5 px-3 text-right font-mono font-bold border-r border-border bg-emerald-500/10">
                        {row.balance_usd > 0 ? (
                          <span className="text-amber-600 dark:text-amber-400">
                            ${row.balance_usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </span>
                        ) : row.amount_usd > 0 ? (
                          <span className="text-emerald-600 dark:text-emerald-400 font-bold">$0.00</span>
                        ) : (
                          <span className="text-muted-foreground/50">-</span>
                        )}
                      </td>

                      {/* 10. PAID STATUS */}
                      <td className="py-2.5 px-3 text-center">
                        {settlement.paidStatus === "paid" ? (
                          <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 text-[10px] font-bold">
                            Paid
                          </Badge>
                        ) : settlement.paidStatus === "partial" ? (
                          <div className="flex flex-col items-center gap-1">
                            <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 text-[10px] font-bold">
                              Partial
                            </Badge>
                            <button
                              type="button"
                              onClick={() => handleMarkPaid(row)}
                              className="text-[10px] text-primary hover:underline font-semibold cursor-pointer"
                            >
                              Mark Paid
                            </button>
                          </div>
                        ) : (
                          <div className="flex flex-col items-center gap-1">
                            <Badge variant="outline" className="text-[10px] text-rose-600 border-rose-500/30 bg-rose-500/10 font-bold">
                              Unpaid
                            </Badge>
                            <button
                              type="button"
                              onClick={() => handleMarkPaid(row)}
                              className="text-[10px] text-primary hover:underline font-semibold cursor-pointer"
                            >
                              Mark Paid
                            </button>
                          </div>
                        )}
                      </td>

                      {/* 11. RECEIVED BY */}
                      <td className="py-2.5 px-3 font-medium text-foreground">
                        {row.received_by && row.received_by !== "--" ? (
                          <span className="inline-flex items-center gap-1">
                            <CheckCircle className="h-3 w-3 text-emerald-500 shrink-0" />
                            <span>{row.received_by}</span>
                          </span>
                        ) : (
                          <span className="text-muted-foreground">--</span>
                        )}
                      </td>

                      {/* 12. Row Actions */}
                      <td className="py-2.5 px-2 text-center">
                        <div className="flex items-center justify-center gap-1 opacity-80 group-hover:opacity-100 transition-opacity">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-6 w-6 text-muted-foreground hover:text-foreground"
                            onClick={() => handleEditClick(row)}
                            title="Edit Line"
                          >
                            <Edit2 className="h-3 w-3" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-6 w-6 text-rose-500 hover:text-rose-600 hover:bg-rose-500/10"
                            onClick={() => handleDeleteEntry(row.id)}
                            title="Delete Line"
                          >
                            <Trash2 className="h-3 w-3" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>

            {/* Totals Summary Row */}
            {filteredEntries.length > 0 && (
              <tfoot>
                <tr className="bg-muted/90 border-t-2 border-border font-extrabold text-foreground">
                  <td colSpan={4} className="py-3 px-3 text-right uppercase tracking-wider text-[11px] border-r border-border">
                    Daily Totals ({filteredEntries.length} lines):
                  </td>

                  {/* TZS Totals */}
                  <td className="py-3 px-3 text-right font-mono text-blue-950 dark:text-blue-200 bg-blue-500/15">
                    {Math.round(totals.amount_tzs).toLocaleString("en-US")}
                  </td>
                  <td className="py-3 px-3 text-right font-mono text-blue-900 dark:text-blue-300 bg-blue-500/15">
                    {Math.round(totals.paid_tzs).toLocaleString("en-US")}
                  </td>
                  <td className="py-3 px-3 text-right font-mono border-r border-border bg-blue-500/20 text-blue-950 dark:text-blue-100">
                    {Math.round(totals.balance_tzs).toLocaleString("en-US")}
                  </td>

                  {/* USD Totals */}
                  <td className="py-3 px-3 text-right font-mono text-emerald-950 dark:text-emerald-200 bg-emerald-500/15">
                    ${totals.amount_usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </td>
                  <td className="py-3 px-3 text-right font-mono text-emerald-900 dark:text-emerald-300 bg-emerald-500/15">
                    ${totals.paid_usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </td>
                  <td className="py-3 px-3 text-right font-mono border-r border-border bg-emerald-500/20 text-emerald-950 dark:text-emerald-100">
                    ${totals.balance_usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </td>

                  <td colSpan={3} className="py-3 px-3 text-muted-foreground text-[10px]">
                    Ledger verified
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>

      {/* Off-screen Sheet for Landscape PDF Capture */}
      {exportingPdf && (
        <div
          ref={pdfSheetRef}
          style={{ position: "fixed", left: "-10000px", top: 0, width: "1200px" }}
          className="bg-white text-slate-900 p-8 font-sans space-y-5"
        >
          <div className="border-b-2 border-slate-900 pb-3 flex justify-between items-start">
            <div>
              <h1 className="text-xl font-black uppercase tracking-wider">
                {organisation?.name || "LOGISTIXWARE LOGISTICS"}
              </h1>
              <h2 className="text-sm font-bold text-slate-700">
                DAILY BUDGET &amp; DISBURSEMENT LEDGER (TSH &amp; USD)
              </h2>
            </div>
            <div className="text-right text-xs font-mono">
              <div><strong>Budget Date:</strong> {date}</div>
              <div><strong>Generated:</strong> {new Date().toLocaleDateString()}</div>
            </div>
          </div>

          <table className="w-full text-[11px] border border-slate-900 border-collapse">
            <thead>
              <tr className="bg-slate-200 border-b border-slate-900 text-[10px] uppercase font-bold">
                <th className="p-2 border border-slate-900 text-left">Description</th>
                <th className="p-2 border border-slate-900 text-left">Expenses For</th>
                <th className="p-2 border border-slate-900 text-left">Expenses Code</th>
                <th className="p-2 border border-slate-900 text-left">Requested By</th>
                <th className="p-2 border border-slate-900 text-right">Amount (Tsh)</th>
                <th className="p-2 border border-slate-900 text-right">Amt Paid (Tsh)</th>
                <th className="p-2 border border-slate-900 text-right">Balance (Tsh)</th>
                <th className="p-2 border border-slate-900 text-right">Amount (USD)</th>
                <th className="p-2 border border-slate-900 text-right">Amt Paid (USD)</th>
                <th className="p-2 border border-slate-900 text-right">Balance (USD)</th>
                <th className="p-2 border border-slate-900 text-center">Paid</th>
                <th className="p-2 border border-slate-900 text-left">Received By</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((item, idx) => {
                const st = computeDailyBudgetSettlement(item);
                return (
                  <tr key={idx} className="border-b border-slate-400">
                    <td className="p-1.5 border border-slate-400 font-semibold">{item.description}</td>
                    <td className="p-1.5 border border-slate-400">{item.expenses_for || "--"}</td>
                    <td className="p-1.5 border border-slate-400 font-mono">{item.expenses_code || suggestExpenseCode(item.category)}</td>
                    <td className="p-1.5 border border-slate-400">{item.requested_by || "--"}</td>
                    <td className="p-1.5 border border-slate-400 text-right font-mono">{item.amount_tzs > 0 ? Math.round(item.amount_tzs).toLocaleString() : "-"}</td>
                    <td className="p-1.5 border border-slate-400 text-right font-mono">{item.paid_tzs > 0 ? Math.round(item.paid_tzs).toLocaleString() : "-"}</td>
                    <td className="p-1.5 border border-slate-400 text-right font-mono font-bold">{item.amount_tzs > 0 ? Math.round(item.balance_tzs).toLocaleString() : "-"}</td>
                    <td className="p-1.5 border border-slate-400 text-right font-mono">{item.amount_usd > 0 ? `$${item.amount_usd.toFixed(2)}` : "-"}</td>
                    <td className="p-1.5 border border-slate-400 text-right font-mono">{item.paid_usd > 0 ? `$${item.paid_usd.toFixed(2)}` : "-"}</td>
                    <td className="p-1.5 border border-slate-400 text-right font-mono font-bold">{item.amount_usd > 0 ? `$${item.balance_usd.toFixed(2)}` : "-"}</td>
                    <td className="p-1.5 border border-slate-400 text-center font-bold uppercase">{st.paidStatus}</td>
                    <td className="p-1.5 border border-slate-400">{item.received_by || "--"}</td>
                  </tr>
                );
              })}
              <tr className="font-black bg-slate-100 border-t-2 border-slate-900">
                <td colSpan={4} className="p-2 border border-slate-900 text-right">TOTALS:</td>
                <td className="p-2 border border-slate-900 text-right font-mono">{Math.round(totals.amount_tzs).toLocaleString()}</td>
                <td className="p-2 border border-slate-900 text-right font-mono">{Math.round(totals.paid_tzs).toLocaleString()}</td>
                <td className="p-2 border border-slate-900 text-right font-mono">{Math.round(totals.balance_tzs).toLocaleString()}</td>
                <td className="p-2 border border-slate-900 text-right font-mono">${totals.amount_usd.toFixed(2)}</td>
                <td className="p-2 border border-slate-900 text-right font-mono">${totals.paid_usd.toFixed(2)}</td>
                <td className="p-2 border border-slate-900 text-right font-mono">${totals.balance_usd.toFixed(2)}</td>
                <td colSpan={2} className="p-2 border border-slate-900 text-center">—</td>
              </tr>
            </tbody>
          </table>

          <div className="grid grid-cols-4 gap-4 pt-10 text-xs text-center">
            <div className="border-t border-slate-900 pt-2"><p className="font-bold">Prepared By</p></div>
            <div className="border-t border-slate-900 pt-2"><p className="font-bold">Reviewed By</p></div>
            <div className="border-t border-slate-900 pt-2"><p className="font-bold">Approved By (GM)</p></div>
            <div className="border-t border-slate-900 pt-2"><p className="font-bold">Disbursed / Cashier</p></div>
          </div>
        </div>
      )}

      {/* Printable Corporate Voucher / Audit Sheet (Visible on Print) */}
      <div className="hidden print:block font-sans text-black p-6 space-y-6" ref={printRef}>
        <div className="border-b-2 border-black pb-4 flex justify-between items-center">
          <div>
            <h1 className="text-xl font-bold uppercase tracking-wider">
              {organisation?.name || "LOGISTIXWARE / MACHINECARE HUB"}
            </h1>
            <h2 className="text-sm font-semibold">DAILY FLEET OPERATING BUDGET &amp; DISBURSEMENT VOUCHER (TSH &amp; USD)</h2>
            <p className="text-xs text-gray-600">Cross-Border Transport &amp; Haulage Operations</p>
          </div>
          <div className="text-right text-xs">
            <p><strong>Date:</strong> {date}</p>
            <p><strong>Printed:</strong> {new Date().toLocaleString()}</p>
            <p><strong>Status:</strong> Approved Ledger</p>
          </div>
        </div>

        <table className="w-full text-xs border border-black border-collapse">
          <thead>
            <tr className="bg-gray-100 border-b border-black text-[10px]">
              <th className="p-2 border border-black text-left">DESCRIPTION</th>
              <th className="p-2 border border-black text-left">EXPENSES FOR</th>
              <th className="p-2 border border-black text-left">EXPENSES CODE</th>
              <th className="p-2 border border-black text-left">REQUESTED BY</th>
              <th className="p-2 border border-black text-right">AMOUNT (TSH)</th>
              <th className="p-2 border border-black text-right">AMOUNT PAID (TSH)</th>
              <th className="p-2 border border-black text-right">BALANCE (TSH)</th>
              <th className="p-2 border border-black text-right">AMOUNT (USD)</th>
              <th className="p-2 border border-black text-right">AMOUNT PAID (USD)</th>
              <th className="p-2 border border-black text-right">BALANCE (USD)</th>
              <th className="p-2 border border-black text-center">PAID</th>
              <th className="p-2 border border-black text-left">RECEIVED BY</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((item, idx) => {
              const st = computeDailyBudgetSettlement(item);
              return (
                <tr key={idx} className="border-b border-black">
                  <td className="p-1.5 border border-black font-medium">{item.description}</td>
                  <td className="p-1.5 border border-black">{item.expenses_for || "--"}</td>
                  <td className="p-1.5 border border-black font-mono">{item.expenses_code || suggestExpenseCode(item.category)}</td>
                  <td className="p-1.5 border border-black">{item.requested_by || "--"}</td>
                  <td className="p-1.5 border border-black text-right font-mono">{item.amount_tzs > 0 ? Math.round(item.amount_tzs).toLocaleString() : "-"}</td>
                  <td className="p-1.5 border border-black text-right font-mono">{item.paid_tzs > 0 ? Math.round(item.paid_tzs).toLocaleString() : "-"}</td>
                  <td className="p-1.5 border border-black text-right font-mono font-bold">{item.amount_tzs > 0 ? Math.round(item.balance_tzs).toLocaleString() : "-"}</td>
                  <td className="p-1.5 border border-black text-right font-mono">{item.amount_usd > 0 ? `$${item.amount_usd.toFixed(2)}` : "-"}</td>
                  <td className="p-1.5 border border-black text-right font-mono">{item.paid_usd > 0 ? `$${item.paid_usd.toFixed(2)}` : "-"}</td>
                  <td className="p-1.5 border border-black text-right font-mono font-bold">{item.amount_usd > 0 ? `$${item.balance_usd.toFixed(2)}` : "-"}</td>
                  <td className="p-1.5 border border-black text-center uppercase font-bold">{st.paidStatus}</td>
                  <td className="p-1.5 border border-black">{item.received_by}</td>
                </tr>
              );
            })}
            <tr className="font-bold bg-gray-100 border-t-2 border-black">
              <td colSpan={4} className="p-2 border border-black text-right">TOTALS:</td>
              <td className="p-2 border border-black text-right font-mono">{Math.round(totals.amount_tzs).toLocaleString()}</td>
              <td className="p-2 border border-black text-right font-mono">{Math.round(totals.paid_tzs).toLocaleString()}</td>
              <td className="p-2 border border-black text-right font-mono">{Math.round(totals.balance_tzs).toLocaleString()}</td>
              <td className="p-2 border border-black text-right font-mono">${totals.amount_usd.toFixed(2)}</td>
              <td className="p-2 border border-black text-right font-mono">${totals.paid_usd.toFixed(2)}</td>
              <td className="p-2 border border-black text-right font-mono">${totals.balance_usd.toFixed(2)}</td>
              <td colSpan={2} className="p-2 border border-black">-</td>
            </tr>
          </tbody>
        </table>

        {/* Corporate Signatures */}
        <div className="grid grid-cols-4 gap-4 pt-12 text-xs text-center">
          <div className="border-t border-black pt-2">
            <p className="font-bold">Prepared By</p>
            <p className="text-[10px] text-gray-500">Fleet Operations Officer</p>
          </div>
          <div className="border-t border-black pt-2">
            <p className="font-bold">Verified By</p>
            <p className="text-[10px] text-gray-500">Workshop & Transport Lead</p>
          </div>
          <div className="border-t border-black pt-2">
            <p className="font-bold">Authorized By</p>
            <p className="text-[10px] text-gray-500">Finance Manager / Director</p>
          </div>
          <div className="border-t border-black pt-2">
            <p className="font-bold">Disbursed / Cashier</p>
            <p className="text-[10px] text-gray-500">Accounts & Cash Office</p>
          </div>
        </div>
      </div>

      {/* Add / Edit Daily Expense Line Modal */}
      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {editingId ? "Edit Daily Budget Line" : "New Daily Expense Voucher Line"}
            </DialogTitle>
            <DialogDescription>
              Record an itemized budget line with automatic balance tracking in USD and TZS.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSaveEntry} className="space-y-4 py-2">
            {/* 1. Description, Expenses For, Expenses Code & Requested By */}
            <div className="space-y-1.5">
              <Label className="text-xs font-bold">DESCRIPTION *</Label>
              <Input
                placeholder="e.g. Fuel Diesel 350L - ASAS FUEL, Tunduma Border Transit, Driver Posho"
                value={formData.description}
                onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                className="text-xs"
                required
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">EXPENSES FOR</Label>
                <Input
                  placeholder="e.g. Truck T 482 DXK, Office, Dar–Lubumbashi Trip"
                  value={formData.expenses_for}
                  onChange={(e) => setFormData({ ...formData, expenses_for: e.target.value })}
                  className="text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold">EXPENSES CODE *</Label>
                <Input
                  placeholder="e.g. EXP-FUEL, EXP-POSHO, EXP-BORDER"
                  value={formData.expenses_code}
                  onChange={(e) => setFormData({ ...formData, expenses_code: e.target.value.toUpperCase() })}
                  className="text-xs font-mono uppercase"
                  list="daily-expense-codes-datalist"
                />
                <datalist id="daily-expense-codes-datalist">
                  {EXPENSE_CODE_PRESETS.map((p) => (
                    <option key={p.code} value={p.code}>
                      {p.code} — {p.label}
                    </option>
                  ))}
                </datalist>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold">REQUESTED BY</Label>
                <Input
                  placeholder="e.g. Fleet Ops Officer / Driver / Manager"
                  value={formData.requested_by}
                  onChange={(e) => setFormData({ ...formData, requested_by: e.target.value })}
                  className="text-xs"
                />
              </div>
            </div>

            {/* 2. Category, Truck No & Link Active Trip */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Category</Label>
                <Select
                  value={formData.category}
                  onValueChange={(val) =>
                    setFormData((prev) => ({
                      ...prev,
                      category: val,
                      expenses_code: suggestExpenseCode(val),
                    }))
                  }
                >
                  <SelectTrigger className="text-xs">
                    <SelectValue placeholder="Select Category" />
                  </SelectTrigger>
                  <SelectContent>
                    {BUDGET_CATEGORIES.map((c) => (
                      <SelectItem key={c} value={c}>
                        {c}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold">TRUCK NO / VEHICLE</Label>
                <div className="relative">
                  <Input
                    placeholder="e.g. T 482 DXK or select below"
                    value={formData.truck_no}
                    onChange={(e) => setFormData({ ...formData, truck_no: e.target.value })}
                    className="text-xs"
                    list="daily-trucks-datalist"
                  />
                  <datalist id="daily-trucks-datalist">
                    {vehicles.map((v) => (
                      <option key={v.id} value={v.plate_number}>
                        {v.name}
                      </option>
                    ))}
                  </datalist>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold">LINK ACTIVE TRIP (OPTIONAL)</Label>
                <Select
                  value={formData.trip_id || "none"}
                  onValueChange={(val) => setFormData({ ...formData, trip_id: val === "none" ? "" : val })}
                >
                  <SelectTrigger className="text-xs">
                    <SelectValue placeholder="Not linked to trip" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">-- General Fleet (No Trip) --</SelectItem>
                    {activeTrips.map((t) => (
                      <SelectItem key={t.id} value={t.id}>
                        {t.machine_name ? `${t.machine_name}: ` : ""}{t.origin} → {t.destination}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* TZS Section: AMOUNT (Tsh), AMOUNT PAID (Tsh), BALANCE (Tsh) */}
            <div className="rounded-lg border border-blue-500/20 bg-blue-500/5 p-3 space-y-2">
              <div className="text-[11px] font-bold text-blue-800 dark:text-blue-300 uppercase flex items-center justify-between gap-2">
                <span>Tanzanian Shillings (Tsh)</span>
                <div className="flex items-center gap-2">
                  {Number(formData.amount_tzs) > 0 && (
                    <button
                      type="button"
                      onClick={() => setFormData((prev) => ({ ...prev, paid_tzs: prev.amount_tzs }))}
                      className="text-[10px] font-semibold text-blue-700 dark:text-blue-300 hover:underline flex items-center gap-0.5 cursor-pointer"
                    >
                      <CheckCheck className="h-3 w-3" /> Paid Full
                    </button>
                  )}
                  <span className="font-mono text-xs">
                    Balance: Tsh {Math.round(modalBalanceTzs).toLocaleString()}
                  </span>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div className="space-y-1">
                  <Label className="text-[10px] font-bold text-blue-900 dark:text-blue-300">
                    AMOUNT (Tsh)
                  </Label>
                  <Input
                    type="number"
                    step="1"
                    min="0"
                    placeholder="0"
                    value={formData.amount_tzs}
                    onChange={(e) => setFormData({ ...formData, amount_tzs: e.target.value })}
                    className="text-xs bg-background font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[10px] font-bold text-blue-900 dark:text-blue-300">
                    AMOUNT PAID (Tsh)
                  </Label>
                  <Input
                    type="number"
                    step="1"
                    min="0"
                    placeholder="0"
                    value={formData.paid_tzs}
                    onChange={(e) => setFormData({ ...formData, paid_tzs: e.target.value })}
                    className="text-xs bg-background font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[10px] font-bold text-blue-900 dark:text-blue-300">
                    BALANCE (Tsh)
                  </Label>
                  <div className="h-9 rounded-md border border-border bg-muted/60 px-3 flex items-center font-mono text-xs font-bold text-foreground">
                    Tsh {Math.round(modalBalanceTzs).toLocaleString()}
                  </div>
                </div>
              </div>
            </div>

            {/* USD Section: AMOUNT (USD), AMOUNT PAID (USD), BALANCE (USD) */}
            <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-3 space-y-2">
              <div className="text-[11px] font-bold text-emerald-800 dark:text-emerald-300 uppercase flex items-center justify-between gap-2">
                <span>US Dollars (USD $)</span>
                <div className="flex items-center gap-2">
                  {Number(formData.amount_usd) > 0 && (
                    <button
                      type="button"
                      onClick={() => setFormData((prev) => ({ ...prev, paid_usd: prev.amount_usd }))}
                      className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-300 hover:underline flex items-center gap-0.5 cursor-pointer"
                    >
                      <CheckCheck className="h-3 w-3" /> Paid Full
                    </button>
                  )}
                  <span className="font-mono text-xs">
                    Balance: ${modalBalanceUsd.toFixed(2)}
                  </span>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div className="space-y-1">
                  <Label className="text-[10px] font-bold text-emerald-900 dark:text-emerald-300">
                    AMOUNT (USD)
                  </Label>
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="0.00"
                    value={formData.amount_usd}
                    onChange={(e) => setFormData({ ...formData, amount_usd: e.target.value })}
                    className="text-xs bg-background font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[10px] font-bold text-emerald-900 dark:text-emerald-300">
                    AMOUNT PAID (USD)
                  </Label>
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="0.00"
                    value={formData.paid_usd}
                    onChange={(e) => setFormData({ ...formData, paid_usd: e.target.value })}
                    className="text-xs bg-background font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-[10px] font-bold text-emerald-900 dark:text-emerald-300">
                    BALANCE (USD)
                  </Label>
                  <div className="h-9 rounded-md border border-border bg-muted/60 px-3 flex items-center font-mono text-xs font-bold text-foreground">
                    ${modalBalanceUsd.toFixed(2)}
                  </div>
                </div>
              </div>
            </div>

            {/* 9B. Statutory Withholding Tax (WHT) Helper */}
            <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <div>
                  <label className="text-xs font-bold text-foreground flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={formData.wht_applicable}
                      onChange={(e) => setFormData({ ...formData, wht_applicable: e.target.checked })}
                      className="rounded border-border text-primary focus:ring-primary h-3.5 w-3.5"
                    />
                    <span>Apply Statutory Withholding Tax (WHT)</span>
                  </label>
                  <p className="text-[10px] text-muted-foreground">
                    Auto-withhold tax for TRA remittance (e.g. 10% on Yard/Depot Rent, 5% on Outside Workshop & Labour).
                  </p>
                </div>
                {formData.wht_applicable && (
                  <div className="flex items-center gap-1">
                    <Select
                      value={formData.wht_rate_pct}
                      onValueChange={(val) => setFormData({ ...formData, wht_rate_pct: val })}
                    >
                      <SelectTrigger className="h-7 text-xs w-28 font-mono bg-background">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="10">10% (Rent)</SelectItem>
                        <SelectItem value="5">5% (Services)</SelectItem>
                        <SelectItem value="2">2% (Goods)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>

              {formData.wht_applicable && formData.amount_tzs && (
                <div className="pt-2 border-t border-amber-500/20 grid grid-cols-3 gap-2 text-[11px] font-mono">
                  <div>
                    <span className="text-muted-foreground block text-[9px] uppercase">Gross Expense:</span>
                    <span className="font-bold text-foreground">
                      TZS {Math.round(parseFloat(formData.amount_tzs) || 0).toLocaleString()}
                    </span>
                  </div>
                  <div className="text-amber-700 dark:text-amber-400">
                    <span className="text-muted-foreground block text-[9px] uppercase">WHT ({formData.wht_rate_pct}% TRA):</span>
                    <span className="font-bold">
                      - TZS {Math.round(((parseFloat(formData.amount_tzs) || 0) * (parseFloat(formData.wht_rate_pct) || 0)) / 100).toLocaleString()}
                    </span>
                  </div>
                  <div className="text-emerald-700 dark:text-emerald-400">
                    <span className="text-muted-foreground block text-[9px] uppercase">Net Disbursed:</span>
                    <span className="font-bold">
                      TZS {Math.round(
                        (parseFloat(formData.amount_tzs) || 0) -
                        ((parseFloat(formData.amount_tzs) || 0) * (parseFloat(formData.wht_rate_pct) || 0)) / 100
                      ).toLocaleString()}
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* 10. RECEIVED BY & Extra */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">RECEIVED BY (Payee / Driver / Vendor)</Label>
                <Input
                  placeholder="e.g. Rashid Ally (Driver) / Puma Station"
                  value={formData.received_by}
                  onChange={(e) => setFormData({ ...formData, received_by: e.target.value })}
                  className="text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Payment Method</Label>
                <Select
                  value={formData.payment_method}
                  onValueChange={(val) => setFormData({ ...formData, payment_method: val })}
                >
                  <SelectTrigger className="text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cash">Cash on Hand</SelectItem>
                    <SelectItem value="bank">Bank Wire / TT</SelectItem>
                    <SelectItem value="mpesa">M-Pesa / Tigo Pesa / Airtel</SelectItem>
                    <SelectItem value="card">Fuel Card / Corporate Visa</SelectItem>
                    <SelectItem value="credit">Supplier Credit / Invoice</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-bold">Notes / Voucher Reference (Optional)</Label>
              <Input
                placeholder="e.g. Voucher #V-2026-081, Trip DAR-LUBUMBASHI"
                value={formData.notes}
                onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                className="text-xs"
              />
            </div>

            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setModalOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" size="sm" className="bg-primary text-primary-foreground font-bold">
                {editingId ? "Save Changes" : "Record Expense Line"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Apply Corridor Template Dialog */}
      <Dialog open={corridorModalOpen} onOpenChange={setCorridorModalOpen}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-bold">
              <Route className="h-5 w-5 text-emerald-600" />
              Auto-Fill Corridor Statutory & Route Budget
            </DialogTitle>
            <DialogDescription className="text-xs">
              Select a cross-border or domestic freight corridor to automatically pre-fill standardized statutory tolls, border clearing, weighbridges, and driver posho into the Daily Budget Ledger.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            {/* Corridor Selector */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="space-y-1.5 md:col-span-1">
                <Label className="text-xs font-bold">Transit Corridor Route</Label>
                <Select
                  value={selectedCorridorId}
                  onValueChange={(val) => {
                    setSelectedCorridorId(val);
                    setSelectedFeeIds({});
                  }}
                >
                  <SelectTrigger className="text-xs">
                    <SelectValue placeholder="Select Corridor" />
                  </SelectTrigger>
                  <SelectContent>
                    {allCorridors.map((c) => (
                      <SelectItem key={c.id} value={c.id} className="text-xs">
                        {c.flag} {c.name.split("(")[0].trim()} ({c.expenses.length} fees)
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Assign to Truck / Vehicle</Label>
                <Input
                  placeholder="e.g. T 482 DXK"
                  value={templateTruckNo}
                  onChange={(e) => setTemplateTruckNo(e.target.value)}
                  className="text-xs"
                  list="template-trucks-datalist"
                />
                <datalist id="template-trucks-datalist">
                  {vehicles.map((v) => (
                    <option key={v.id} value={v.plate_number}>
                      {v.name}
                    </option>
                  ))}
                </datalist>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold">Link Active Trip (Optional)</Label>
                <Select
                  value={templateTripId || "none"}
                  onValueChange={(val) => setTemplateTripId(val === "none" ? "" : val)}
                >
                  <SelectTrigger className="text-xs">
                    <SelectValue placeholder="Not linked to trip" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">-- General Fleet (No Trip) --</SelectItem>
                    {activeTrips.map((t) => (
                      <SelectItem key={t.id} value={t.id}>
                        {t.machine_name ? `${t.machine_name}: ` : ""}{t.origin} → {t.destination}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* Selected Corridor Overview */}
            {(() => {
              const corridor = allCorridors.find((c) => c.id === selectedCorridorId);
              if (!corridor) return null;

              const totalSelectedUsd = corridor.expenses.reduce(
                (sum, exp) => (selectedFeeIds[exp.id] !== false ? sum + (exp.defaultAmountUsd || 0) : sum),
                0
              );
              const totalSelectedTzs = corridor.expenses.reduce(
                (sum, exp) => (selectedFeeIds[exp.id] !== false ? sum + (exp.defaultAmountTzs || 0) : sum),
                0
              );
              const estDays = Math.max(1, Math.round(Number(corridor.estimatedRoundtripHours || 48) / 24));

              return (
                <div className="space-y-3">
                  <div className="flex items-center justify-between p-3 rounded-lg bg-muted/50 border border-border">
                    <div>
                      <div className="text-xs font-bold flex items-center gap-1.5">
                        <MapPin className="h-3.5 w-3.5 text-primary" />
                        {corridor.name}
                      </div>
                      <div className="text-[11px] text-muted-foreground mt-0.5">
                        Pass: {corridor.borderPost} · Est. Turnaround: {estDays} {estDays === 1 ? "Day" : "Days"}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-xs font-bold font-mono text-emerald-600 dark:text-emerald-400">
                        ${totalSelectedUsd.toFixed(2)} USD
                      </div>
                      <div className="text-[11px] font-bold font-mono text-blue-600 dark:text-blue-400">
                        {Math.round(totalSelectedTzs).toLocaleString()} TZS
                      </div>
                    </div>
                  </div>

                  {/* Checklist of corridor fees */}
                  <div className="border border-border rounded-lg overflow-hidden">
                    <div className="flex items-center justify-between bg-muted/70 px-3 py-2 text-xs font-bold border-b border-border">
                      <div className="flex items-center gap-2">
                        <span>Corridor Statutory Line Items ({corridor.expenses.length})</span>
                      </div>
                      <div className="flex items-center gap-2 text-[11px]">
                        <button
                          type="button"
                          onClick={() => {
                            const all: Record<string, boolean> = {};
                            corridor.expenses.forEach((e) => (all[e.id] = true));
                            setSelectedFeeIds(all);
                          }}
                          className="text-primary hover:underline font-semibold"
                        >
                          Select All
                        </button>
                        <span>·</span>
                        <button
                          type="button"
                          onClick={() => {
                            const none: Record<string, boolean> = {};
                            corridor.expenses.forEach((e) => (none[e.id] = false));
                            setSelectedFeeIds(none);
                          }}
                          className="text-muted-foreground hover:underline font-semibold"
                        >
                          Deselect All
                        </button>
                      </div>
                    </div>

                    <div className="max-h-64 overflow-y-auto divide-y divide-border text-xs">
                      {corridor.expenses.map((fee) => {
                        const isChecked = selectedFeeIds[fee.id] !== false;
                        return (
                          <label
                            key={fee.id}
                            className={cn(
                              "flex items-center justify-between p-2.5 hover:bg-muted/30 cursor-pointer transition-colors",
                              isChecked ? "bg-card" : "opacity-50"
                            )}
                          >
                            <div className="flex items-center gap-2.5">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={(e) =>
                                  setSelectedFeeIds({ ...selectedFeeIds, [fee.id]: e.target.checked })
                                }
                                className="h-4 w-4 rounded text-primary focus:ring-primary"
                              />
                              <div>
                                <span className="font-semibold text-foreground">{fee.title}</span>
                                <div className="text-[10px] text-muted-foreground flex items-center gap-1.5 mt-0.5">
                                  <Badge variant="outline" className="text-[9px] py-0 px-1 font-mono">
                                    {fee.category.toUpperCase()}
                                  </Badge>
                                  {fee.countryStage && <span>Stage: {fee.countryStage}</span>}
                                  {fee.notes && <span>· {fee.notes}</span>}
                                </div>
                              </div>
                            </div>
                            <div className="text-right font-mono text-xs font-semibold whitespace-nowrap">
                              {fee.defaultAmountUsd > 0 && (
                                <span className="text-emerald-700 dark:text-emerald-400 block">
                                  ${fee.defaultAmountUsd.toFixed(2)}
                                </span>
                              )}
                              {fee.defaultAmountTzs > 0 && (
                                <span className="text-blue-700 dark:text-blue-400 block text-[11px]">
                                  {Math.round(fee.defaultAmountTzs).toLocaleString()} TZS
                                </span>
                              )}
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                </div>
              );
            })()}

            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setCorridorModalOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={handleInsertCorridorTemplate}
                className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold gap-1.5"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Insert Selected Corridor Items into Ledger
              </Button>
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>

      {/* Excel Bulk Import Modal for Daily Budget (rolls up to Week -> Month -> Year) */}
      <Dialog open={importModalOpen} onOpenChange={setImportModalOpen}>
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileSpreadsheet className="h-5 w-5 text-emerald-600" />
              Import Daily Budget from Excel (.xlsx / .xls / .csv)
            </DialogTitle>
            <DialogDescription>
              Every imported row is recorded as a <strong>Daily Budget</strong> entry and automatically rolls up into <strong>Weekly → Monthly → Yearly</strong> spend totals, as well as <strong>Download Excel</strong>.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            {/* Daily Budget Date & Rollup Notice */}
            <div className="rounded-xl border border-blue-500/30 bg-blue-500/[0.05] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1 text-xs">
                <div className="font-bold text-foreground flex items-center gap-1.5">
                  <Badge className="bg-blue-600 text-white text-[10px] font-bold uppercase">Daily Budget</Badge>
                  <span>Auto-Rollup: Daily → Weekly → Monthly → Yearly Spend</span>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Set the Daily Budget date below (used when the Excel file has no <code className="font-mono">DATE</code> column, or override all rows to one day).
                </p>
                <label className="inline-flex items-center gap-2 pt-1 cursor-pointer text-[11px] font-medium text-foreground">
                  <input
                    type="checkbox"
                    checked={importUseRowDates}
                    onChange={(e) => setImportUseRowDates(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-border"
                  />
                  Use each row&apos;s <code className="font-mono">DATE</code> column when present (supports importing multiple Daily Budgets at once)
                </label>
              </div>

              <div className="shrink-0 space-y-1">
                <Label className="text-[11px] font-bold uppercase text-muted-foreground">Daily Budget Date</Label>
                <Input
                  type="date"
                  value={importTargetDate}
                  onChange={(e) => setImportTargetDate(e.target.value)}
                  className="h-8 w-40 text-xs font-mono bg-card"
                />
              </div>
            </div>

            {/* Step 1: Download Template & Upload Zone */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/[0.04] p-3.5">
              <div className="text-xs space-y-0.5">
                <div className="font-bold text-foreground">Need the exact Daily Budget Request Details Excel format?</div>
                <p className="text-muted-foreground">
                  Download the template with <code className="font-mono">DESCRIPTION</code>, <code className="font-mono">EXPENSES FOR</code>, <code className="font-mono">EXPENSES CODE</code>, <code className="font-mono">REQUESTED BY</code>, <code className="font-mono">AMOUNT (TSH)</code>, <code className="font-mono">AMOUNT (USD)</code>, <code className="font-mono">RECEIVED BY</code>, and <code className="font-mono">DATE</code> columns.
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleDownloadImportTemplate}
                className="shrink-0 gap-1.5 text-xs border-emerald-600/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10"
              >
                <Download className="h-3.5 w-3.5" />
                Download Template (.xlsx)
              </Button>
            </div>

            <div className="rounded-xl border-2 border-dashed border-border bg-muted/20 p-5 text-center space-y-2.5">
              <input
                ref={excelInputRef}
                type="file"
                accept=".xlsx,.xls,.csv,.tsv"
                onChange={handleExcelFileChange}
                className="hidden"
                id="daily-budget-excel-upload"
              />
              <div className="mx-auto h-10 w-10 rounded-full bg-primary/10 text-primary flex items-center justify-center">
                {importParsing ? <Loader2 className="h-5 w-5 animate-spin" /> : <Upload className="h-5 w-5" />}
              </div>
              <div>
                <p className="text-xs font-semibold text-foreground">
                  {importFileName ? `Selected file: ${importFileName}` : "Choose a Daily Budget Excel (.xlsx, .xls) or CSV file"}
                </p>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  Balances (Tsh &amp; USD), expense codes, and categories are calculated automatically; summary TOTAL rows are safely skipped.
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={importParsing}
                onClick={() => excelInputRef.current?.click()}
                className="gap-1.5 text-xs"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                {importFileName ? "Choose Different File" : "Browse Excel / CSV File"}
              </Button>
            </div>

            {/* Step 2: Live Preview of Parsed Daily Budget Lines */}
            {importPreviewRows.length > 0 && (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 font-semibold">
                      {importPreviewRows.length} Daily Budget line(s) ready
                    </Badge>
                    <span className="text-[11px] font-mono text-muted-foreground">
                      {importUseRowDates
                        ? `Dates: ${Array.from(new Set(importPreviewRows.map((r) => r.budget_date || importTargetDate))).sort().join(", ")}`
                        : `Daily Date: ${importTargetDate}`}
                    </span>
                    {importSkippedCount > 0 && (
                      <span className="text-[11px] text-muted-foreground">
                        ({importSkippedCount} blank/total row(s) skipped)
                      </span>
                    )}
                  </div>
                  <div className="font-mono text-[11px] font-bold text-foreground">
                    Total Tsh:{" "}
                    {Math.round(
                      importPreviewRows.reduce((s, r) => s + r.amount_tzs, 0)
                    ).toLocaleString()}{" "}
                    · Total USD: $
                    {importPreviewRows
                      .reduce((s, r) => s + r.amount_usd, 0)
                      .toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </div>
                </div>

                <div className="max-h-72 overflow-auto rounded-lg border border-border">
                  <table className="w-full text-[11px] text-left border-collapse">
                    <thead className="sticky top-0 bg-muted border-b border-border text-[10px] uppercase text-muted-foreground">
                      <tr>
                        <th className="py-2 px-2">Daily Date</th>
                        <th className="py-2 px-2.5">Description</th>
                        <th className="py-2 px-2">Expenses For</th>
                        <th className="py-2 px-2">Expenses Code</th>
                        <th className="py-2 px-2">Requested By</th>
                        <th className="py-2 px-2">Truck</th>
                        <th className="py-2 px-2 text-right">Amt (Tsh)</th>
                        <th className="py-2 px-2 text-right">Paid (Tsh)</th>
                        <th className="py-2 px-2 text-right">Amt (USD)</th>
                        <th className="py-2 px-2 text-right">Paid (USD)</th>
                        <th className="py-2 px-2">Received By</th>
                        <th className="py-2 px-1.5 text-center w-8"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border bg-card">
                      {importPreviewRows.map((r, idx) => (
                        <tr key={idx} className="hover:bg-muted/20">
                          <td className="py-1.5 px-2 font-mono whitespace-nowrap text-muted-foreground">
                            {importUseRowDates ? r.budget_date || importTargetDate : importTargetDate}
                          </td>
                          <td className="py-1.5 px-2.5 font-semibold text-foreground">{r.description}</td>
                          <td className="py-1.5 px-2 text-foreground">{r.expenses_for || "--"}</td>
                          <td className="py-1.5 px-2 font-mono">{r.expenses_code}</td>
                          <td className="py-1.5 px-2">{r.requested_by}</td>
                          <td className="py-1.5 px-2 font-mono">{r.truck_no}</td>
                          <td className="py-1.5 px-2 text-right font-mono">
                            {r.amount_tzs > 0 ? Math.round(r.amount_tzs).toLocaleString() : "-"}
                          </td>
                          <td className="py-1.5 px-2 text-right font-mono text-blue-700 dark:text-blue-400">
                            {r.paid_tzs > 0 ? Math.round(r.paid_tzs).toLocaleString() : "-"}
                          </td>
                          <td className="py-1.5 px-2 text-right font-mono">
                            {r.amount_usd > 0 ? `$${r.amount_usd.toFixed(2)}` : "-"}
                          </td>
                          <td className="py-1.5 px-2 text-right font-mono text-emerald-700 dark:text-emerald-400">
                            {r.paid_usd > 0 ? `$${r.paid_usd.toFixed(2)}` : "-"}
                          </td>
                          <td className="py-1.5 px-2">{r.received_by}</td>
                          <td className="py-1.5 px-1.5 text-center">
                            <button
                              type="button"
                              onClick={() =>
                                setImportPreviewRows((prev) => prev.filter((_, i) => i !== idx))
                              }
                              className="text-rose-500 hover:text-rose-700"
                              title="Remove row"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setImportModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={importPreviewRows.length === 0 || importSaving}
              onClick={() => void handleConfirmExcelImport()}
              className="gap-1.5 font-semibold"
            >
              {importSaving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CheckCircle className="h-3.5 w-3.5" />
              )}
              {importSaving
                ? "Importing Daily Budget..."
                : `Import ${importPreviewRows.length} Daily Budget Line(s)`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
