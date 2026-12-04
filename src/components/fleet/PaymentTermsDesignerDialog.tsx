import { useState, useEffect, useMemo } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Slider } from "@/components/ui/slider";
import {
  SlidersHorizontal,
  Check,
  Bookmark,
  Trash2,
  Calendar,
  CreditCard,
  FileCheck2,
  Clock,
  Percent,
  Truck,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  parsePaymentTerms,
  formatPaymentScheduleSummary,
} from "@/lib/payment-terms";

export const DEFAULT_PAYMENT_TERM_PRESETS = [
  "100% Full Payment",
  "Advance 70% and 30% after 30 days",
  "30 days after delivery Invoicing",
  "50% advance 50% after delivery",
] as const;

const LOCAL_STORAGE_KEY = "machinecare_custom_payment_terms";

type DesignerStructure = "split" | "invoicing" | "full" | "delivery";

interface PaymentTermsDesignerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentTerms: string;
  onApplyTerms: (designedTerms: string) => void;
  freightAmount?: number;
  currency?: "USD" | "TZS";
  estimatedDays?: number;
}

function buildDesignerText(params: {
  structureType: DesignerStructure;
  advancePercent: number;
  advanceMilestone: string;
  balanceMilestone: string;
  customDays: number;
  extraClause: string;
}): string {
  const { structureType, advancePercent, advanceMilestone, balanceMilestone, customDays, extraClause } = params;
  let generated = "";

  if (structureType === "full") {
    generated = "100% Full Payment";
  } else if (structureType === "delivery") {
    generated = "Upon Delivery & Offloading";
  } else if (structureType === "invoicing") {
    generated = `${Math.max(1, customDays || 30)} days after delivery Invoicing`;
  } else {
    const balance = Math.max(0, 100 - advancePercent);
    if (advancePercent >= 100) {
      generated = advanceMilestone ? `100% Full Payment ${advanceMilestone}` : "100% Full Payment";
    } else if (advancePercent <= 0) {
      generated = balanceMilestone ? `100% Balance payable ${balanceMilestone}` : "Upon Delivery & Offloading";
    } else {
      const advPart = advanceMilestone ? `Advance ${advancePercent}% ${advanceMilestone}` : `Advance ${advancePercent}%`;
      const balPart = balanceMilestone ? `${balance}% ${balanceMilestone}` : `${balance}% after delivery`;
      generated = `${advPart} and ${balPart}`;
    }
  }

  if (extraClause.trim()) {
    generated += ` · (${extraClause.trim()})`;
  }

  return generated.replace(/\s{2,}/g, " ").trim();
}

