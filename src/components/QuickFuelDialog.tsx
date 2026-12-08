import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n/I18nProvider";
import { toast } from "sonner";
import { Fuel, Truck } from "lucide-react";
import { FuelStationSelect } from "@/components/fleet/FuelStationSelect";
import { syncTripFuelAccount } from "@/services/fuelRequisitionService";

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  machineId: string;
  initialTripId?: string;
  onSaved?: () => void;
}

const T = {
  en: {
    title: "Add Fuel",
    desc: "Record a fuel refill and tie it to a vehicle trip.",
    date: "Date",
    rate: "Price per Litre",
    litres: "Litres (L)",
    cost: "Total Cost",
    currency: "Currency",
    odometer: "Hours / Odometer (km)",
    station: "Station / Vendor",
    trip: "Associated Trip (Optional)",
    save: "Add Fuel",
    saving: "Adding…",
    saved: "Fuel added successfully",
  },
  sw: {
    title: "Ongeza Mafuta",
    desc: "Rekodi mafuta yaliyowekwa na unganisha na safari ya gari.",
    date: "Tarehe",
    rate: "Bei kwa Lita",
    litres: "Lita (L)",
    cost: "Jumla ya Gharama",
    currency: "Sarafu",
    odometer: "Masaa / Odometa (km)",
    station: "Kituo cha Mafuta",
    trip: "Safari Husika (Si lazima)",
    save: "Ongeza Mafuta",
    saving: "Inaongeza…",
    saved: "Mafuta yameongezwa kikamilifu",
  },
};

