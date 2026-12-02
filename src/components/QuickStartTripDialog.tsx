import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n/I18nProvider";
import { toast } from "sonner";
import { SearchableDriverSelect } from "@/components/fleet/SearchableDriverSelect";
import { getActiveDriverSession } from "@/components/fleet/DriverSignInModal";

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  machineId: string;
  defaultDriverId?: string | null;
  onSaved?: () => void;
}

type Driver = { id: string; full_name: string };

const T = {
  en: { title: "Start trip", driver: "Driver", trailerNumber: "Trailer number (optional)", purpose: "Purpose (optional)", destination: "Destination (optional)", startOdo: "Start odometer (km)", start: "Start trip", starting: "Starting…", started: "Trip started", noDrivers: "No active drivers — add one under Fleet → Drivers first." },
  sw: { title: "Anza safari", driver: "Dereva", trailerNumber: "Namba ya tela (si lazima)", purpose: "Kusudi (si lazima)", destination: "Mahali unakoenda (si lazima)", startOdo: "Odometa ya kuanzia (km)", start: "Anza safari", starting: "Inaanza…", started: "Safari imeanza", noDrivers: "Hakuna dereva aliyepo — ongeza dereva chini ya Meli → Madereva kwanza." },
};

export function QuickStartTripDialog({ open, onOpenChange, machineId, defaultDriverId, onSaved }: Props) {
  const { profile, user } = useAuth();
  const { lang } = useI18n();
  const t = T[lang];
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [form, setForm] = useState<any>({});
  const [busy, setBusy] = useState(false);

  const [currentOdo, setCurrentOdo] = useState<number | null>(null);

  useEffect(() => {
    if (!open) return;
    const session = getActiveDriverSession();
    const resolvedDriver = defaultDriverId || session?.id || "";
    setForm({ driver_id: resolvedDriver, trailer_number: "", purpose: "", destination: "", start_odo: "" });
    supabase.from("drivers").select("id, full_name").eq("status", "active").order("full_name").then(({ data }) => setDrivers((data ?? []) as Driver[]));
    supabase.from("machines").select("current_odometer_km, current_hours, notes").eq("id", machineId).maybeSingle().then(({ data }: any) => {
      const odo = data?.current_odometer_km ?? data?.current_hours;
      let defaultTrailer = "";
      if (data?.notes && typeof data.notes === "string" && data.notes.trim().startsWith("{")) {
        try {
          const parsed = JSON.parse(data.notes);
          defaultTrailer = parsed?.linked_trailer_plate || parsed?.trailer_plate || "";
        } catch {
          // ignore notes parse error
        }
      }
      if (odo != null) {
        setCurrentOdo(Number(odo));
      }
      setForm((f: any) => ({
        ...f,
        ...(odo != null ? { start_odo: String(odo) } : {}),
        ...(defaultTrailer ? { trailer_number: defaultTrailer } : {}),
      }));
    });
  }, [open, machineId, defaultDriverId]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;

    if (form.start_odo !== "" && currentOdo != null) {
      const entered = Number(form.start_odo);
      if (entered < currentOdo) {
        if (!confirm(`Warning: Entered starting odometer (${entered} km) is lower than current odometer (${currentOdo} km). Are you sure?`)) {
          return;
        }
      } else if (entered > currentOdo + 3000) {
        if (!confirm(`Notice: Starting odometer jumped by ${entered - currentOdo} km from last reading (${currentOdo} km). Please verify no typo.`)) {
          return;
        }
      }
    }

    setBusy(true);
    const cleanTrailer = form.trailer_number?.trim() ? form.trailer_number.trim().toUpperCase() : null;
    const payload: any = {
      organisation_id: profile.organisation_id,
      machine_id: machineId,
      driver_id: form.driver_id || null,
      purpose: form.purpose?.trim() || null,
      destination: form.destination?.trim() || null,
      ...(cleanTrailer ? { cargo_description: JSON.stringify({ trailer_number: cleanTrailer }) } : {}),
      start_odo: form.start_odo === "" ? null : Number(form.start_odo),
      status: "in_progress",
      start_at: new Date().toISOString(),
      created_by: user?.id ?? null,
    };
    const { error } = await supabase.from("trips").insert(payload);
    if (!error && payload.start_odo != null) {
      await supabase.from("machines").update({ current_odometer_km: payload.start_odo, current_hours: payload.start_odo }).eq("id", machineId);
    }
    setBusy(false);
    if (error) return toast.error(error.message);
    toast.success(t.started);
    onOpenChange(false);
    onSaved?.();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{t.title}</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="space-y-3">
          <Field label={t.driver}>
            {drivers.length === 0 ? (
              <p className="text-xs text-muted-foreground">{t.noDrivers}</p>
            ) : (
              <SearchableDriverSelect
                drivers={drivers}
                value={form.driver_id ?? ""}
                onChange={(driverId) => setForm({ ...form, driver_id: driverId })}
                placeholder="Search or pick an active driver..."
              />
            )}
          </Field>
          <Field label={t.trailerNumber}>
            <input type="text" value={form.trailer_number ?? ""} onChange={(e) => setForm({ ...form, trailer_number: e.target.value.toUpperCase() })} placeholder="e.g. T 882 EFG" className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm font-mono" />
          </Field>
          <Field label={t.destination}>
            <input type="text" value={form.destination ?? ""} onChange={(e) => setForm({ ...form, destination: e.target.value })} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" />
          </Field>
          <Field label={t.purpose}>
            <input type="text" value={form.purpose ?? ""} onChange={(e) => setForm({ ...form, purpose: e.target.value })} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" />
          </Field>
          <Field label={t.startOdo}>
            <input type="number" step="0.01" value={form.start_odo ?? ""} onChange={(e) => setForm({ ...form, start_odo: e.target.value })} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" />
          </Field>
          <Button type="submit" className="h-11 w-full" disabled={busy}>{busy ? t.starting : t.start}</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}
