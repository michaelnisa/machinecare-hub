import { useState, useEffect, useMemo } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SlidersHorizontal, Tag, Check, Edit3, Calendar, CreditCard } from "lucide-react";
import {
  PaymentTermsDesignerDialog,
  DEFAULT_PAYMENT_TERM_PRESETS,
} from "./PaymentTermsDesignerDialog";
import { cn } from "@/lib/utils";
import {
  parsePaymentTerms,
  formatTermAmount,
} from "@/lib/payment-terms";
import { DEFAULT_USD_TO_TZS_RATE } from "@/services/crossBorderCorridors";

const DELIVERY_COD_TERM = "Upon Delivery & Offloading";

interface PaymentTermsInputProps {
  value: string;
  onChange: (value: string) => void;
  label?: string;
  placeholder?: string;
  className?: string;
  inputClassName?: string;
  showPresets?: boolean;
  freightAmount?: number;
  currency?: "USD" | "TZS";
  exchangeRate?: number;
  startDate?: string | Date | null;
  estimatedDays?: number;
  showSchedulePreview?: boolean;
}

export function PaymentTermsInput({
  value,
  onChange,
  label = "Payment Terms",
  placeholder = "e.g. Advance 70% and 30% after 30 days",
  className,
  inputClassName,
  showPresets = true,
  freightAmount = 0,
  currency = "USD",
  exchangeRate = DEFAULT_USD_TO_TZS_RATE,
  startDate,
  estimatedDays = 2,
  showSchedulePreview = false,
}: PaymentTermsInputProps) {
  const [designerOpen, setDesignerOpen] = useState(false);
  const [customPresets, setCustomPresets] = useState<string[]>([]);
  const [isEditingCustom, setIsEditingCustom] = useState(false);

  useEffect(() => {
    try {
      const stored = localStorage.getItem("machinecare_custom_payment_terms");
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) setCustomPresets(parsed);
      }
    } catch {
      // Ignore storage read errors
    }
  }, [designerOpen]);

  // Determine if the current value matches a standard preset, Delivery COD, or custom saved preset
  const matchedPreset = useMemo(() => {
    const val = value.trim().toLowerCase();
    const standard = DEFAULT_PAYMENT_TERM_PRESETS.find(
      (p) => p.trim().toLowerCase() === val
    );
    if (standard) return standard;
    if (val === DELIVERY_COD_TERM.toLowerCase()) return DELIVERY_COD_TERM;
    const custom = customPresets.find((p) => p.trim().toLowerCase() === val);
    if (custom) return custom;
    return null;
  }, [value, customPresets]);

  const selectValue = matchedPreset || (value ? "custom" : "none");

  const parsedSchedule = useMemo(
    () =>
      parsePaymentTerms(value, {
        totalAmount: freightAmount,
        currency,
        startDate,
        estimatedTurnaroundDays: estimatedDays,
      }),
    [value, freightAmount, currency, startDate, estimatedDays]
  );

  const handleSelectChange = (val: string) => {
    if (val === "custom") {
      setIsEditingCustom(true);
      if (!value) onChange("");
    } else if (val === "designer") {
      setDesignerOpen(true);
    } else {
      setIsEditingCustom(false);
      onChange(val);
    }
  };

  return (
    <div className={cn("space-y-2", className)}>
      <div className="flex items-center justify-between gap-2">
        <Label className="text-xs font-semibold text-foreground flex items-center gap-1.5">
          <span>{label}</span>
          <Badge variant="outline" className="text-[10px] py-0 px-1.5 font-mono text-primary border-primary/30 bg-primary/5">
            {parsedSchedule.shortBadge}
          </Badge>
        </Label>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setDesignerOpen(true)}
          className="h-7 text-[11px] px-2.5 text-primary border-primary/30 hover:bg-primary/10 hover:text-primary gap-1 font-semibold"
        >
          <SlidersHorizontal className="h-3 w-3" />
          Design Terms
        </Button>
      </div>

      {/* Main Select Dropdown */}
      <div className="space-y-2">
        <Select value={selectValue} onValueChange={handleSelectChange}>
          <SelectTrigger className={cn("h-9 text-xs sm:text-sm bg-background font-medium", inputClassName)}>
            <SelectValue placeholder="Select Payment Terms..." />
          </SelectTrigger>
          <SelectContent className="max-h-72">
            <SelectGroup>
              <SelectLabel className="text-[10px] uppercase font-bold tracking-wider text-muted-foreground">
                Standard Commercial Terms
              </SelectLabel>
              {DEFAULT_PAYMENT_TERM_PRESETS.map((preset) => (
                <SelectItem key={preset} value={preset} className="text-xs py-2 font-medium">
                  {preset}
                </SelectItem>
              ))}
              <SelectItem value={DELIVERY_COD_TERM} className="text-xs py-2 font-medium">
                {DELIVERY_COD_TERM}
              </SelectItem>
            </SelectGroup>

            {customPresets.length > 0 && (
              <>
                <SelectSeparator />
                <SelectGroup>
                  <SelectLabel className="text-[10px] uppercase font-bold tracking-wider text-muted-foreground">
                    Saved Custom Presets
                  </SelectLabel>
                  {customPresets.map((cp) => (
                    <SelectItem key={cp} value={cp} className="text-xs py-2">
                      {cp}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </>
            )}

            <SelectSeparator />
            <SelectItem value="custom" className="text-xs py-2 text-primary font-semibold">
              <span className="flex items-center gap-1.5">
                <Edit3 className="h-3.5 w-3.5" /> Custom / Free-form Terms...
              </span>
            </SelectItem>
            <SelectItem value="designer" className="text-xs py-2 text-primary font-semibold">
              <span className="flex items-center gap-1.5">
                <SlidersHorizontal className="h-3.5 w-3.5" /> Open Visual Terms Designer...
              </span>
            </SelectItem>
          </SelectContent>
        </Select>

        {/* Free-form Custom Input (visible if value is custom or user clicked edit) */}
        {(selectValue === "custom" || isEditingCustom || (!matchedPreset && value.trim().length > 0)) && (
          <div className="relative animate-in fade-in-50 duration-200">
            <Input
              value={value}
              onChange={(e) => onChange(e.target.value)}
              placeholder={placeholder}
              className={cn("h-8 text-xs bg-muted/30 focus:bg-background", inputClassName)}
              autoFocus={isEditingCustom}
            />
            <span className="text-[10px] text-muted-foreground mt-0.5 block">
              Specify tailored milestone, retainage, or credit terms (e.g. Advance 60% and 40% after 15 days).
            </span>
          </div>
        )}
      </div>

      {/* Quick Pills Bar (Subtle & clean) */}
      {showPresets && (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <span className="text-[10px] text-muted-foreground font-medium flex items-center gap-1 shrink-0">
            <Tag className="h-3 w-3 text-muted-foreground" /> Quick Models:
          </span>
          {[...DEFAULT_PAYMENT_TERM_PRESETS, DELIVERY_COD_TERM].map((preset) => {
            const isActive = value.trim().toLowerCase() === preset.toLowerCase();
            return (
              <button
                key={preset}
                type="button"
                onClick={() => {
                  setIsEditingCustom(false);
                  onChange(preset);
                }}
                className={cn(
                  "text-[10px] px-2 py-0.5 rounded border transition-all inline-flex items-center gap-1 cursor-pointer",
                  isActive
                    ? "border-primary bg-primary/15 text-primary font-bold shadow-2xs"
                    : "border-border/60 bg-muted/30 hover:bg-muted text-muted-foreground hover:text-foreground"
                )}
              >
                {isActive && <Check className="h-2.5 w-2.5 text-primary shrink-0" />}
                <span className="truncate max-w-[140px] sm:max-w-none">{preset}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Live Payment Schedule Breakdown Preview */}
      {showSchedulePreview && (
        <div className="rounded-lg border border-primary/20 bg-primary/[0.04] px-3 py-2 text-[11px] space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-foreground flex items-center gap-1.5">
              <CreditCard className="h-3.5 w-3.5 text-primary" />
              {parsedSchedule.modelLabel}
            </span>
            <span className="font-mono text-[10px] text-muted-foreground flex items-center gap-1">
              <Calendar className="h-3 w-3 text-primary" />
              Due: <strong className="text-foreground">{parsedSchedule.dueDate}</strong>
            </span>
          </div>

          {parsedSchedule.totalAmount > 0 ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-0.5">
              {parsedSchedule.advancePercent > 0 && (
                <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                  Advance ({parsedSchedule.advancePercent}%):{" "}
                  <strong className="font-mono">
                    {formatTermAmount(parsedSchedule.advanceAmount, currency)}
                  </strong>
                  {currency === "USD" && (
                    <span className="text-muted-foreground font-normal ml-1">
                      (≈ TZS {Math.round(parsedSchedule.advanceAmount * exchangeRate).toLocaleString()})
                    </span>
                  )}
                </span>
              )}
              {parsedSchedule.balancePercent > 0 && (
                <span className="text-amber-700 dark:text-amber-400 font-semibold">
                  Balance ({parsedSchedule.balancePercent}%):{" "}
                  <strong className="font-mono">
                    {formatTermAmount(parsedSchedule.balanceAmount, currency)}
                  </strong>
                  <span className="text-muted-foreground font-normal ml-1">
                    · {parsedSchedule.balanceMilestone}
                  </span>
                </span>
              )}
            </div>
          ) : (
            <p className="text-[10px] text-muted-foreground">
              Enter Freight Price above to see exact Advance &amp; Balance amounts synced to Finance &amp; Invoice Due Date.
            </p>
          )}
        </div>
      )}

      {/* Embedded Designer Dialog */}
      <PaymentTermsDesignerDialog
        open={designerOpen}
        onOpenChange={setDesignerOpen}
        currentTerms={value}
        freightAmount={freightAmount}
        currency={currency}
        estimatedDays={estimatedDays}
        onApplyTerms={(designed) => {
          setIsEditingCustom(false);
          onChange(designed);
        }}
      />
    </div>
  );
}
