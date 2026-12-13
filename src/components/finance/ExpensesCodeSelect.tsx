import { useEffect, useMemo, useRef, useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Check, ChevronsUpDown, Search, Tag, X } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  ALL_EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_GROUP_LABELS,
  STANDARD_EXPENSE_CATEGORIES,
  findExpenseCategory,
  formatExpenseCategoryLabel,
  type ExpenseCategoryDefinition,
  type ExpenseCategoryGroup,
} from "@/lib/expenseCategories";

interface ExpensesCodeSelectProps {
  /** Current selected value (either canonical label or machine key depending on `valueField`). */
  value: string;
  /** Callback invoked with the selected label (or key) and the matching category definition if standard. */
  onChange: (value: string, definition?: ExpenseCategoryDefinition) => void;
  /** "label" stores exact label e.g. "Salaries and Wages" (Budgets/Receipts); "key" stores key e.g. "salaries_and_wages" (Expenses). */
  valueField?: "label" | "key";
  /** Include the legacy Fleet & Corridor group below the 24 standard Expenses Codes. */
  includeFleetLegacy?: boolean;
  /** Optional "All" option for filter toolbars. */
  allowAllOption?: boolean;
  allOptionValue?: string;
  allOptionLabel?: string;
  /** Allow keeping/picking a custom typed Expenses Code if not in the 24 standard items. */
  allowCustomValue?: boolean;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  triggerClassName?: string;
}