export function QuickFuelDialog({ open, onOpenChange, machineId, initialTripId, onSaved }: Props) {
  const { user, organisation, profile } = useAuth();
  const activeOrgId = organisation?.id || profile?.organisation_id || "";
  const { lang } = useI18n();
  const t = T[lang] || T.en;
  const [form, setForm] = useState<any>({});
  const [busy, setBusy] = useState(false);
  const [currentOdo, setCurrentOdo] = useState<number | null>(null);
  const [trips, setTrips] = useState<any[]>([]);
  const [selectedTripId, setSelectedTripId] = useState<string>(initialTripId || "none");
  const [unitPrice, setUnitPrice] = useState<string>("");

  useEffect(() => {
    if (open && machineId) {
      setForm({
        recorded_at: new Date().toISOString().slice(0, 10),
        fuel_litres: "",
        fuel_cost: "",
        currency: "TZS",
        odometer: "",
        station: "",
        notes: "",
      });
      setUnitPrice("");
      setSelectedTripId(initialTripId || "none");

      // Load current vehicle odometer
      supabase
        .from("machines")
        .select("current_hours, current_odometer_km")
        .eq("id", machineId)
        .maybeSingle()
        .then(({ data }: any) => {
          const odo = data?.current_odometer_km ?? data?.current_hours;
          if (odo != null) {
            setCurrentOdo(Number(odo));
            setForm((prev: any) => ({ ...prev, odometer: String(odo) }));
          }
        });

      // Load trips for this machine
      supabase
        .from("trips")
        .select("id, origin, destination, status, client_name")
        .eq("machine_id", machineId)
        .order("created_at", { ascending: false })
        .limit(20)
        .then(({ data }) => {
          setTrips(data || []);
        });
    }
  }, [open, machineId, initialTripId]);

  const handleUnitPriceChange = (val: string) => {
    setUnitPrice(val);
    const p = parseFloat(val);
    const l = parseFloat(form.fuel_litres);
    if (!isNaN(p) && !isNaN(l) && l > 0) {
      setForm((prev: any) => ({ ...prev, fuel_cost: String(Math.round(p * l)) }));
    }
  };

  const handleLitresChange = (val: string) => {
    setForm((prev: any) => {
      const l = parseFloat(val);
      const p = parseFloat(unitPrice);
      if (!isNaN(p) && !isNaN(l) && p > 0) {
        return { ...prev, fuel_litres: val, fuel_cost: String(Math.round(p * l)) };
      }
      return { ...prev, fuel_litres: val };
    });
  };

  const handleFuelCostChange = (val: string) => {
    setForm((prev: any) => ({ ...prev, fuel_cost: val }));
    const total = parseFloat(val);
    const l = parseFloat(form.fuel_litres);
    if (!isNaN(total) && !isNaN(l) && l > 0) {
      setUnitPrice(String(Math.round((total / l) * 100) / 100));
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (form.odometer !== "" && currentOdo != null) {
      const entered = Number(form.odometer);
      if (entered < currentOdo) {
        if (!confirm(`Warning: Entered odometer (${entered} km) is lower than current vehicle odometer (${currentOdo} km). Are you sure?`)) {
          return;
        }
      } else if (entered > currentOdo + 3000) {
        if (!confirm(`Notice: Odometer jumped by ${entered - currentOdo} km from last reading (${currentOdo} km). Please check for typos.`)) {
          return;
        }
      }
    }

    setBusy(true);

    let notesText = form.notes || "";
    if (selectedTripId !== "none") {
      const chosen = trips.find((tr) => tr.id === selectedTripId);
      if (chosen) {
        const tripHeader = `[Trip: ${chosen.origin || "Origin"} to ${chosen.destination || "Destination"} #${chosen.id.slice(0, 8)}]`;
        notesText = `${tripHeader} ${notesText}`.trim();
      }
    }

    const payload: any = {
      machine_id: machineId,
      recorded_at: form.recorded_at,
      fuel_litres: form.fuel_litres === "" ? null : Number(form.fuel_litres),
      fuel_cost: Number(form.fuel_cost) || 0,
      currency: form.currency || "TZS",
      odometer: form.odometer === "" ? null : Number(form.odometer),
      station: form.station || null,
      notes: notesText || null,
      trip_id: selectedTripId !== "none" ? selectedTripId : null,
      created_by: user?.id ?? null,
    };

    const { error } = await supabase
      .from("fuel_logs")
      .insert(payload)
      .select("id")
      .single();

    if (!error && payload.odometer != null && payload.odometer > 0) {
      try {
        const { data: mach } = await (supabase as any)
          .from("machines")
          .select("current_odometer_km, current_hours")
          .eq("id", machineId)
          .maybeSingle();
        const existingOdo = Number(mach?.current_odometer_km ?? mach?.current_hours ?? 0);
        if (payload.odometer >= existingOdo) {
          await supabase
            .from("machines")
            .update({ current_hours: payload.odometer, current_odometer_km: payload.odometer })
            .eq("id", machineId);
        }
        if (activeOrgId) {
          await (supabase as any).from("meter_readings").insert({
            organisation_id: activeOrgId,
            machine_id: machineId,
            reading: payload.odometer,
            reading_date: payload.recorded_at,
            notes: `Quick Fuel${payload.station ? ` @ ${payload.station}` : ""}`,
            recorded_by: user?.id ?? null,
          });
        }
      } catch {
        // non-blocking
      }
    }

    // Keep linked trip's fuel_used_l and cost (in TZS) canonically recalculated from all linked fuel_logs
    if (!error && selectedTripId !== "none") {
      try {
        await syncTripFuelAccount(selectedTripId);
      } catch (syncErr) {
        console.warn("Trip fuel sync notice:", syncErr);
      }
    }

    setBusy(false);
    if (error) return toast.error(error.message);
    window.dispatchEvent(new Event("mc_fuel_updated"));
    toast.success(t.saved);
    onOpenChange(false);
    onSaved?.();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Fuel className="h-5 w-5 text-primary" />
            {t.title}
          </DialogTitle>
          <DialogDescription className="text-xs">
            {t.desc}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} className="space-y-3 pt-1">
          {/* Associated Trip Picker */}
          {trips.length > 0 && (
            <div className="space-y-1 rounded-lg border border-primary/20 bg-primary/5 p-2.5">
              <label className="block text-[11px] font-semibold text-primary flex items-center gap-1">
                <Truck className="h-3 w-3" />
                {t.trip}
              </label>
              <select
                value={selectedTripId}
                onChange={(e) => setSelectedTripId(e.target.value)}
                className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
              >
                <option value="none">— General / No Specific Trip —</option>
                {trips.map((tr) => (
                  <option key={tr.id} value={tr.id}>
                    {tr.origin} to {tr.destination} ({tr.status === "in_progress" ? "In Transit" : tr.status})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <Field label={t.date}>
              <input
                type="date"
                required
                value={form.recorded_at ?? ""}
                onChange={(e) => setForm({ ...form, recorded_at: e.target.value })}
                className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs"
              />
            </Field>

            <Field label={t.odometer}>
              <input
                type="number"
                step="any"
                value={form.odometer ?? ""}
                onChange={(e) => setForm({ ...form, odometer: e.target.value })}
                className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                placeholder="Current km"
              />
            </Field>

            <Field label={t.rate}>
              <input
                type="number"
                step="any"
                value={unitPrice}
                onChange={(e) => handleUnitPriceChange(e.target.value)}
                className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                placeholder="e.g. 3150"
              />
            </Field>

            <Field label={t.litres}>
              <input
                type="number"
                step="any"
                required
                value={form.fuel_litres ?? ""}
                onChange={(e) => handleLitresChange(e.target.value)}
                className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                placeholder="0.00"
              />
            </Field>

            <Field label={`${t.cost} (Auto-Calculated)`}>
              <input
                type="number"
                step="any"
                required
                value={form.fuel_cost ?? ""}
                onChange={(e) => handleFuelCostChange(e.target.value)}
                className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs font-semibold"
                placeholder="0.00"
              />
            </Field>

            <Field label={t.currency}>
              <select
                value={form.currency ?? "TZS"}
                onChange={(e) => setForm({ ...form, currency: e.target.value })}
                className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
              >
                <option value="TZS">TZS</option>
                <option value="USD">USD</option>
                <option value="ZMW">ZMW</option>
                <option value="KES">KES</option>
                <option value="ZAR">ZAR</option>
              </select>
            </Field>

            <div className="col-span-2">
              <Field label={t.station}>
                <FuelStationSelect
                  value={form.station ?? ""}
                  onChange={(station) => setForm({ ...form, station })}
                />
              </Field>
            </div>
          </div>

          <Button type="submit" className="h-10 w-full mt-2 text-xs font-semibold gap-1.5" disabled={busy}>
            <Fuel className="h-4 w-4" />
            {busy ? t.saving : t.save}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[11px] font-medium text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}
