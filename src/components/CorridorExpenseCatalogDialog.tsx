import { useState, useMemo, useEffect } from "react";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  CROSS_BORDER_CORRIDORS,
  getAllCorridors,
  deleteCustomCorridor,
  isBuiltInCorridor,
  hasCustomCorridorOverride,
  getSavedExchangeRates,
  saveExchangeRates,
  getDefaultExchangeRates,
  DEFAULT_USD_TO_TZS_RATE,
  REGIONAL_CURRENCIES,
  formatCorridorAmount,
  formatTurnaroundDays,
  isPoshoCorridorExpense,
  buildCorridorPoshoExpenses,
  getCorridorOptionalExpenses,
  resolveCorridorExpenseAmounts,
  convertTzsToUsd,
  type CrossBorderCorridor,
} from "@/services/crossBorderCorridors";
import { CreateCrossBorderRouteModal } from "@/components/fleet/CreateCrossBorderRouteModal";
import {
  pushOrgSharedStoreKey,
  getActiveCloudSyncOrgId,
} from "@/services/orgCloudSyncService";
import {
  Search,
  Clock,
  MapPin,
  ArrowRight,
  TrendingUp,
  Landmark,
  Check,
  Plus,
  Pencil,
  Trash2,
  RotateCcw,
  Wallet,
  ChevronRight,
  DollarSign,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

export interface CorridorSelectionPayload {
  corridor: CrossBorderCorridor;
  selectedPoshoTzs?: number | null;
  selectedOptionalExpenseIds?: string[];
  exchangeRateTzs?: number;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelectCorridor?: (
    corridor: CrossBorderCorridor,
    details?: CorridorSelectionPayload
  ) => void;
}

interface BankSettings {
  bankName: string;
  accountName: string;
  accountNumberUsd: string;
  accountNumberTzs: string;
  swiftCode: string;
  branch: string;
  mobileMoneyName: string;
  mobileMoneyNumber: string;
  notes: string;
}

const EMPTY_BANK_SETTINGS: BankSettings = {
  bankName: "",
  accountName: "",
  accountNumberUsd: "",
  accountNumberTzs: "",
  swiftCode: "",
  branch: "",
  mobileMoneyName: "",
  mobileMoneyNumber: "",
  notes: "Please quote Trip Order / Invoice Reference number when making bank deposits or transfers.",
};

function loadCleanBankSettings(): BankSettings {
  try {
    const orgId = getActiveCloudSyncOrgId();
    const scopedKey = orgId ? `fleet_corridor_bank_settings_${orgId}` : "fleet_corridor_bank_settings";
    const saved =
      localStorage.getItem(scopedKey) ||
      localStorage.getItem("fleet_corridor_bank_settings");
    if (saved) {
      const parsed = JSON.parse(saved);
      // Ignore legacy fake demo defaults if never customized
      if (
        parsed?.accountName === "MachineCare Freight & Logistics Ltd" &&
        parsed?.accountNumberUsd === "0250-9921-88401"
      ) {
        return EMPTY_BANK_SETTINGS;
      }
      return { ...EMPTY_BANK_SETTINGS, ...parsed };
    }
  } catch {
    // ignore malformed storage entries
  }
  return EMPTY_BANK_SETTINGS;
}

const DISPLAY_RATE_CURRENCIES: Array<{
  curr: string;
  name: string;
  jurisdiction: string;
  primary?: boolean;
}> = [
  {
    curr: "TZS",
    name: "Tanzanian Shilling",
    jurisdiction: "Primary Trip, Posho & Invoice Rate (Tanzania)",
    primary: true,
  },
  { curr: "KES", name: "Kenyan Shilling", jurisdiction: "Horohoro / Mombasa corridor" },
  { curr: "UGX", name: "Ugandan Shilling", jurisdiction: "Mtukula / Kampala corridor" },
  { curr: "RWF", name: "Rwandan Franc", jurisdiction: "Rusumo / Kigali corridor" },
  { curr: "ZMW", name: "Zambian Kwacha", jurisdiction: "Tunduma / Nakonde & Zambia RDA tolls" },
  { curr: "MWK", name: "Malawian Kwacha", jurisdiction: "Kasumulo / Lilongwe / Blantyre" },
  { curr: "BWP", name: "Botswana Pula", jurisdiction: "Kazungula Bridge & Botswana transit" },
  { curr: "ZAR", name: "South African Rand", jurisdiction: "Martins Drift, Oshoek (Eswatini) & SA" },
  { curr: "CDF", name: "Congolese Franc", jurisdiction: "Kasumbalesa / Lubumbashi (DRC)" },
];

export function CorridorExpenseCatalogDialog({
  open,
  onOpenChange,
  onSelectCorridor,
}: Props) {
  const [routeModalOpen, setRouteModalOpen] = useState(false);
  const [editingCorridor, setEditingCorridor] = useState<CrossBorderCorridor | null>(null);
  const [corridorsVersion, setCorridorsVersion] = useState(0);

  useEffect(() => {
    const handleCorridorUpdate = () => setCorridorsVersion((v) => v + 1);
    const handleRatesUpdate = () => setRates(getSavedExchangeRates());
    window.addEventListener("mc_corridors_updated", handleCorridorUpdate);
    window.addEventListener("mc_exchange_rates_updated", handleRatesUpdate);
    return () => {
      window.removeEventListener("mc_corridors_updated", handleCorridorUpdate);
      window.removeEventListener("mc_exchange_rates_updated", handleRatesUpdate);
    };
  }, []);

  const allCorridors = useMemo(() => getAllCorridors(), [corridorsVersion, open]);
  const [selectedCorridorId, setSelectedCorridorId] = useState<string>(
    () => allCorridors[0]?.id || CROSS_BORDER_CORRIDORS[0].id
  );
  const [corridorSearch, setCorridorSearch] = useState("");
  const [expenseSearch, setExpenseSearch] = useState("");
  const [activeTab, setActiveTab] = useState<"catalog" | "rates" | "banking">("catalog");

  // Interactive Trip Preparation state for the currently viewed corridor
  const [selectedPoshoTierTzs, setSelectedPoshoTierTzs] = useState<number | null>(null);
  const [selectedExtraIds, setSelectedExtraIds] = useState<Set<string>>(new Set());

  // Persistent multi-currency exchange rates
  const [rates, setRates] = useState<Record<string, number>>(() => getSavedExchangeRates());
  const [bankSettings, setBankSettings] = useState<BankSettings>(() => loadCleanBankSettings());

  useEffect(() => {
    if (open) {
      setRates(getSavedExchangeRates());
      setBankSettings(loadCleanBankSettings());
    }
  }, [open]);

  const filteredCorridors = useMemo(() => {
    if (!corridorSearch.trim()) return allCorridors;
    const q = corridorSearch.toLowerCase();
    return allCorridors.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.borderPost.toLowerCase().includes(q) ||
        c.defaultOrigin.toLowerCase().includes(q) ||
        c.defaultDestination.toLowerCase().includes(q) ||
        c.country.toLowerCase().includes(q)
    );
  }, [allCorridors, corridorSearch]);

  const currentCorridor = useMemo(() => {
    return (
      allCorridors.find((c) => c.id === selectedCorridorId) ||
      allCorridors[0] ||
      CROSS_BORDER_CORRIDORS[0]
    );
  }, [allCorridors, selectedCorridorId]);

  // Reset Posho tier & extra selections cleanly whenever user switches corridors
  useEffect(() => {
    if (!currentCorridor) return;
    const defaultTier =
      currentCorridor.driverPosho?.tzsOptions?.[0] ??
      currentCorridor.driverPosho?.tzs ??
      null;
    setSelectedPoshoTierTzs(defaultTier);
    setSelectedExtraIds(new Set());
  }, [currentCorridor?.id]);

  const activeTzsRate = rates.TZS && rates.TZS > 0 ? rates.TZS : DEFAULT_USD_TO_TZS_RATE;

  const poshoExpenses = useMemo(
    () =>
      buildCorridorPoshoExpenses(
        currentCorridor,
        activeTzsRate,
        selectedPoshoTierTzs ?? undefined
      ),
    [currentCorridor, activeTzsRate, selectedPoshoTierTzs]
  );

  const optionalExpenses = useMemo(
    () => getCorridorOptionalExpenses(currentCorridor),
    [currentCorridor]
  );

  const combinedTableRows = useMemo(() => {
    const poshoMapped = poshoExpenses.map((item) => ({
      item,
      isPosho: true,
      resolved: resolveCorridorExpenseAmounts(item, rates),
    }));
    const optionalMapped = optionalExpenses.map((item) => ({
      item,
      isPosho: false,
      resolved: resolveCorridorExpenseAmounts(item, rates),
    }));
    const all = [...poshoMapped, ...optionalMapped];
    if (!expenseSearch.trim()) return all;
    const q = expenseSearch.toLowerCase();
    return all.filter(
      ({ item }) =>
        item.title.toLowerCase().includes(q) ||
        (item.notes && item.notes.toLowerCase().includes(q)) ||
        (item.countryStage && item.countryStage.toLowerCase().includes(q)) ||
        (item.localCurrency && item.localCurrency.toLowerCase().includes(q))
    );
  }, [poshoExpenses, optionalExpenses, rates, expenseSearch]);

  const summary = useMemo(() => {
    const poshoTzs = poshoExpenses
      .filter((e) => String(e.localCurrency || "TZS").toUpperCase() === "TZS")
      .reduce((s, e) => s + (Number(e.defaultAmountLocal ?? e.defaultAmountTzs) || 0), 0);
    const poshoUsdPortion = poshoExpenses
      .filter((e) => String(e.localCurrency || "").toUpperCase() === "USD")
      .reduce((s, e) => s + (Number(e.defaultAmountLocal ?? e.defaultAmountUsd) || 0), 0);
    const totalPoshoInTzs = poshoTzs + Math.round(poshoUsdPortion * activeTzsRate);

    let extraTzs = 0;
    let selectedExtrasCount = 0;
    for (const opt of optionalExpenses) {
      if (selectedExtraIds.has(opt.id)) {
        selectedExtrasCount++;
        extraTzs += resolveCorridorExpenseAmounts(opt, rates).amountTzs;
      }
    }

    const totalAppliedTzs = totalPoshoInTzs + extraTzs;
    const totalAppliedUsd = convertTzsToUsd(totalAppliedTzs, activeTzsRate);

    const poshoLabelParts: string[] = [];
    if (poshoTzs > 0) poshoLabelParts.push(`TZS ${poshoTzs.toLocaleString()}`);
    if (poshoUsdPortion > 0) poshoLabelParts.push(`$${poshoUsdPortion.toLocaleString()} USD`);
    const poshoLabel = poshoLabelParts.join(" + ") || "None set";

    return {
      poshoTzs,
      poshoUsdPortion,
      totalPoshoInTzs,
      poshoLabel,
      extraTzs,
      selectedExtrasCount,
      totalExtrasAvailable: optionalExpenses.length,
      totalAppliedTzs,
      totalAppliedUsd,
    };
  }, [poshoExpenses, optionalExpenses, selectedExtraIds, rates, activeTzsRate]);

  const toggleExtraExpense = (id: string) => {
    setSelectedExtraIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAllExtras = () => {
    if (selectedExtraIds.size === optionalExpenses.length) {
      setSelectedExtraIds(new Set());
    } else {
      setSelectedExtraIds(new Set(optionalExpenses.map((e) => e.id)));
    }
  };

  const handleSaveRates = () => {
    const saved = saveExchangeRates(rates);
    setRates(saved);
    toast.success(`Exchange rates saved (1 USD = ${saved.TZS.toLocaleString()} TZS) & synced to Trips!`);
    setActiveTab("catalog");
  };

  const handleResetRates = () => {
    const defaults = getDefaultExchangeRates();
    saveExchangeRates(defaults);
    setRates(defaults);
    toast.info("Exchange rates restored to regional defaults.");
  };

  const saveBankSettings = () => {
    try {
      const orgId = getActiveCloudSyncOrgId();
      const scopedKey = orgId ? `fleet_corridor_bank_settings_${orgId}` : "fleet_corridor_bank_settings";
      localStorage.setItem(scopedKey, JSON.stringify(bankSettings));
      pushOrgSharedStoreKey(orgId, "bank_settings", bankSettings);
      toast.success("Bank & Settlement accounts saved & synced across Waybills and Invoices!");
      setActiveTab("catalog");
    } catch {
      toast.error("Failed to save bank settings");
    }
  };

  const handleDeleteOrResetCorridor = () => {
    if (isBuiltInCorridor(currentCorridor.id)) {
      if (!window.confirm(`Restore "${currentCorridor.name}" back to its default preset values?`)) return;
      deleteCustomCorridor(currentCorridor.id);
      toast.success(`Restored "${currentCorridor.name}" to default values.`);
    } else {
      if (!window.confirm(`Delete custom route "${currentCorridor.name}"?`)) return;
      deleteCustomCorridor(currentCorridor.id);
      setSelectedCorridorId(CROSS_BORDER_CORRIDORS[0].id);
      toast.success(`Deleted route "${currentCorridor.name}".`);
    }
  };

  const handleApplyToTrip = () => {
    // Persist current exchange rate too if user adjusted it
    const saved = saveExchangeRates(rates);
    const payload: CorridorSelectionPayload = {
      corridor: currentCorridor,
      selectedPoshoTzs: selectedPoshoTierTzs,
      selectedOptionalExpenseIds: Array.from(selectedExtraIds),
      exchangeRateTzs: saved.TZS || DEFAULT_USD_TO_TZS_RATE,
    };
    onSelectCorridor?.(currentCorridor, payload);
    onOpenChange(false);
  };

  const isBuiltIn = isBuiltInCorridor(currentCorridor.id);
  const isModifiedBuiltIn = isBuiltIn && hasCustomCorridorOverride(currentCorridor.id);

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-6xl w-[96vw] h-[90vh] max-h-[90vh] flex flex-col p-0 overflow-hidden rounded-2xl border-border bg-background shadow-2xl">
          {/* Clean Header */}
          <div className="px-5 py-3.5 border-b border-border bg-card/70 shrink-0 pr-12">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <DialogTitle className="text-base sm:text-lg font-bold tracking-tight text-foreground">
                  Cross-Border Corridors, Posho &amp; Exchange Rates
                </DialogTitle>
                <DialogDescription className="text-xs text-muted-foreground mt-0.5">
                  Pick or edit any route, set Driver Posho &amp; exchange rates, and apply directly to your Trip.
                </DialogDescription>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center rounded-lg bg-muted/70 p-1 text-xs">
                  <button
                    type="button"
                    onClick={() => setActiveTab("catalog")}
                    className={cn(
                      "px-3 py-1.5 rounded-md font-semibold transition-all text-xs",
                      activeTab === "catalog"
                        ? "bg-background text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    Routes &amp; Posho ({allCorridors.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab("rates")}
                    className={cn(
                      "px-3 py-1.5 rounded-md font-semibold transition-all text-xs flex items-center gap-1.5",
                      activeTab === "rates"
                        ? "bg-background text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    <TrendingUp className="h-3.5 w-3.5 text-primary" />
                    Exchange Rates (1 USD = {activeTzsRate.toLocaleString()} TZS)
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab("banking")}
                    className={cn(
                      "px-3 py-1.5 rounded-md font-semibold transition-all text-xs flex items-center gap-1.5",
                      activeTab === "banking"
                        ? "bg-background text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    <Landmark className="h-3.5 w-3.5" />
                    Settlement Accounts
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* TAB 1: ROUTES & POSHO DIRECTORY */}
          {activeTab === "catalog" && (
            <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
              {/* Left Sidebar: All Routes */}
              <div className="w-full md:w-80 border-b md:border-b-0 md:border-r border-border bg-muted/15 flex flex-col shrink-0 max-h-[34vh] md:max-h-none">
                <div className="p-3 border-b border-border/80 space-y-2 shrink-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-foreground">
                      Available Routes ({filteredCorridors.length})
                    </span>
                    <Button
                      size="sm"
                      onClick={() => {
                        setEditingCorridor(null);
                        setRouteModalOpen(true);
                      }}
                      className="h-7 text-xs font-semibold px-2.5 gap-1"
                    >
                      <Plus className="h-3.5 w-3.5" /> New Route
                    </Button>
                  </div>
                  <div className="relative">
                    <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                    <Input
                      placeholder="Search route, city, border, country..."
                      value={corridorSearch}
                      onChange={(e) => setCorridorSearch(e.target.value)}
                      className="pl-8 h-8 text-xs bg-background"
                    />
                  </div>
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1.5">
                  {filteredCorridors.map((c) => {
                    const active = c.id === currentCorridor.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setSelectedCorridorId(c.id)}
                        className={cn(
                          "w-full text-left p-2.5 rounded-xl transition-all border text-xs",
                          active
                            ? "bg-card border-primary/50 shadow-sm ring-1 ring-primary/20"
                            : "bg-background/70 hover:bg-card border-border/60 hover:border-border"
                        )}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="font-bold text-foreground leading-snug">
                            {c.name}
                          </div>
                          <ChevronRight
                            className={cn(
                              "h-3.5 w-3.5 shrink-0 mt-0.5",
                              active ? "text-primary" : "text-muted-foreground"
                            )}
                          />
                        </div>

                        <div className="text-[11px] text-muted-foreground mt-0.5 line-clamp-1">
                          Via: {c.borderPost}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-1.5 mt-2 pt-1.5 border-t border-border/40">
                          {c.driverPosho ? (
                            <span className="inline-flex items-center rounded bg-emerald-500/10 border border-emerald-500/25 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-400">
                              Posho: {c.driverPosho.label}
                            </span>
                          ) : (
                            <span className="text-[10px] text-muted-foreground italic">No Posho set</span>
                          )}
                          <span className="text-[10.5px] font-medium text-muted-foreground">
                            {formatTurnaroundDays(c.estimatedRoundtripHours)}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                  {filteredCorridors.length === 0 && (
                    <div className="p-6 text-center text-xs text-muted-foreground">
                      No matching routes found. Click <strong>+ New Route</strong> to add it.
                    </div>
                  )}
                </div>
              </div>

              {/* Right Detail Panel */}
              <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-background">
                {/* Route Header & Actions */}
                <div className="p-4 sm:p-5 border-b border-border bg-card/40 shrink-0 space-y-3.5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-base sm:text-lg font-bold text-foreground">
                          {currentCorridor.name}
                        </h2>
                        {!isBuiltIn && (
                          <Badge variant="outline" className="text-[10px] bg-primary/10 text-primary border-primary/30">
                            Custom Route
                          </Badge>
                        )}
                        {isModifiedBuiltIn && (
                          <Badge variant="outline" className="text-[10px] bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30">
                            Customized
                          </Badge>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                        <span className="flex items-center gap-1">
                          <MapPin className="h-3.5 w-3.5 text-primary shrink-0" />
                          <strong className="text-foreground">{currentCorridor.defaultOrigin}</strong>
                          <span>→</span>
                          <strong className="text-foreground">{currentCorridor.defaultDestination}</strong>
                        </span>
                        <span>
                          Via: <strong className="text-foreground">{currentCorridor.borderPost}</strong>
                        </span>
                        <span className="flex items-center gap-1">
                          <Clock className="h-3.5 w-3.5 text-primary shrink-0" />
                          Turnaround:{" "}
                          <strong className="text-foreground">
                            {formatTurnaroundDays(currentCorridor.estimatedRoundtripHours)}
                          </strong>
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setEditingCorridor(currentCorridor);
                          setRouteModalOpen(true);
                        }}
                        className="h-9 text-xs gap-1.5 font-semibold"
                      >
                        <Pencil className="h-3.5 w-3.5" /> Edit Route
                      </Button>

                      {(!isBuiltIn || isModifiedBuiltIn) && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={handleDeleteOrResetCorridor}
                          className="h-9 text-xs gap-1 text-muted-foreground hover:text-destructive"
                          title={isBuiltIn ? "Restore default preset" : "Delete custom route"}
                        >
                          {isBuiltIn ? (
                            <>
                              <RotateCcw className="h-3.5 w-3.5" /> Reset
                            </>
                          ) : (
                            <>
                              <Trash2 className="h-3.5 w-3.5" /> Delete
                            </>
                          )}
                        </Button>
                      )}

                      {onSelectCorridor && (
                        <Button
                          type="button"
                          onClick={handleApplyToTrip}
                          className="h-9 px-4 text-xs font-bold gap-1.5 shadow-sm"
                        >
                          Use Route in Trip <ArrowRight className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>

                  {/* 3 Clean Summary Cards */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {/* Card 1: Driver Posho */}
                    <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/[0.05] p-3 space-y-1.5">
                      <div className="flex items-center justify-between text-[10.5px] font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-300">
                        <span className="flex items-center gap-1">
                          <Wallet className="h-3.5 w-3.5" /> 1. Auto Driver Posho
                        </span>
                        <Badge className="bg-emerald-600 text-white text-[9.5px] px-1.5 py-0">
                          Auto-Added
                        </Badge>
                      </div>
                      <div className="text-sm font-black font-mono text-foreground">
                        {summary.poshoLabel}
                      </div>
                      {currentCorridor.driverPosho?.tzsOptions &&
                      currentCorridor.driverPosho.tzsOptions.length > 1 ? (
                        <div className="flex flex-wrap items-center gap-1 pt-0.5">
                          {currentCorridor.driverPosho.tzsOptions.map((opt) => {
                            const isChosen =
                              (selectedPoshoTierTzs ?? currentCorridor.driverPosho!.tzs) === opt;
                            return (
                              <button
                                key={opt}
                                type="button"
                                onClick={() => setSelectedPoshoTierTzs(opt)}
                                className={cn(
                                  "px-2 py-0.5 rounded text-[10px] font-bold border transition-colors",
                                  isChosen
                                    ? "bg-emerald-600 text-white border-emerald-600"
                                    : "bg-background text-foreground border-border hover:border-emerald-500/50"
                                )}
                              >
                                TZS {opt.toLocaleString()}
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="text-[10.5px] text-muted-foreground">
                          Automatically added to trip expenses
                        </div>
                      )}
                    </div>

                    {/* Card 2: Extra Border / Road Fees */}
                    <div className="rounded-xl border border-border bg-card p-3 space-y-1.5">
                      <div className="flex items-center justify-between text-[10.5px] font-bold uppercase tracking-wider text-muted-foreground">
                        <span>2. Optional Border / Road Fees</span>
                        {optionalExpenses.length > 0 && (
                          <button
                            type="button"
                            onClick={toggleAllExtras}
                            className="text-primary hover:underline font-semibold normal-case text-[11px]"
                          >
                            {selectedExtraIds.size === optionalExpenses.length
                              ? "Clear"
                              : "Select All"}
                          </button>
                        )}
                      </div>
                      <div className="text-sm font-black font-mono text-foreground">
                        {summary.selectedExtrasCount === 0
                          ? "0 Selected (Posho Only)"
                          : `${summary.selectedExtrasCount} Fee${
                              summary.selectedExtrasCount === 1 ? "" : "s"
                            } · ${summary.extraTzs.toLocaleString()} TZS`}
                      </div>
                      <div className="text-[10.5px] text-muted-foreground">
                        Tick any border fee below to include it in the trip
                      </div>
                    </div>

                    {/* Card 3: Total Applied to Trip & Default Freight */}
                    <div className="rounded-xl border border-primary/25 bg-primary/[0.04] p-3 space-y-1.5">
                      <div className="flex items-center justify-between text-[10.5px] font-bold uppercase tracking-wider text-primary">
                        <span>3. Total Sent to Trip</span>
                        <span className="font-mono text-[10px] text-muted-foreground">
                          1 USD = {activeTzsRate.toLocaleString()} TZS
                        </span>
                      </div>
                      <div className="text-sm font-black font-mono text-foreground">
                        {summary.totalAppliedTzs.toLocaleString()} TZS{" "}
                        <span className="text-xs font-semibold text-muted-foreground">
                          (≈ ${summary.totalAppliedUsd.toLocaleString()})
                        </span>
                      </div>
                      {currentCorridor.defaultFreightAmount &&
                      currentCorridor.defaultFreightAmount > 0 ? (
                        <div className="text-[10.5px] font-semibold text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
                          <DollarSign className="h-3 w-3" />
                          Default Freight:{" "}
                          {currentCorridor.defaultFreightCurrency === "TZS"
                            ? `TZS ${currentCorridor.defaultFreightAmount.toLocaleString()}`
                            : `$${currentCorridor.defaultFreightAmount.toLocaleString()} USD`}
                        </div>
                      ) : (
                        <div className="text-[10.5px] text-muted-foreground">
                          Click &quot;Edit Route&quot; to save a default freight price
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Search Bar */}
                <div className="px-4 sm:px-5 py-2 border-b border-border bg-muted/10 shrink-0 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-muted-foreground">
                    Route Posho &amp; Border Fees ({combinedTableRows.length})
                  </span>
                  <div className="relative w-full sm:w-64">
                    <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                    <Input
                      placeholder="Filter fee or checkpoint..."
                      value={expenseSearch}
                      onChange={(e) => setExpenseSearch(e.target.value)}
                      className="pl-8 h-7 text-xs bg-background"
                    />
                  </div>
                </div>

                {/* Clean Interactive Table */}
                <div className="flex-1 min-h-0 overflow-auto p-4 sm:p-5">
                  <div className="border border-border rounded-xl bg-card overflow-hidden shadow-xs">
                    <table className="w-full min-w-[680px] text-xs">
                      <thead className="bg-muted/60 border-b border-border text-muted-foreground text-left font-semibold">
                        <tr>
                          <th className="py-2.5 px-3 w-12 text-center">Trip</th>
                          <th className="py-2.5 px-3">Expense / Checkpoint Item</th>
                          <th className="py-2.5 px-3 w-32">Stage</th>
                          <th className="py-2.5 px-3 w-32">Type</th>
                          <th className="py-2.5 px-3 text-right w-36">Native Amount</th>
                          <th className="py-2.5 px-3 text-right w-28">USD Equiv.</th>
                          <th className="py-2.5 px-3 text-right w-36 text-primary">Exact TZS</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {combinedTableRows.map(({ item, isPosho, resolved }) => {
                          const isChecked = isPosho || selectedExtraIds.has(item.id);
                          return (
                            <tr
                              key={item.id}
                              onClick={() => {
                                if (!isPosho) toggleExtraExpense(item.id);
                              }}
                              className={cn(
                                "transition-colors",
                                isPosho
                                  ? "bg-emerald-500/[0.04]"
                                  : "cursor-pointer hover:bg-muted/30",
                                !isPosho && isChecked && "bg-primary/[0.04]"
                              )}
                            >
                              <td className="py-2.5 px-3 text-center">
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  disabled={isPosho}
                                  onChange={() => {
                                    if (!isPosho) toggleExtraExpense(item.id);
                                  }}
                                  onClick={(ev) => ev.stopPropagation()}
                                  className="h-4 w-4 rounded border-border accent-primary cursor-pointer disabled:cursor-default"
                                />
                              </td>
                              <td className="py-2.5 px-3">
                                <div className="font-semibold text-foreground">{item.title}</div>
                                {item.notes && (
                                  <div className="text-[11px] text-muted-foreground mt-0.5">
                                    {item.notes}
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 px-3">
                                <Badge
                                  variant="outline"
                                  className="text-[10px] px-1.5 py-0 font-medium bg-muted/40"
                                >
                                  {item.countryStage || "Transit"}
                                </Badge>
                              </td>
                              <td className="py-2.5 px-3">
                                {isPosho ? (
                                  <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30 text-[10px] px-1.5 py-0 font-bold">
                                    Auto Posho
                                  </Badge>
                                ) : (
                                  <Badge
                                    variant="outline"
                                    className="text-muted-foreground text-[10px] px-1.5 py-0"
                                  >
                                    Optional Fee
                                  </Badge>
                                )}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono font-bold text-foreground whitespace-nowrap">
                                {formatCorridorAmount(resolved.localAmount, resolved.localCurrency)}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono text-muted-foreground whitespace-nowrap">
                                ${resolved.amountUsd.toLocaleString(undefined, {
                                  minimumFractionDigits: 2,
                                  maximumFractionDigits: 2,
                                })}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono font-bold text-primary whitespace-nowrap">
                                {resolved.amountTzs.toLocaleString()} TZS
                              </td>
                            </tr>
                          );
                        })}
                        {combinedTableRows.length === 0 && (
                          <tr>
                            <td colSpan={7} className="py-8 text-center text-xs text-muted-foreground">
                              No Posho or border fees set on this route yet. Click{" "}
                              <strong>Edit Route</strong> above to add Driver Posho or fees.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: PERSISTENT REGIONAL EXCHANGE RATES */}
          {activeTab === "rates" && (
            <div className="flex-1 overflow-y-auto p-5 sm:p-7 space-y-5 max-w-5xl mx-auto w-full">
              <div className="rounded-xl border border-primary/25 bg-primary/[0.04] p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <h4 className="text-sm sm:text-base font-bold text-foreground flex items-center gap-2">
                    <TrendingUp className="h-4 w-4 text-primary" />
                    Currency Exchange Rates (Base: 1 USD) — Synced With Trips &amp; Invoices
                  </h4>
                  <p className="text-xs text-muted-foreground">
                    Saving these rates persists across your organisation and automatically sets the default{" "}
                    <strong>1 USD → TZS</strong> rate in New Trips and corridor fee calculations.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleResetRates}
                    className="h-8 text-xs gap-1"
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Reset Defaults
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={handleSaveRates}
                    className="h-8 text-xs gap-1.5 font-bold"
                  >
                    <Check className="h-3.5 w-3.5" /> Save Exchange Rates
                  </Button>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {DISPLAY_RATE_CURRENCIES.map(({ curr, name, jurisdiction, primary }) => (
                  <div
                    key={curr}
                    className={cn(
                      "rounded-xl border p-4 space-y-2",
                      primary
                        ? "border-primary/50 bg-primary/[0.04] ring-1 ring-primary/20"
                        : "border-border bg-card"
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-bold text-foreground flex items-center gap-1.5">
                        {curr}
                        {primary && (
                          <Badge className="bg-primary text-primary-foreground text-[9.5px] px-1.5 py-0">
                            Trip Default
                          </Badge>
                        )}
                      </span>
                      <Badge variant="outline" className="text-[10px] font-mono">
                        {REGIONAL_CURRENCIES[curr]?.symbol || curr}
                      </Badge>
                    </div>
                    <div className="text-xs font-semibold text-foreground">{name}</div>
                    <div className="text-[11px] text-muted-foreground">{jurisdiction}</div>
                    <div className="flex items-center gap-1.5 pt-1">
                      <span className="text-xs font-mono text-muted-foreground shrink-0">1 USD =</span>
                      <Input
                        type="number"
                        min={0.01}
                        step="any"
                        value={rates[curr] ?? REGIONAL_CURRENCIES[curr]?.defaultRateToUsd ?? 1}
                        onChange={(e) =>
                          setRates({ ...rates, [curr]: Number(e.target.value) || 0 })
                        }
                        className="h-8 text-xs font-mono font-bold bg-background"
                      />
                      <span className="text-xs font-mono font-semibold text-muted-foreground">
                        {curr}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB 3: BANK & MOBILE MONEY SETTLEMENT ACCOUNTS */}
          {activeTab === "banking" && (
            <div className="flex-1 overflow-y-auto p-5 sm:p-7 space-y-5 max-w-4xl mx-auto w-full">
              <div className="rounded-xl border border-border bg-card p-4 space-y-1">
                <h4 className="text-sm sm:text-base font-bold text-foreground flex items-center gap-2">
                  <Landmark className="h-4 w-4 text-primary" />
                  Official Bank &amp; Mobile Money Settlement Accounts
                </h4>
                <p className="text-xs text-muted-foreground">
                  Printed automatically on official road consignment waybills, delivery receipts, and commercial freight invoices.
                </p>
              </div>

              <div className="grid gap-4 sm:grid-cols-2 bg-card p-5 rounded-xl border border-border">
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">Bank Name</Label>
                  <Input
                    value={bankSettings.bankName}
                    onChange={(e) => setBankSettings({ ...bankSettings, bankName: e.target.value })}
                    placeholder="e.g. CRDB Bank PLC / NMB Bank"
                    className="h-9 text-xs"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">Beneficiary Account Name</Label>
                  <Input
                    value={bankSettings.accountName}
                    onChange={(e) => setBankSettings({ ...bankSettings, accountName: e.target.value })}
                    placeholder="Official registered company account name"
                    className="h-9 text-xs"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">USD Account Number</Label>
                  <Input
                    value={bankSettings.accountNumberUsd}
                    onChange={(e) => setBankSettings({ ...bankSettings, accountNumberUsd: e.target.value })}
                    placeholder="Enter USD bank account number"
                    className="h-9 text-xs font-mono font-bold"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">TZS Account Number</Label>
                  <Input
                    value={bankSettings.accountNumberTzs}
                    onChange={(e) => setBankSettings({ ...bankSettings, accountNumberTzs: e.target.value })}
                    placeholder="Enter TZS bank account number"
                    className="h-9 text-xs font-mono font-bold"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">SWIFT / BIC Code</Label>
                  <Input
                    value={bankSettings.swiftCode}
                    onChange={(e) => setBankSettings({ ...bankSettings, swiftCode: e.target.value })}
                    placeholder="e.g. CORUTZTZ"
                    className="h-9 text-xs font-mono"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">Bank Branch</Label>
                  <Input
                    value={bankSettings.branch}
                    onChange={(e) => setBankSettings({ ...bankSettings, branch: e.target.value })}
                    placeholder="e.g. Dar es Salaam Branch"
                    className="h-9 text-xs"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">Mobile Money Merchant Name</Label>
                  <Input
                    value={bankSettings.mobileMoneyName}
                    onChange={(e) => setBankSettings({ ...bankSettings, mobileMoneyName: e.target.value })}
                    placeholder="e.g. M-Pesa / Mixx by Yas Lipa Namba"
                    className="h-9 text-xs"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">Lipa Namba / Merchant Number</Label>
                  <Input
                    value={bankSettings.mobileMoneyNumber}
                    onChange={(e) => setBankSettings({ ...bankSettings, mobileMoneyNumber: e.target.value })}
                    placeholder="Enter Lipa Namba or merchant till"
                    className="h-9 text-xs font-mono font-bold"
                  />
                </div>

                <div className="space-y-1.5 sm:col-span-2">
                  <Label className="text-xs font-semibold">Payment Instructions</Label>
                  <Input
                    value={bankSettings.notes}
                    onChange={(e) => setBankSettings({ ...bankSettings, notes: e.target.value })}
                    placeholder="Payment reference instructions..."
                    className="h-9 text-xs"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2.5">
                <Button type="button" variant="outline" onClick={() => setActiveTab("catalog")}>
                  Back to Routes
                </Button>
                <Button type="button" onClick={saveBankSettings} className="gap-1.5 font-bold">
                  <Check className="h-4 w-4" /> Save Settlement Details
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <CreateCrossBorderRouteModal
        open={routeModalOpen}
        onOpenChange={(v) => {
          setRouteModalOpen(v);
          if (!v) setEditingCorridor(null);
        }}
        editingCorridor={editingCorridor}
        onCorridorCreated={(savedC) => {
          setSelectedCorridorId(savedC.id);
          setEditingCorridor(null);
        }}
      />
    </>
  );
}
