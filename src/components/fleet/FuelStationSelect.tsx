import { useState, useEffect, useMemo } from "react";
import {
  getSavedFuelStations,
  saveCustomFuelStation,
} from "@/services/customerService";
import { hasValidFillingStation } from "@/services/fuelRequisitionService";
import { Check, Plus, X, AlertCircle, Fuel } from "lucide-react";
import { toast } from "sonner";

interface FuelStationSelectProps {
  value: string;
  onChange: (station: string) => void;
  className?: string;
  required?: boolean;
  errorMessage?: string;
}

const ADD_STATION_SENTINEL = "__add_new_station__";

export function FuelStationSelect({
  value,
  onChange,
  className = "",
  required = false,
  errorMessage,
}: FuelStationSelectProps) {
  const [savedStations, setSavedStations] = useState<string[]>(() => getSavedFuelStations());
  const [addingStation, setAddingStation] = useState(false);
  const [draftStation, setDraftStation] = useState("");
  const [draftError, setDraftError] = useState<string | null>(null);

  useEffect(() => {
    const refresh = () => setSavedStations(getSavedFuelStations());
    window.addEventListener("mc_fuel_stations_updated", refresh);
    return () => window.removeEventListener("mc_fuel_stations_updated", refresh);
  }, []);

  const cleanValue = (value || "").replace(/\s+/g, " ").trim();
  const isSelectedValid = hasValidFillingStation(cleanValue);

  // Ensure any existing legacy station value on an edited requisition appears in the select options
  const allOptions = useMemo(() => {
    const list = [...savedStations];
    if (
      isSelectedValid &&
      !list.some((s) => s.toLowerCase() === cleanValue.toLowerCase())
    ) {
      list.push(cleanValue);
    }
    return list;
  }, [savedStations, cleanValue, isSelectedValid]);

  const matchedOption = useMemo(
    () => allOptions.find((s) => s.toLowerCase() === cleanValue.toLowerCase()) || "",
    [allOptions, cleanValue]
  );

  const handleSelectChange = (val: string) => {
    if (val === ADD_STATION_SENTINEL) {
      setAddingStation(true);
      setDraftStation("");
      setDraftError(null);
      return;
    }
    setAddingStation(false);
    setDraftError(null);
    onChange(val);
  };

  const handleAddCustomStation = () => {
    try {
      const saved = saveCustomFuelStation(draftStation);
      setSavedStations(getSavedFuelStations());
      onChange(saved);
      setDraftStation("");
      setDraftError(null);
      setAddingStation(false);
      toast.success(`Fuel station "${saved}" added and selected.`);
    } catch (err: any) {
      setDraftError(err?.message || "Please enter a valid fuel station name.");
    }
  };

  return (
    <div className={`space-y-1.5 ${className}`}>
      <div className="flex items-center gap-1.5">
        <select
          value={addingStation ? ADD_STATION_SENTINEL : matchedOption}
          onChange={(e) => handleSelectChange(e.target.value)}
          aria-label="Fuel Station"
          className={`h-9 flex-1 rounded-md border bg-background px-2.5 text-xs font-semibold text-foreground ${
            required && !isSelectedValid
              ? "border-amber-500/70 focus:outline-none focus:ring-1 focus:ring-amber-500"
              : "border-input"
          }`}
        >
          <option value="">— Select Fuel Station —</option>
          {allOptions.map((station) => (
            <option key={station} value={station}>
              {station}
            </option>
          ))}
          <option value={ADD_STATION_SENTINEL}>+ Add New Fuel Station...</option>
        </select>

        <button
          type="button"
          onClick={() => {
            setAddingStation((prev) => !prev);
            setDraftError(null);
          }}
          className={`h-9 px-2.5 rounded-md border text-xs font-semibold transition-colors cursor-pointer inline-flex items-center gap-1 shrink-0 ${
            addingStation
              ? "bg-muted text-foreground border-border"
              : "bg-primary/10 text-primary border-primary/30 hover:bg-primary/15"
          }`}
          title="Add a new fuel station to your organization list"
        >
          {addingStation ? (
            <>
              <X className="h-3.5 w-3.5" />
              <span>Cancel</span>
            </>
          ) : (
            <>
              <Plus className="h-3.5 w-3.5" />
              <span>Add Station</span>
            </>
          )}
        </button>
      </div>

      {/* Inline Add New Fuel Station box */}
      {addingStation && (
        <div className="rounded-lg border border-primary/40 bg-primary/5 p-2.5 space-y-2">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-primary">
            <Fuel className="h-3.5 w-3.5 shrink-0" />
            <span>Add New Fuel Station</span>
          </div>
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={draftStation}
              onChange={(e) => {
                setDraftStation(e.target.value);
                if (draftError) setDraftError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleAddCustomStation();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  setAddingStation(false);
                  setDraftError(null);
                }
              }}
              placeholder="Enter fuel station name (e.g. Oryx Energy, Puma, Camel Oil)..."
              className="h-8 flex-1 rounded-md border border-primary/40 bg-background px-2.5 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
              autoFocus
            />
            <button
              type="button"
              onClick={handleAddCustomStation}
              disabled={!hasValidFillingStation(draftStation)}
              className="h-8 px-3 rounded-md bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer inline-flex items-center gap-1 shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Station</span>
            </button>
          </div>
          {draftError ? (
            <p className="text-[11px] text-rose-600 dark:text-rose-400 font-medium">{draftError}</p>
          ) : (
            <p className="text-[10.5px] text-muted-foreground">
              Click <strong>Add Station</strong> (or press Enter) to save this station and attach it to the requisition.
            </p>
          )}
        </div>
      )}

      {/* 1-click preferred & saved station pills */}
      <div className="flex flex-wrap items-center gap-1">
        {allOptions.map((station) => {
          const isSelected = isSelectedValid && cleanValue.toLowerCase() === station.toLowerCase();
          return (
            <button
              key={station}
              type="button"
              onClick={() => {
                setAddingStation(false);
                setDraftError(null);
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

      {/* Required validation cue */}
      {required && !isSelectedValid && (
        <div className="flex items-center gap-1.5 text-[11px] text-amber-700 dark:text-amber-400 font-medium">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          <span>
            {errorMessage || "Select or add a Fuel Station before submitting for Management Approval."}
          </span>
        </div>
      )}
    </div>
  );
}
