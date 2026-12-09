import { useState, useEffect, useMemo } from "react";
import {
  getSavedFuelCompanies,
  getSavedFuelStationsForCompany,
  saveCustomFuelCompany,
  saveCustomFuelStationForCompany,
  parseFuelCompanyAndStation,
  normalizeLegacyFuelStationName,
} from "@/services/customerService";
import { hasValidFillingStation } from "@/services/fuelRequisitionService";
import {
  Check,
  Plus,
  X,
  AlertCircle,
  Fuel,
  Building2,
  MapPin,
} from "lucide-react";
import { toast } from "sonner";

interface FuelStationSelectProps {
  value: string;
  onChange: (station: string) => void;
  className?: string;
  required?: boolean;
  errorMessage?: string;
}

const ADD_COMPANY_SENTINEL = "__add_new_company__";
const ADD_STATION_SENTINEL = "__add_new_station__";

export function FuelStationSelect({
  value,
  onChange,
  className = "",
  required = false,
  errorMessage,
}: FuelStationSelectProps) {
  const [savedCompanies, setSavedCompanies] = useState<string[]>(() =>
    getSavedFuelCompanies()
  );
  const [stationVersion, setStationVersion] = useState(0);

  // Parse any incoming value (e.g. "ASAS Kibaha" or legacy "ASAS FUEL") into company + branch
  const parsedIncoming = useMemo(
    () => parseFuelCompanyAndStation(value, savedCompanies),
    [value, savedCompanies]
  );

  const [selectedCompany, setSelectedCompany] = useState<string>(
    () => parsedIncoming.company || ""
  );

  // Inline "Add New Fuel Company" state
  const [addingCompany, setAddingCompany] = useState(false);
  const [draftCompany, setDraftCompany] = useState("");
  const [companyError, setCompanyError] = useState<string | null>(null);

  // Inline "Add New Filling Station" (under selectedCompany) state
  const [addingStation, setAddingStation] = useState(false);
  const [draftStation, setDraftStation] = useState("");
  const [stationError, setStationError] = useState<string | null>(null);

  // Sync company list & station list whenever any tab/dialog adds a station or company
  useEffect(() => {
    const refresh = () => {
      setSavedCompanies(getSavedFuelCompanies());
      setStationVersion((v) => v + 1);
    };
    window.addEventListener("mc_fuel_stations_updated", refresh);
    return () => window.removeEventListener("mc_fuel_stations_updated", refresh);
  }, []);

  // When external `value` changes (e.g. opening Edit modal on an existing requisition), sync selectedCompany
  useEffect(() => {
    if (parsedIncoming.company) {
      setSelectedCompany(parsedIncoming.company);
    } else if (!value) {
      // Only clear company if form was reset externally AND user isn't actively picking a branch
      // (handled explicitly when switching companies below)
    }
  }, [parsedIncoming.company, value]);

  const cleanValue = normalizeLegacyFuelStationName(value);
  const isSelectedValid = hasValidFillingStation(cleanValue);

  // All selectable companies (defaults + org custom + current value's company if non-standard)
  const companyOptions = useMemo(() => {
    const list = [...savedCompanies];
    if (
      selectedCompany &&
      !list.some((c) => c.toLowerCase() === selectedCompany.toLowerCase())
    ) {
      list.push(selectedCompany);
    }
    return list;
  }, [savedCompanies, selectedCompany]);

  // All selectable filling stations under the chosen Fuel Company
  const stationOptionsForCompany = useMemo(() => {
    if (!selectedCompany) return [];
    const list = getSavedFuelStationsForCompany(selectedCompany);
    if (
      isSelectedValid &&
      parsedIncoming.company.toLowerCase() === selectedCompany.toLowerCase() &&
      !list.some((s) => s.toLowerCase() === cleanValue.toLowerCase())
    ) {
      list.push(cleanValue);
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCompany, cleanValue, isSelectedValid, parsedIncoming.company, stationVersion]);

  const matchedStationOption = useMemo(
    () =>
      stationOptionsForCompany.find(
        (s) => s.toLowerCase() === cleanValue.toLowerCase()
      ) || "",
    [stationOptionsForCompany, cleanValue]
  );

  const handleSelectCompany = (companyVal: string) => {
    if (companyVal === ADD_COMPANY_SENTINEL) {
      setAddingCompany(true);
      setDraftCompany("");
      setCompanyError(null);
      return;
    }
    setAddingCompany(false);
    setCompanyError(null);
    setAddingStation(false);
    setStationError(null);
    setSelectedCompany(companyVal);

    if (!companyVal) {
      onChange("");
      return;
    }

    // If current value already belongs to this company (with a branch), keep it;
    // otherwise clear value so the user picks/adds the specific filling station (e.g. ASAS Kibaha / ASAS Iringa)
    if (
      parsedIncoming.company.toLowerCase() === companyVal.toLowerCase() &&
      parsedIncoming.branch
    ) {
      return;
    }
    onChange("");
  };

  const handleAddCustomCompany = () => {
    try {
      const saved = saveCustomFuelCompany(draftCompany);
      setSavedCompanies(getSavedFuelCompanies());
      setSelectedCompany(saved);
      setDraftCompany("");
      setCompanyError(null);
      setAddingCompany(false);
      // Prompt user to immediately add or pick the station branch under the new company
      onChange("");
      setAddingStation(true);
      toast.success(`Fuel company "${saved}" added — now enter its filling station branch.`);
    } catch (err: any) {
      setCompanyError(err?.message || "Please enter a valid fuel company name.");
    }
  };

  const handleSelectStation = (stationVal: string) => {
    if (stationVal === ADD_STATION_SENTINEL) {
      setAddingStation(true);
      setDraftStation("");
      setStationError(null);
      return;
    }
    setAddingStation(false);
    setStationError(null);
    onChange(stationVal);
  };

  const handleAddCustomStation = () => {
    if (!selectedCompany) {
      setStationError("Please select a Fuel Company first.");
      return;
    }
    try {
      const saved = saveCustomFuelStationForCompany(selectedCompany, draftStation);
      setStationVersion((v) => v + 1);
      onChange(saved);
      setDraftStation("");
      setStationError(null);
      setAddingStation(false);
      toast.success(`Filling station "${saved}" added and selected.`);
    } catch (err: any) {
      setStationError(err?.message || "Please enter a valid filling station name.");
    }
  };

  return (
    <div className={`space-y-2.5 ${className}`}>
      {/* STEP 1: FUEL COMPANY */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10.5px] font-bold uppercase tracking-wider text-muted-foreground inline-flex items-center gap-1">
            <Building2 className="h-3 w-3 text-primary" />
            1. Fuel Company
          </span>
          {selectedCompany && (
            <span className="text-[10.5px] font-semibold text-primary">
              Company: {selectedCompany}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <select
            value={addingCompany ? ADD_COMPANY_SENTINEL : selectedCompany}
            onChange={(e) => handleSelectCompany(e.target.value)}
            aria-label="Fuel Company"
            className={`h-9 flex-1 rounded-md border bg-background px-2.5 text-xs font-semibold text-foreground ${
              required && !selectedCompany
                ? "border-amber-500/70 focus:outline-none focus:ring-1 focus:ring-amber-500"
                : "border-input"
            }`}
          >
            <option value="">— Step 1: Select Fuel Company (e.g. ASAS, OLYMPIC) —</option>
            {companyOptions.map((comp) => (
              <option key={comp} value={comp}>
                {comp}
              </option>
            ))}
            <option value={ADD_COMPANY_SENTINEL}>+ Add New Fuel Company...</option>
          </select>

          <button
            type="button"
            onClick={() => {
              setAddingCompany((prev) => !prev);
              setCompanyError(null);
            }}
            className={`h-9 px-2.5 rounded-md border text-xs font-semibold transition-colors cursor-pointer inline-flex items-center gap-1 shrink-0 ${
              addingCompany
                ? "bg-muted text-foreground border-border"
                : "bg-muted/50 text-foreground border-border hover:bg-muted"
            }`}
            title="Add a new fuel company"
          >
            {addingCompany ? (
              <>
                <X className="h-3.5 w-3.5" />
                <span>Cancel</span>
              </>
            ) : (
              <>
                <Plus className="h-3.5 w-3.5" />
                <span>Company</span>
              </>
            )}
          </button>
        </div>

        {/* 1-click Fuel Company pills */}
        <div className="flex flex-wrap items-center gap-1">
          {companyOptions.map((comp) => {
            const isActive = selectedCompany.toLowerCase() === comp.toLowerCase();
            return (
              <button
                key={comp}
                type="button"
                onClick={() => handleSelectCompany(comp)}
                className={`text-[10.5px] px-2.5 py-0.5 rounded-md border font-bold transition-colors cursor-pointer inline-flex items-center gap-1 ${
                  isActive
                    ? "bg-primary text-primary-foreground border-primary shadow-2xs"
                    : "bg-muted/40 text-foreground border-border hover:bg-muted hover:border-primary/40"
                }`}
              >
                {isActive && <Check className="h-2.5 w-2.5 shrink-0" />}
                <span>{comp}</span>
              </button>
            );
          })}
        </div>

        {/* Inline Add New Fuel Company box */}
        {addingCompany && (
          <div className="rounded-lg border border-primary/40 bg-primary/5 p-2.5 space-y-2">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-primary">
              <Building2 className="h-3.5 w-3.5 shrink-0" />
              <span>Add New Fuel Company</span>
            </div>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={draftCompany}
                onChange={(e) => {
                  setDraftCompany(e.target.value);
                  if (companyError) setCompanyError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleAddCustomCompany();
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    setAddingCompany(false);
                    setCompanyError(null);
                  }
                }}
                placeholder="Enter company name (e.g. ORYX, PUMA, CAMEL OIL)..."
                className="h-8 flex-1 rounded-md border border-primary/40 bg-background px-2.5 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                autoFocus
              />
              <button
                type="button"
                onClick={handleAddCustomCompany}
                disabled={!hasValidFillingStation(draftCompany)}
                className="h-8 px-3 rounded-md bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer inline-flex items-center gap-1 shrink-0"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Company</span>
              </button>
            </div>
            {companyError && (
              <p className="text-[11px] text-rose-600 dark:text-rose-400 font-medium">
                {companyError}
              </p>
            )}
          </div>
        )}
      </div>

      {/* STEP 2: SPECIFIC FILLING STATION / BRANCH UNDER SELECTED COMPANY */}
      {selectedCompany && (
        <div className="rounded-lg border border-primary/25 bg-primary/[0.03] p-2.5 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10.5px] font-bold uppercase tracking-wider text-foreground inline-flex items-center gap-1">
              <MapPin className="h-3 w-3 text-primary" />
              2. {selectedCompany} Filling Station / Branch
            </span>
            {isSelectedValid && (
              <span className="text-[10.5px] font-bold text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1">
                <Check className="h-3 w-3" /> {cleanValue}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <select
              value={addingStation ? ADD_STATION_SENTINEL : matchedStationOption}
              onChange={(e) => handleSelectStation(e.target.value)}
              aria-label={`${selectedCompany} Filling Station`}
              className={`h-9 flex-1 rounded-md border bg-background px-2.5 text-xs font-semibold text-foreground ${
                required && !isSelectedValid
                  ? "border-amber-500/70 focus:outline-none focus:ring-1 focus:ring-amber-500"
                  : "border-input"
              }`}
            >
              <option value="">
                — Step 2: Select {selectedCompany} Filling Station (e.g. {selectedCompany} Kibaha / Iringa) —
              </option>
              {stationOptionsForCompany.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
              <option value={ADD_STATION_SENTINEL}>
                + Add New {selectedCompany} Filling Station...
              </option>
            </select>

            <button
              type="button"
              onClick={() => {
                setAddingStation((prev) => !prev);
                setStationError(null);
              }}
              className={`h-9 px-2.5 rounded-md border text-xs font-semibold transition-colors cursor-pointer inline-flex items-center gap-1 shrink-0 ${
                addingStation
                  ? "bg-muted text-foreground border-border"
                  : "bg-primary/10 text-primary border-primary/30 hover:bg-primary/15"
              }`}
              title={`Add a new ${selectedCompany} filling station branch`}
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

          {/* 1-click Station Branch pills under the selected Company */}
          <div className="flex flex-wrap items-center gap-1">
            {stationOptionsForCompany.map((st) => {
              const isSelected =
                isSelectedValid && cleanValue.toLowerCase() === st.toLowerCase();
              return (
                <button
                  key={st}
                  type="button"
                  onClick={() => handleSelectStation(st)}
                  className={`text-[10.5px] px-2 py-0.5 rounded-md border font-semibold transition-colors cursor-pointer inline-flex items-center gap-1 ${
                    isSelected
                      ? "bg-emerald-600 text-white border-emerald-600 shadow-2xs"
                      : "bg-background text-foreground border-border hover:bg-muted hover:border-primary/40"
                  }`}
                >
                  {isSelected && <Check className="h-2.5 w-2.5 shrink-0" />}
                  <span>{st}</span>
                </button>
              );
            })}
          </div>

          {/* Inline Add New Station Branch under selectedCompany */}
          {addingStation && (
            <div className="rounded-lg border border-primary/40 bg-background p-2.5 space-y-2 mt-1">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-primary">
                <Fuel className="h-3.5 w-3.5 shrink-0" />
                <span>Add New {selectedCompany} Filling Station</span>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={draftStation}
                  onChange={(e) => {
                    setDraftStation(e.target.value);
                    if (stationError) setStationError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAddCustomStation();
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      setAddingStation(false);
                      setStationError(null);
                    }
                  }}
                  placeholder={`Type station location (e.g. Kibaha, Iringa, Makambako) -> saves as "${selectedCompany} ..."`}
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
              {stationError ? (
                <p className="text-[11px] text-rose-600 dark:text-rose-400 font-medium">
                  {stationError}
                </p>
              ) : (
                <p className="text-[10.5px] text-muted-foreground">
                  Saved automatically under <strong>{selectedCompany}</strong> so {selectedCompany} reports include this station by name.
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* Required validation cue */}
      {required && !isSelectedValid && (
        <div className="flex items-center gap-1.5 text-[11px] text-amber-700 dark:text-amber-400 font-medium">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          <span>
            {selectedCompany
              ? `Now select or add a ${selectedCompany} Filling Station (e.g. ${selectedCompany} Kibaha or ${selectedCompany} Iringa) to submit for Management Approval.`
              : errorMessage ||
                "Select a Fuel Company and Filling Station before submitting for Management Approval."}
          </span>
        </div>
      )}
    </div>
  );
}
