import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  type CrossBorderCorridor,
  type CorridorExpenseItem,
  saveCustomCorridor,
  convertUsdToTzs,
  convertTzsToUsd,
  getActiveUsdToTzsRate,
  isPoshoCorridorExpense,
  resolveCorridorExpenseAmounts,
  REGIONAL_CURRENCIES,
} from "@/services/crossBorderCorridors";
import { Plus, Trash2, Wallet, Save, DollarSign } from "lucide-react";
import { toast } from "sonner";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCorridorCreated?: (corridor: CrossBorderCorridor) => void;
  editingCorridor?: CrossBorderCorridor | null;
}

const FEE_CURRENCIES = ["TZS", "USD", "KES", "UGX", "RWF", "ZMW", "MWK", "BWP", "ZAR", "CDF"] as const;

export function CreateCrossBorderRouteModal({
  open,
  onOpenChange,
  onCorridorCreated,
  editingCorridor = null,
}: Props) {
  const isEditing = Boolean(editingCorridor);

  const [name, setName] = useState("");
  const [country, setCountry] = useState("");
  const [borderPost, setBorderPost] = useState("");
  const [defaultOrigin, setDefaultOrigin] = useState("Dar es Salaam");
  const [defaultDestination, setDefaultDestination] = useState("");
  const [estDays, setEstDays] = useState<string>("7");
  const [poshoTzs, setPoshoTzs] = useState<string>("");
  const [poshoUsd, setPoshoUsd] = useState<string>("");
  const [freightAmount, setFreightAmount] = useState<string>("");
  const [freightCurrency, setFreightCurrency] = useState<"USD" | "TZS">("USD");
  const [description, setDescription] = useState("");
  const [expenses, setExpenses] = useState<CorridorExpenseItem[]>([]);
  const [saving, setSaving] = useState(false);

  const resetForm = () => {
    setName("");
    setCountry("");
    setBorderPost("");
    setDefaultOrigin("Dar es Salaam");
    setDefaultDestination("");
    setEstDays("7");
    setPoshoTzs("");
    setPoshoUsd("");
    setFreightAmount("");
    setFreightCurrency("USD");
    setDescription("");
    setExpenses([]);
  };

  useEffect(() => {
    if (!open) return;
    if (editingCorridor) {
      setName(editingCorridor.name || "");
      setCountry(editingCorridor.country || "");
      setBorderPost(editingCorridor.borderPost || "");
      setDefaultOrigin(editingCorridor.defaultOrigin || "Dar es Salaam");
      setDefaultDestination(editingCorridor.defaultDestination || "");
      const days = Math.max(1, Math.round(Number(editingCorridor.estimatedRoundtripHours || 168) / 24));
      setEstDays(String(days));

      const existingPoshoTzs = editingCorridor.driverPosho?.tzs || 0;
      const existingPoshoUsd = editingCorridor.driverPosho?.usd || 0;
      setPoshoTzs(existingPoshoTzs > 0 ? String(existingPoshoTzs) : "");
      setPoshoUsd(existingPoshoUsd > 0 ? String(existingPoshoUsd) : "");

      setFreightAmount(
        editingCorridor.defaultFreightAmount && editingCorridor.defaultFreightAmount > 0
          ? String(editingCorridor.defaultFreightAmount)
          : ""
      );
      setFreightCurrency(editingCorridor.defaultFreightCurrency === "TZS" ? "TZS" : "USD");
      setDescription(editingCorridor.description || "");

      const nonPoshoExpenses = (editingCorridor.expenses || [])
        .filter((e) => !isPoshoCorridorExpense(e))
        .map((e) => ({ ...e }));
      setExpenses(nonPoshoExpenses);
    } else {
      resetForm();
    }
  }, [open, editingCorridor]);

  const handleAddExpense = () => {
    const rate = getActiveUsdToTzsRate();
    const newId = `exp_custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setExpenses((prev) => [
      ...prev,
      {
        id: newId,
        title: "",
        category: "toll",
        defaultAmountUsd: 50,
        defaultAmountTzs: convertUsdToTzs(50, rate),
        localCurrency: "USD",
        defaultAmountLocal: 50,
        isRequired: false,
        countryStage: defaultDestination.trim() || "Border / Road",
        notes: "",
      },
    ]);
  };

  const handleRemoveExpense = (id: string) => {
    setExpenses((prev) => prev.filter((e) => e.id !== id));
  };

  const handleExpenseAmountOrCurrencyChange = (
    id: string,
    nextAmountLocal: number,
    nextCurrency?: string
  ) => {
    setExpenses((prev) =>
      prev.map((e) => {
        if (e.id !== id) return e;
        const curr = (nextCurrency || e.localCurrency || "USD").toUpperCase();
        const resolved = resolveCorridorExpenseAmounts({
          localCurrency: curr,
          defaultAmountLocal: nextAmountLocal,
          defaultAmountTzs: curr === "TZS" ? nextAmountLocal : e.defaultAmountTzs,
          defaultAmountUsd: curr === "USD" ? nextAmountLocal : e.defaultAmountUsd,
        });
        return {
          ...e,
          localCurrency: curr,
          defaultAmountLocal: nextAmountLocal,
          defaultAmountUsd: resolved.amountUsd,
          defaultAmountTzs: resolved.amountTzs,
        };
      })
    );
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanOrigin = defaultOrigin.trim() || "Dar es Salaam";
    const cleanDest = defaultDestination.trim();
    const cleanName =
      name.trim() || (cleanDest ? `${cleanOrigin} → ${cleanDest}` : "");

    if (!cleanName) {
      toast.error("Please enter a route name or destination");
      return;
    }

    setSaving(true);
    try {
      const activeTzsRate = getActiveUsdToTzsRate();
      const daysNum = Math.max(1, Math.round(Number(estDays) || 1));
      const totalHours = daysNum * 24;
      const corridorId = editingCorridor?.id || `corridor_custom_${Date.now()}`;

      const cleanPoshoTzs = Math.max(0, Math.round(Number(poshoTzs) || 0));
      const cleanPoshoUsd = Math.max(0, Number(poshoUsd) || 0);
      const cleanFreight = Math.max(0, Number(freightAmount) || 0);

      // Preserve alternate Posho tiers if editing a multi-tier corridor and base matches
      const preservedTzsOptions =
        editingCorridor?.driverPosho?.tzsOptions &&
        editingCorridor.driverPosho.tzsOptions.includes(cleanPoshoTzs)
          ? editingCorridor.driverPosho.tzsOptions
          : undefined;

      const poshoParts: string[] = [];
      if (cleanPoshoTzs > 0) {
        poshoParts.push(
          preservedTzsOptions && preservedTzsOptions.length > 1
            ? `TZS ${preservedTzsOptions.map((n) => n.toLocaleString()).join(" or ")}`
            : `TZS ${cleanPoshoTzs.toLocaleString()}`
        );
      }
      if (cleanPoshoUsd > 0) poshoParts.push(`$${cleanPoshoUsd.toLocaleString()} USD`);
      const poshoLabel = poshoParts.join(" + ");

      const autoPoshoExpenses: CorridorExpenseItem[] = [];
      if (cleanPoshoTzs > 0) {
        autoPoshoExpenses.push({
          id: `${corridorId}_driver_posho_tzs`,
          title: `Driver Posho (${cleanName})`,
          category: "other",
          defaultAmountUsd: convertTzsToUsd(cleanPoshoTzs, activeTzsRate),
          defaultAmountTzs: cleanPoshoTzs,
          localCurrency: "TZS",
          defaultAmountLocal: cleanPoshoTzs,
          countryStage: "Driver Posho",
          isRequired: true,
          notes: `Automatic Driver Posho for ${cleanName} (TZS ${cleanPoshoTzs.toLocaleString()}).`,
        });
      }
      if (cleanPoshoUsd > 0) {
        autoPoshoExpenses.push({
          id: `${corridorId}_driver_posho_usd`,
          title: `Driver Posho — Cross-Border Allowance ($${cleanPoshoUsd.toLocaleString()} USD)`,
          category: "other",
          defaultAmountUsd: cleanPoshoUsd,
          defaultAmountTzs: convertUsdToTzs(cleanPoshoUsd, activeTzsRate),
          localCurrency: "USD",
          defaultAmountLocal: cleanPoshoUsd,
          countryStage: "Driver Posho",
          isRequired: true,
          notes: `Automatic USD Driver Posho for ${cleanName} ($${cleanPoshoUsd.toLocaleString()} USD).`,
        });
      }

      const cleanedExtraExpenses: CorridorExpenseItem[] = expenses
        .filter((exp) => exp.title.trim() || (Number(exp.defaultAmountLocal) || 0) > 0)
        .map((exp, index) => {
          const resolved = resolveCorridorExpenseAmounts(exp);
          return {
            ...exp,
            id: exp.id || `${corridorId}_exp_${index + 1}`,
            title: exp.title.trim() || `Border / Road Fee ${index + 1}`,
            localCurrency: resolved.localCurrency,
            defaultAmountLocal: resolved.localAmount,
            defaultAmountUsd: resolved.amountUsd,
            defaultAmountTzs: resolved.amountTzs,
            isRequired: false,
          };
        });

      const savedCorridor: CrossBorderCorridor = {
        id: corridorId,
        name: cleanName,
        country: country.trim() || cleanDest || editingCorridor?.country || "Cross-Border Transit",
        countryCode: editingCorridor?.countryCode || "TRANSIT",
        flag: editingCorridor?.flag || "🌍",
        borderPost: borderPost.trim() || cleanDest || "Direct Corridor",
        routeWaypoints: editingCorridor?.routeWaypoints,
        defaultOrigin: cleanOrigin,
        defaultDestination: cleanDest || cleanName,
        estimatedRoundtripHours: totalHours,
        description:
          description.trim() ||
          `Transit corridor from ${cleanOrigin} to ${cleanDest || cleanName}${
            borderPost.trim() ? ` via ${borderPost.trim()}` : ""
          }.`,
        driverPosho:
          cleanPoshoTzs > 0 || cleanPoshoUsd > 0
            ? {
                tzs: cleanPoshoTzs,
                tzsOptions: preservedTzsOptions,
                usd: cleanPoshoUsd,
                label: poshoLabel,
              }
            : undefined,
        defaultFreightAmount: cleanFreight > 0 ? cleanFreight : undefined,
        defaultFreightCurrency: cleanFreight > 0 ? freightCurrency : undefined,
        isCustom: editingCorridor ? editingCorridor.isCustom : true,
        expenses: [...autoPoshoExpenses, ...cleanedExtraExpenses],
      };

      saveCustomCorridor(savedCorridor);
      toast.success(
        isEditing
          ? `Route "${savedCorridor.name}" updated & synced with Trips`
          : `Route "${savedCorridor.name}" created & ready for Trips`
      );
      onCorridorCreated?.(savedCorridor);
      resetForm();
      onOpenChange(false);
    } catch (err: any) {
      toast.error(err.message || "Failed to save route");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) resetForm();
        onOpenChange(v);
      }}
    >
      <DialogContent className="sm:max-w-2xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-base font-bold text-foreground">
            {isEditing ? `Edit Route & Rates — ${editingCorridor?.name}` : "Create New Route & Posho Rate"}
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Set Origin, Destination, Checkpoints, Turnaround Days, Driver Posho, and optional Freight Price. Every route syncs straight into Trip creation.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSave} className="space-y-4 py-1 text-xs">
          {/* Origin & Destination */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs font-semibold">
                Origin *
              </Label>
              <Input
                value={defaultOrigin}
                onChange={(e) => setDefaultOrigin(e.target.value)}
                placeholder="e.g. Dar es Salaam / Kyela / Ifakara"
                className="h-9 text-xs"
                required
              />
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-semibold">
                Destination *
              </Label>
              <Input
                value={defaultDestination}
                onChange={(e) => {
                  const val = e.target.value;
                  setDefaultDestination(val);
                  if (!isEditing && (!name.trim() || name.includes("→"))) {
                    setName(val.trim() ? `${defaultOrigin.trim() || "Dar es Salaam"} → ${val.trim()}` : "");
                  }
                }}
                placeholder="e.g. Kigali, Rwanda / Lubumbashi, Congo"
                className="h-9 text-xs"
                autoFocus={!isEditing}
                required
              />
            </div>
          </div>

          {/* Route Display Name & Checkpoints */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1 sm:col-span-2">
              <Label className="text-xs font-semibold">Route Name *</Label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Dar es Salaam → Kigali (Rwanda)"
                className="h-9 text-xs font-semibold"
                required
              />
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-semibold">Turnaround (Days)</Label>
              <Input
                type="number"
                min={1}
                value={estDays}
                onChange={(e) => setEstDays(e.target.value)}
                placeholder="7"
                className="h-9 text-xs font-mono font-bold"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs font-medium">Border Posts / Waypoints</Label>
              <Input
                value={borderPost}
                onChange={(e) => setBorderPost(e.target.value)}
                placeholder="e.g. Rusumo → Kigali  or  Tunduma → Kasumbalesa"
                className="h-9 text-xs"
              />
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-medium">Destination Country / Region</Label>
              <Input
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                placeholder="e.g. Rwanda / DR Congo / Uganda / Zambia"
                className="h-9 text-xs"
              />
            </div>
          </div>

          {/* Automatic Driver Posho */}
          <div className="space-y-2 rounded-xl border border-emerald-500/30 p-3.5 bg-emerald-500/[0.05]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label className="text-xs font-bold text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                <Wallet className="h-3.5 w-3.5" />
                Driver Posho (Auto-Added to Every Trip on This Route)
              </Label>
              {(Number(poshoTzs) > 0 || Number(poshoUsd) > 0) && (
                <span className="text-[11px] font-bold font-mono px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                  {[
                    Number(poshoTzs) > 0 ? `TZS ${Math.round(Number(poshoTzs)).toLocaleString()}` : "",
                    Number(poshoUsd) > 0 ? `$${Number(poshoUsd).toLocaleString()} USD` : "",
                  ]
                    .filter(Boolean)
                    .join(" + ")}
                </span>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <span className="text-[11px] text-muted-foreground font-medium">Driver Posho (TZS)</span>
                <Input
                  type="number"
                  min={0}
                  step="any"
                  value={poshoTzs}
                  onChange={(e) => setPoshoTzs(e.target.value)}
                  placeholder="e.g. 800000"
                  className="h-9 text-xs font-mono font-bold bg-background"
                />
              </div>
              <div className="space-y-1">
                <span className="text-[11px] text-muted-foreground font-medium">Driver Posho (USD — Optional)</span>
                <Input
                  type="number"
                  min={0}
                  step="any"
                  value={poshoUsd}
                  onChange={(e) => setPoshoUsd(e.target.value)}
                  placeholder="e.g. 500 (leave blank if TZS only)"
                  className="h-9 text-xs font-mono font-bold bg-background"
                />
              </div>
            </div>
          </div>

          {/* Optional Default Client Freight Rate */}
          <div className="space-y-2 rounded-xl border border-primary/25 p-3.5 bg-primary/[0.03]">
            <Label className="text-xs font-bold text-foreground flex items-center gap-1.5">
              <DollarSign className="h-3.5 w-3.5 text-primary" />
              Default Client Freight Rate (Optional — Auto-fills Freight Price in Trip)
            </Label>
            <div className="flex items-center gap-2">
              <Input
                type="number"
                min={0}
                step="any"
                value={freightAmount}
                onChange={(e) => setFreightAmount(e.target.value)}
                placeholder={freightCurrency === "USD" ? "e.g. 3200 (optional)" : "e.g. 8500000 (optional)"}
                className="h-9 text-xs font-mono font-bold bg-background flex-1"
              />
              <div className="inline-flex rounded-lg border border-border bg-background p-0.5">
                {(["USD", "TZS"] as const).map((cur) => (
                  <button
                    key={cur}
                    type="button"
                    onClick={() => setFreightCurrency(cur)}
                    className={`px-3 py-1.5 rounded-md text-xs font-bold transition-colors ${
                      freightCurrency === cur
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {cur}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Optional Border / Road Fees */}
          <div className="space-y-2 rounded-xl border border-border p-3.5 bg-muted/15">
            <div className="flex items-center justify-between gap-2">
              <div>
                <Label className="text-xs font-bold text-foreground">
                  Optional Border &amp; Road Fees ({expenses.length})
                </Label>
                <p className="text-[11px] text-muted-foreground">
                  Reference tolls or border clearance charges you can tick onto a trip whenever needed.
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleAddExpense}
                className="h-7 text-xs gap-1 font-semibold"
              >
                <Plus className="h-3 w-3" /> Add Fee
              </Button>
            </div>

            {expenses.length > 0 && (
              <div className="space-y-2 pt-1">
                {expenses.map((exp) => (
                  <div
                    key={exp.id}
                    className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center rounded-lg border border-border bg-background p-2"
                  >
                    <Input
                      value={exp.title}
                      onChange={(e) =>
                        setExpenses((prev) =>
                          prev.map((item) => (item.id === exp.id ? { ...item, title: e.target.value } : item))
                        )
                      }
                      placeholder="Fee name (e.g. Rusumo Border Clearance / Road Toll)"
                      className="h-8 text-xs sm:col-span-5"
                    />
                    <Input
                      value={exp.countryStage || ""}
                      onChange={(e) =>
                        setExpenses((prev) =>
                          prev.map((item) =>
                            item.id === exp.id ? { ...item, countryStage: e.target.value } : item
                          )
                        )
                      }
                      placeholder="Country / Stage"
                      className="h-8 text-xs sm:col-span-2"
                    />
                    <Select
                      value={(exp.localCurrency || "USD").toUpperCase()}
                      onValueChange={(cur) =>
                        handleExpenseAmountOrCurrencyChange(
                          exp.id,
                          Number(exp.defaultAmountLocal ?? exp.defaultAmountUsd) || 0,
                          cur
                        )
                      }
                    >
                      <SelectTrigger className="h-8 text-xs font-mono sm:col-span-2">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {FEE_CURRENCIES.map((c) => (
                          <SelectItem key={c} value={c} className="text-xs font-mono">
                            {c} ({REGIONAL_CURRENCIES[c]?.symbol || c})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Input
                      type="number"
                      min={0}
                      step="any"
                      value={exp.defaultAmountLocal ?? exp.defaultAmountUsd}
                      onChange={(e) =>
                        handleExpenseAmountOrCurrencyChange(exp.id, Number(e.target.value) || 0)
                      }
                      placeholder="Amount"
                      className="h-8 text-xs font-mono font-bold sm:col-span-2"
                    />
                    <div className="flex justify-end sm:col-span-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => handleRemoveExpense(exp.id)}
                        className="h-8 w-8 p-0 text-muted-foreground hover:text-destructive"
                        title="Remove fee"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <DialogFooter className="pt-2 gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              className="h-9 text-xs"
            >
              Cancel
            </Button>
            <Button type="submit" disabled={saving} className="h-9 text-xs gap-1.5 font-bold">
              {isEditing ? <Save className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
              {isEditing ? "Save Route Changes" : "Create Route"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
