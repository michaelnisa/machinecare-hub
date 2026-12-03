import { useState, useEffect } from "react";
import { DEFAULT_FUEL_STATIONS } from "@/services/customerService";
import { Check } from "lucide-react";

interface FuelStationSelectProps {
  value: string;
  onChange: (station: string) => void;
  className?: string;
}

export function FuelStationSelect({ value, onChange, className = "" }: FuelStationSelectProps) {
  const normalizedValue = (value || "").trim().toUpperCase();
  const matchedPreset = DEFAULT_FUEL_STATIONS.find((s) => s === normalizedValue);
  const [customMode, setCustomMode] = useState<boolean>(() => Boolean(value) && !matchedPreset);

  useEffect(() => {
    if (!value) {
      setCustomMode(false);
    } else if (!matchedPreset) {
      setCustomMode(true);
    } else {
      setCustomMode(false);
    }
  }, [value, matchedPreset]);

  const handleSelect = (val: string) => {
    if (val === "__custom__") {
      setCustomMode(true);
      onChange("");
      return;
    }
    setCustomMode(false);
    onChange(val);
  };

  return (
    <div className={`space-y-1.5 ${className}`}>
      <select
        value={matchedPreset ? matchedPreset : customMode ? "__custom__" : ""}
        onChange={(e) => handleSelect(e.target.value)}
        className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs font-semibold text-foreground"
      >
        <option value="">— Select Fuel Station —</option>
        {DEFAULT_FUEL_STATIONS.map((station) => (
          <option key={station} value={station}>
            {station}
          </option>
        ))}
        <option value="__custom__">Other / Enter Custom Station...</option>
      </select>

      {/* 1-click preferred station pills */}
      <div className="flex flex-wrap items-center gap-1">
        {DEFAULT_FUEL_STATIONS.map((station) => {
          const isSelected = normalizedValue === station;
          return (
            <button
              key={station}
              type="button"
              onClick={() => {
                setCustomMode(false);
                onChange(station);
              }}
              className={`text-[10.5px] px-2 py-0.5 rounded-md border font-semibold transition-colors cursor-pointer inline-flex items-center gap-1 ${
                isSelected
                  ? "bg-primary text-primary-foreground border-primary shadow-2xs"
                  : "bg-muted/40 text-foreground border-border hover:bg-muted hover:border-primary/40"
              }`}
            >
              {isSelected && <Check className="h-2.5 w-2.5 shrink-0" />}
              <span>{station}</span>
            </button>
          );
        })}
      </div>

      {customMode && (
        <input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Type custom fuel station name..."
          className="h-9 w-full rounded-md border border-primary/40 bg-background px-2.5 text-xs"
          autoFocus
        />
      )}
    </div>
  );
}