export function PaymentTermsDesignerDialog({
  open,
  onOpenChange,
  currentTerms,
  onApplyTerms,
  freightAmount = 0,
  currency = "USD",
  estimatedDays = 2,
}: PaymentTermsDesignerDialogProps) {
  // Designer state
  const [advancePercent, setAdvancePercent] = useState<number>(70);
  const [advanceMilestone, setAdvanceMilestone] = useState<string>("");
  const [balanceMilestone, setBalanceMilestone] = useState<string>("after 30 days");
  const [customDays, setCustomDays] = useState<number>(30);
  const [structureType, setStructureType] = useState<DesignerStructure>("split");
  const [extraClause, setExtraClause] = useState<string>("");
  const [previewTerms, setPreviewTerms] = useState<string>("");

  // Custom user presets stored in localStorage
  const [savedPresets, setSavedPresets] = useState<string[]>([]);

  useEffect(() => {
    try {
      const stored = localStorage.getItem(LOCAL_STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) setSavedPresets(parsed);
      }
    } catch (e) {
      console.error("Failed to load custom payment terms presets", e);
    }
  }, [open]);

  // When dialog opens, hydrate structure controls accurately from currentTerms WITHOUT overwriting previewTerms
  useEffect(() => {
    if (!open) return;

    const initial = (currentTerms || "").trim() || "Advance 70% and 30% after 30 days";
    setPreviewTerms(initial);
    setExtraClause("");

    const parsed = parsePaymentTerms(initial);
    if (parsed.model === "full_upfront") {
      setStructureType("full");
      setAdvancePercent(100);
    } else if (parsed.model === "post_delivery_credit") {
      setStructureType("invoicing");
      setCustomDays(parsed.creditDays || 30);
      setAdvancePercent(0);
    } else if (parsed.model === "on_delivery") {
      setStructureType("delivery");
      setAdvancePercent(0);
    } else {
      setStructureType("split");
      setAdvancePercent(parsed.advancePercent || 70);
      setAdvanceMilestone(
        /upon\s+loading/i.test(initial)
          ? "upon loading & departure"
          : /upon\s+order\s+booking/i.test(initial)
          ? "upon order booking & dispatch"
          : ""
      );
      if (parsed.creditDays === 15) {
        setBalanceMilestone("after 15 days of delivery");
      } else if (parsed.creditDays === 45) {
        setBalanceMilestone("after 45 days of delivery");
      } else if (parsed.creditDays === 60) {
        setBalanceMilestone("after 60 days of delivery");
      } else if (parsed.creditDays > 0) {
        setBalanceMilestone("after 30 days");
      } else if (/offloading/i.test(initial)) {
        setBalanceMilestone("upon delivery & offloading");
      } else {
        setBalanceMilestone("after delivery");
      }
    }
  }, [open, currentTerms]);

  const regenerate = (overrides: Partial<{
    structureType: DesignerStructure;
    advancePercent: number;
    advanceMilestone: string;
    balanceMilestone: string;
    customDays: number;
    extraClause: string;
  }>) => {
    const next = {
      structureType: overrides.structureType ?? structureType,
      advancePercent: overrides.advancePercent ?? advancePercent,
      advanceMilestone: overrides.advanceMilestone ?? advanceMilestone,
      balanceMilestone: overrides.balanceMilestone ?? balanceMilestone,
      customDays: overrides.customDays ?? customDays,
      extraClause: overrides.extraClause ?? extraClause,
    };
    setStructureType(next.structureType);
    setAdvancePercent(next.advancePercent);
    setAdvanceMilestone(next.advanceMilestone);
    setBalanceMilestone(next.balanceMilestone);
    setCustomDays(next.customDays);
    setExtraClause(next.extraClause);
    setPreviewTerms(buildDesignerText(next));
  };

  const liveParsed = useMemo(
    () =>
      parsePaymentTerms(previewTerms, {
        totalAmount: freightAmount,
        currency,
        estimatedTurnaroundDays: estimatedDays,
      }),
    [previewTerms, freightAmount, currency, estimatedDays]
  );

  const handleApply = () => {
    const final = previewTerms.trim();
    if (!final) {
      toast.error("Please enter or generate a payment term");
      return;
    }
    onApplyTerms(final);
    toast.success("Payment terms applied");
    onOpenChange(false);
  };

  const handleSaveAsPreset = () => {
    const term = previewTerms.trim();
    if (!term) return;

    if (savedPresets.includes(term) || (DEFAULT_PAYMENT_TERM_PRESETS as readonly string[]).includes(term)) {
      toast.info("This payment term is already in your presets");
      return;
    }

    const updated = [term, ...savedPresets];
    setSavedPresets(updated);
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(updated));
      toast.success("Saved to custom payment terms presets!");
    } catch (e) {
      toast.error("Could not save preset");
    }
  };

  const handleDeletePreset = (index: number) => {
    const updated = savedPresets.filter((_, i) => i !== index);
    setSavedPresets(updated);
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(updated));
      toast.success("Preset removed");
    } catch {
      // Ignore storage write errors
    }
  };

  const balancePercent = Math.max(0, 100 - advancePercent);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg">
            <SlidersHorizontal className="h-5 w-5 text-primary" />
            Design &amp; Customize Payment Terms
          </DialogTitle>
          <p className="text-xs text-muted-foreground">
            Configure advance/balance splits, credit periods, delivery invoicing, or full upfront settlement. Due dates and finance schedules calculate automatically.
          </p>
        </DialogHeader>

        <div className="space-y-5 py-1">
          {/* Default Presets Quick Selection */}
          <div className="space-y-2 rounded-xl border border-border/70 bg-muted/20 p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                <CreditCard className="h-3.5 w-3.5 text-primary" /> Standard Commercial Terms
              </span>
              <span className="text-[10px] text-muted-foreground">Click to load exact preset</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {DEFAULT_PAYMENT_TERM_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setPreviewTerms(preset);
                    setExtraClause("");
                    if (preset === "100% Full Payment") {
                      setStructureType("full");
                      setAdvancePercent(100);
                    } else if (preset === "Advance 70% and 30% after 30 days") {
                      setStructureType("split");
                      setAdvancePercent(70);
                      setAdvanceMilestone("");
                      setBalanceMilestone("after 30 days");
                    } else if (preset === "30 days after delivery Invoicing") {
                      setStructureType("invoicing");
                      setCustomDays(30);
                      setAdvancePercent(0);
                    } else if (preset === "50% advance 50% after delivery") {
                      setStructureType("split");
                      setAdvancePercent(50);
                      setAdvanceMilestone("");
                      setBalanceMilestone("after delivery");
                    }
                  }}
                  className={cn(
                    "text-left p-2.5 rounded-lg border text-xs transition-all flex items-center justify-between gap-2 cursor-pointer",
                    previewTerms === preset
                      ? "border-primary bg-primary/10 text-primary font-semibold shadow-xs"
                      : "border-border/60 bg-background hover:border-primary/40 text-foreground"
                  )}
                >
                  <span className="truncate">{preset}</span>
                  {previewTerms === preset && <Check className="h-4 w-4 shrink-0 text-primary" />}
                </button>
              ))}
            </div>
          </div>

          {/* Structure Selector */}
          <div className="space-y-2">
            <Label className="text-xs font-semibold">Payment Structure Model</Label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <button
                type="button"
                onClick={() => regenerate({ structureType: "split", advancePercent: advancePercent > 0 && advancePercent < 100 ? advancePercent : 70 })}
                className={cn(
                  "p-2.5 rounded-lg border text-xs text-center font-medium transition-all cursor-pointer",
                  structureType === "split"
                    ? "border-primary bg-primary/10 text-primary font-bold shadow-xs"
                    : "border-border bg-background hover:bg-muted/40 text-foreground"
                )}
              >
                <Percent className="h-4 w-4 mx-auto mb-1 text-primary" />
                Advance + Balance
              </button>

              <button
                type="button"
                onClick={() => regenerate({ structureType: "invoicing", customDays: customDays || 30 })}
                className={cn(
                  "p-2.5 rounded-lg border text-xs text-center font-medium transition-all cursor-pointer",
                  structureType === "invoicing"
                    ? "border-primary bg-primary/10 text-primary font-bold shadow-xs"
                    : "border-border bg-background hover:bg-muted/40 text-foreground"
                )}
              >
                <Calendar className="h-4 w-4 mx-auto mb-1 text-primary" />
                Post-Delivery Credit
              </button>

              <button
                type="button"
                onClick={() => regenerate({ structureType: "full", advancePercent: 100 })}
                className={cn(
                  "p-2.5 rounded-lg border text-xs text-center font-medium transition-all cursor-pointer",
                  structureType === "full"
                    ? "border-primary bg-primary/10 text-primary font-bold shadow-xs"
                    : "border-border bg-background hover:bg-muted/40 text-foreground"
                )}
              >
                <CreditCard className="h-4 w-4 mx-auto mb-1 text-primary" />
                100% Upfront
              </button>

              <button
                type="button"
                onClick={() => regenerate({ structureType: "delivery", advancePercent: 0 })}
                className={cn(
                  "p-2.5 rounded-lg border text-xs text-center font-medium transition-all cursor-pointer",
                  structureType === "delivery"
                    ? "border-primary bg-primary/10 text-primary font-bold shadow-xs"
                    : "border-border bg-background hover:bg-muted/40 text-foreground"
                )}
              >
                <Truck className="h-4 w-4 mx-auto mb-1 text-primary" />
                On Delivery (COD)
              </button>
            </div>
          </div>

          {/* Interactive Controls based on structure */}
          {structureType === "split" && (
            <div className="space-y-4 rounded-xl border border-border bg-card p-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-foreground">Percentage Split Ratio:</span>
                  <div className="flex items-center gap-2 font-mono">
                    <Badge variant="outline" className="bg-primary/10 text-primary font-bold">
                      {advancePercent}% Advance
                    </Badge>
                    <span>:</span>
                    <Badge variant="outline" className="bg-muted font-bold text-foreground">
                      {balancePercent}% Balance
                    </Badge>
                  </div>
                </div>

                <div className="pt-2 px-1">
                  <Slider
                    value={[advancePercent]}
                    onValueChange={(val) => regenerate({ advancePercent: val[0] })}
                    min={5}
                    max={95}
                    step={5}
                    className="cursor-pointer"
                  />
                </div>

                {/* Quick Split Pills */}
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  {[
                    { label: "70 / 30", adv: 70 },
                    { label: "50 / 50", adv: 50 },
                    { label: "60 / 40", adv: 60 },
                    { label: "30 / 70", adv: 30 },
                    { label: "80 / 20", adv: 80 },
                  ].map((btn) => (
                    <Button
                      key={btn.label}
                      type="button"
                      variant={advancePercent === btn.adv ? "default" : "outline"}
                      size="sm"
                      className="h-6 text-[11px] px-2"
                      onClick={() => regenerate({ advancePercent: btn.adv })}
                    >
                      {btn.label}
                    </Button>
                  ))}
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 pt-2 border-t border-border/50">
                <div className="space-y-1.5">
                  <Label className="text-xs">Advance Payment Condition</Label>
                  <select
                    value={advanceMilestone}
                    onChange={(e) => regenerate({ advanceMilestone: e.target.value })}
                    className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                  >
                    <option value="">(Standard — on dispatch)</option>
                    <option value="upon loading & departure">upon loading &amp; departure</option>
                    <option value="upon order booking & dispatch">upon order booking &amp; dispatch</option>
                    <option value="upfront before transit">upfront before transit</option>
                    <option value="upon arrival at pickup border">upon arrival at pickup border</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs">Balance Payment Milestone</Label>
                  <select
                    value={balanceMilestone}
                    onChange={(e) => regenerate({ balanceMilestone: e.target.value })}
                    className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                  >
                    <option value="after 30 days">after 30 days</option>
                    <option value="after 30 days of delivery invoicing">after 30 days of delivery invoicing</option>
                    <option value="after delivery">after delivery</option>
                    <option value="upon delivery & offloading">upon delivery &amp; offloading</option>
                    <option value="after 15 days of delivery">after 15 days of delivery</option>
                    <option value="after 45 days of delivery">after 45 days of delivery</option>
                    <option value="after 60 days of delivery">after 60 days of delivery</option>
                    <option value="upon verified POD and interchange return">upon verified POD &amp; interchange return</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {structureType === "invoicing" && (
            <div className="space-y-3 rounded-xl border border-border bg-card p-4">
              <Label className="text-xs font-semibold">Credit Window (Days after Delivery / Invoicing)</Label>
              <div className="flex items-center gap-3">
                <Input
                  type="number"
                  min={1}
                  max={180}
                  value={customDays}
                  onChange={(e) => regenerate({ customDays: Math.max(1, Number(e.target.value) || 30) })}
                  className="w-28 h-9 font-mono text-sm font-bold"
                />
                <span className="text-xs text-muted-foreground font-medium">Days credit terms</span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                {[7, 15, 30, 45, 60, 90].map((d) => (
                  <Button
                    key={d}
                    type="button"
                    variant={customDays === d ? "default" : "outline"}
                    size="sm"
                    className="h-6 text-[11px] px-2.5"
                    onClick={() => regenerate({ customDays: d })}
                  >
                    Net {d} Days
                  </Button>
                ))}
              </div>
            </div>
          )}

          {/* Optional Extra Clause */}
          <div className="space-y-1.5">
            <Label className="text-xs flex items-center justify-between">
              <span>Optional Special Clause / Compliance Note</span>
              <span className="text-[10px] text-muted-foreground">e.g. POD required, Bank transfer only</span>
            </Label>
            <Input
              value={extraClause}
              onChange={(e) => regenerate({ extraClause: e.target.value })}
              placeholder="e.g. Subject to verified empty container return / interchange receipt"
              className="h-8 text-xs"
            />
          </div>

          {/* Live Preview & Direct Editing Card */}
          <div className="space-y-2 rounded-xl border-2 border-primary/40 bg-primary/5 p-3.5">
            <div className="flex items-center justify-between">
              <Label className="text-xs font-bold text-foreground flex items-center gap-1.5">
                <FileCheck2 className="h-4 w-4 text-primary" /> Live Formatted Payment Terms Output
              </Label>
              <Badge variant="outline" className="text-[10px] bg-background font-semibold text-primary">
                {liveParsed.shortBadge}
              </Badge>
            </div>

            <textarea
              rows={2}
              value={previewTerms}
              onChange={(e) => setPreviewTerms(e.target.value)}
              className="w-full text-xs font-medium rounded-lg border border-primary/30 bg-background p-2.5 focus:outline-none focus:ring-2 focus:ring-primary/20 text-foreground resize-none"
              placeholder="Payment terms text preview..."
            />

            <div className="rounded-lg bg-background/80 border border-border/70 px-2.5 py-2 text-[11px] flex items-center gap-2 text-muted-foreground">
              <Clock className="h-3.5 w-3.5 text-primary shrink-0" />
              <span className="font-medium text-foreground">
                {formatPaymentScheduleSummary(liveParsed, currency)}
              </span>
            </div>

            <div className="flex items-center justify-between pt-1">
              <p className="text-[11px] text-muted-foreground">
                Synced automatically to Create Trip, Waybill, Finance Trips, and Commercial Invoices.
              </p>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleSaveAsPreset}
                className="h-7 text-xs text-primary hover:bg-primary/10 gap-1 shrink-0 font-medium"
              >
                <Bookmark className="h-3.5 w-3.5" /> Save as Preset
              </Button>
            </div>
          </div>

          {/* User's Custom Saved Presets */}
          {savedPresets.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-border">
              <Label className="text-xs font-semibold text-muted-foreground">
                Your Saved Custom Presets ({savedPresets.length})
              </Label>
              <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                {savedPresets.map((preset, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between gap-2 p-2 rounded-lg border border-border/70 bg-card text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => setPreviewTerms(preset)}
                      className="text-left font-medium text-foreground hover:text-primary truncate flex-1"
                    >
                      {preset}
                    </button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => handleDeletePreset(idx)}
                      className="h-6 w-6 p-0 text-muted-foreground hover:text-destructive shrink-0"
                    >
                      <Trash2 className="h-3 w-3" />
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <DialogFooter className="gap-2 sm:gap-0 pt-2 border-t border-border">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" onClick={handleApply} className="gap-1.5">
            <Check className="h-4 w-4" /> Apply Terms
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