export function ExpensesCodeSelect({
  value,
  onChange,
  valueField = "label",
  includeFleetLegacy = true,
  allowAllOption = false,
  allOptionValue = "all",
  allOptionLabel = "All Expenses Codes",
  allowCustomValue = false,
  placeholder = "Search & select Expenses Code...",
  disabled = false,
  className,
  triggerClassName,
}: ExpensesCodeSelectProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const items = useMemo(
    () => (includeFleetLegacy ? ALL_EXPENSE_CATEGORIES : STANDARD_EXPENSE_CATEGORIES),
    [includeFleetLegacy]
  );

  const isAllSelected = allowAllOption && value === allOptionValue;

  const selectedDef = useMemo(() => {
    if (!value || isAllSelected) return undefined;
    const lower = value.trim().toLowerCase();
    return (
      items.find(
        (c) =>
          (valueField === "key" ? c.key : c.label).toLowerCase() === lower ||
          c.label.toLowerCase() === lower ||
          c.key.toLowerCase() === lower
      ) || findExpenseCategory(value)
    );
  }, [items, value, valueField, isAllSelected]);

  const displayLabel = useMemo(() => {
    if (isAllSelected) return allOptionLabel;
    if (!value) return "";
    if (selectedDef) return selectedDef.label;
    return valueField === "key" ? formatExpenseCategoryLabel(value) : value;
  }, [isAllSelected, allOptionLabel, value, selectedDef, valueField]);

  const groupedFiltered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const order: ExpenseCategoryGroup[] = includeFleetLegacy
      ? ["direct_cost_of_sales", "operating_activities", "fleet_corridor"]
      : ["direct_cost_of_sales", "operating_activities"];

    return order
      .map((grp) => {
        const grpItems = items.filter((item) => {
          if (item.group !== grp) return false;
          if (!q) return true;
          return (
            item.label.toLowerCase().includes(q) ||
            item.code.toLowerCase().includes(q) ||
            item.key.toLowerCase().includes(q) ||
            (item.aliases || []).some((a) => a.toLowerCase().includes(q))
          );
        });
        return {
          group: grp,
          label: EXPENSE_CATEGORY_GROUP_LABELS[grp],
          items: grpItems,
        };
      })
      .filter((g) => g.items.length > 0);
  }, [items, search, includeFleetLegacy]);

  const totalMatches = useMemo(
    () => groupedFiltered.reduce((sum, g) => sum + g.items.length, 0),
    [groupedFiltered]
  );

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 40);
    } else {
      setSearch("");
    }
  }, [open]);

  const handleSelect = (item: ExpenseCategoryDefinition) => {
    const outVal = valueField === "key" ? item.key : item.label;
    onChange(outVal, item);
    setOpen(false);
  };

  return (
    <div className={cn("relative w-full", className)}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            disabled={disabled}
            className={cn(
              "w-full justify-between font-normal text-left h-10 px-3 bg-background hover:bg-muted/40",
              !displayLabel && "text-muted-foreground",
              open && "ring-2 ring-primary/20 border-primary",
              triggerClassName
            )}
          >
            <div className="flex items-center gap-2 min-w-0 truncate">
              <Tag className={cn("h-3.5 w-3.5 shrink-0", displayLabel && !isAllSelected ? "text-primary" : "text-muted-foreground")} />
              <span className={cn("truncate", displayLabel && !isAllSelected ? "font-semibold text-foreground" : "text-muted-foreground")}>
                {displayLabel || placeholder}
              </span>
            </div>
            <ChevronsUpDown className="h-4 w-4 opacity-50 shrink-0 ml-2" />
          </Button>
        </PopoverTrigger>

        <PopoverContent
          className="w-[var(--radix-popover-trigger-width)] min-w-[290px] max-w-[460px] p-0 z-[120]"
          align="start"
        >
          <div className="flex items-center border-b border-border px-3 py-2 bg-muted/20">
            <Search className="h-4 w-4 text-muted-foreground shrink-0 mr-2" />
            <Input
              ref={inputRef}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search expenses code (e.g. Fuel, SDL, NSSF, Spare parts)..."
              className="h-7 border-none bg-transparent focus-visible:ring-0 shadow-none text-xs px-0 placeholder:text-muted-foreground"
            />
            {search && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-6 w-6 p-0 text-muted-foreground hover:text-foreground"
                onClick={() => setSearch("")}
              >
                <X className="h-3 w-3" />
              </Button>
            )}
          </div>

          <div className="max-h-72 overflow-y-auto p-1">
            {allowAllOption && !search.trim() && (
              <button
                type="button"
                onClick={() => {
                  onChange(allOptionValue);
                  setOpen(false);
                }}
                className={cn(
                  "w-full text-left px-2.5 py-1.5 rounded-md text-xs transition-colors flex items-center justify-between gap-2 mb-1",
                  isAllSelected
                    ? "bg-primary/10 text-primary font-semibold"
                    : "hover:bg-muted/70 text-foreground"
                )}
              >
                <span>{allOptionLabel}</span>
                {isAllSelected && <Check className="h-3.5 w-3.5 text-primary shrink-0" />}
              </button>
            )}

            {groupedFiltered.length === 0 ? (
              <div className="py-4 px-3 text-center space-y-2">
                <p className="text-xs text-muted-foreground">
                  No matching expenses code for &quot;{search}&quot;
                </p>
                {allowCustomValue && search.trim() && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs"
                    onClick={() => {
                      onChange(search.trim());
                      setOpen(false);
                    }}
                  >
                    Use custom code &quot;{search.trim()}&quot;
                  </Button>
                )}
              </div>
            ) : (
              groupedFiltered.map((grp) => (
                <div key={grp.group} className="mb-1.5 last:mb-0">
                  <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground bg-muted/30 rounded-sm">
                    {grp.label}
                  </div>
                  <div className="mt-0.5 space-y-0.5">
                    {grp.items.map((item) => {
                      const itemVal = valueField === "key" ? item.key : item.label;
                      const isSelected =
                        !isAllSelected &&
                        (value.trim().toLowerCase() === itemVal.toLowerCase() ||
                          value.trim().toLowerCase() === item.label.toLowerCase() ||
                          value.trim().toLowerCase() === item.key.toLowerCase());
                      return (
                        <button
                          key={item.key}
                          type="button"
                          onClick={() => handleSelect(item)}
                          className={cn(
                            "w-full text-left px-2.5 py-1.5 rounded-md text-xs transition-colors flex items-center justify-between gap-2",
                            isSelected
                              ? "bg-primary/10 text-primary font-semibold"
                              : "hover:bg-muted/70 text-foreground"
                          )}
                        >
                          <span className="truncate">{item.label}</span>
                          {isSelected && <Check className="h-3.5 w-3.5 text-primary shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="p-1.5 border-t border-border bg-muted/30 text-[10px] text-muted-foreground flex items-center justify-between px-3">
            <span>{totalMatches} expenses code(s)</span>
            <span>Direct &amp; Operating Activities</span>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
