import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import {
  Banknote,
  CheckCircle2,
  Loader2,
  MapPin,
  Phone,
  Send,
  Truck,
  User,
} from "lucide-react";
import {
  DRIVER_MONEY_CATEGORIES,
  submitDriverMoneyRequestPublic,
  type DriverMoneyCategory,
  type DriverMoneyPaymentMethod,
  type DriverMoneyPriority,
} from "@/services/driverMoneyRequestService";
import { formatMoney } from "@/lib/format";

interface DriverMoneyRequestDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  machine: {
    id: string;
    name?: string | null;
    plate_number?: string | null;
    make?: string | null;
    model?: string | null;
  };
  tripId?: string | null;
  defaultDriverId?: string | null;
  defaultDriverName?: string | null;
  defaultDriverPhone?: string | null;
  lang?: "en" | "sw";
  onSubmitted?: (result: { id: string; request_number: string }) => void;
}

const TZS_PRESETS = [50000, 100000, 200000, 500000];

export function DriverMoneyRequestDialog({
  open,
  onOpenChange,
  machine,
  tripId,
  defaultDriverId,
  defaultDriverName,
  defaultDriverPhone,
  lang = "en",
  onSubmitted,
}: DriverMoneyRequestDialogProps) {
  const isSw = lang === "sw";

  const [driverName, setDriverName] = useState(defaultDriverName || "");
  const [driverPhone, setDriverPhone] = useState(defaultDriverPhone || "");
  const [category, setCategory] = useState<DriverMoneyCategory>("trip_float");
  const [priority, setPriority] = useState<DriverMoneyPriority>("standard");
  const [currency, setCurrency] = useState<"TZS" | "USD">("TZS");
  const [amount, setAmount] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<DriverMoneyPaymentMethod>("mobile_money");
  const [paymentPhone, setPaymentPhone] = useState(defaultDriverPhone || "");
  const [reason, setReason] = useState("");
  const [gpsLocation, setGpsLocation] = useState("");
  const [capturingGps, setCapturingGps] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [confirmed, setConfirmed] = useState<{
    id: string;
    request_number: string;
    amount: number;
    currency: "TZS" | "USD";
  } | null>(null);

  useEffect(() => {
    if (!open) return;
    if (defaultDriverName && !driverName) setDriverName(defaultDriverName);
    if (defaultDriverPhone && !driverPhone) setDriverPhone(defaultDriverPhone);
    if (defaultDriverPhone && !paymentPhone) setPaymentPhone(defaultDriverPhone);
  }, [open, defaultDriverName, defaultDriverPhone]);

  const handleClose = (nextOpen: boolean) => {
    if (!nextOpen) {
      setConfirmed(null);
      setAmount("");
      setReason("");
      setGpsLocation("");
      setPriority("standard");
    }
    onOpenChange(nextOpen);
  };

  const handleCaptureGps = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      toast.error(isSw ? "GPS haipatikani kwenye simu hii" : "GPS is not available on this device");
      return;
    }
    setCapturingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = `${pos.coords.latitude.toFixed(5)}, ${pos.coords.longitude.toFixed(5)}`;
        setGpsLocation(coords);
        setCapturingGps(false);
        toast.success(isSw ? "Mahali pa GPS pameambatanishwa" : "GPS location attached");
      },
      () => {
        setCapturingGps(false);
        toast.error(isSw ? "Imeshindikana kupata GPS — unaweza kuandika jina la eneo" : "Could not capture GPS — you can type your location instead");
      },
      { enableHighAccuracy: true, timeout: 8000 },
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericAmount = Number(String(amount).replace(/,/g, "").trim());
    if (!driverName.trim() || !driverPhone.trim()) {
      toast.error(
        isSw
          ? "Tafadhali jaza jina lako na namba ya simu."
          : "Please enter your name and phone number.",
      );
      return;
    }
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      toast.error(
        isSw
          ? "Tafadhali weka kiasi sahihi cha pesa unachoomba."
          : "Please enter a valid amount to request.",
      );
      return;
    }
    if (!reason.trim()) {
      toast.error(
        isSw
          ? "Tafadhali eleza sababu ya kuomba pesa."
          : "Please explain the reason for requesting money.",
      );
      return;
    }

    setSubmitting(true);
    try {
      const res = await submitDriverMoneyRequestPublic({
        machineId: machine.id,
        driverName: driverName.trim(),
        driverPhone: driverPhone.trim(),
        amount: numericAmount,
        currency,
        category,
        priority,
        paymentMethod,
        paymentPhone: paymentPhone.trim() || driverPhone.trim(),
        reason: reason.trim(),
        gpsLocation: gpsLocation.trim() || null,
        driverId: defaultDriverId || null,
        tripId: tripId || null,
      });

      setConfirmed({
        id: res.id,
        request_number: res.request_number,
        amount: numericAmount,
        currency,
      });
      toast.success(
        isSw
          ? `Ombi la pesa (${res.request_number}) limetumwa kwa usimamizi!`
          : `Money request ${res.request_number} sent to Management & Finance!`,
      );
      onSubmitted?.({ id: res.id, request_number: res.request_number });
    } catch (err: any) {
      toast.error(err?.message || (isSw ? "Imeshindikana kutuma ombi la pesa" : "Failed to send money request"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-md max-h-[92vh] overflow-y-auto p-5">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <div className="h-8 w-8 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <Banknote className="h-4 w-4" />
            </div>
            <span>{isSw ? "Omba Pesa (QR)" : "Ask for Money"}</span>
          </DialogTitle>
          <DialogDescription className="text-xs">
            {isSw
              ? "Tuma ombi la fedha ya safari, dharura au gharama ya barabarani moja kwa moja kwa meneja na uhasibu."
              : "Send a cash advance, safari float, or road expense request directly to Management & Finance."}
          </DialogDescription>
        </DialogHeader>

        {/* Locked Scanned Vehicle Context */}
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-9 w-9 rounded-lg bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
              <Truck className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-foreground truncate">
                {machine.name || "Vehicle"}
              </p>
              <p className="text-[11px] text-muted-foreground truncate">
                {[machine.make, machine.model].filter(Boolean).join(" · ") || "Scanned Vehicle"}
              </p>
            </div>
          </div>
          {machine.plate_number && (
            <Badge className="bg-amber-400 text-black hover:bg-amber-400 font-mono font-black text-[11px] border border-amber-500 shrink-0">
              {machine.plate_number}
            </Badge>
          )}
        </div>

        {confirmed ? (
          <div className="space-y-4 py-3 text-center">
            <div className="mx-auto h-14 w-14 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
              <CheckCircle2 className="h-8 w-8" />
            </div>
            <div className="space-y-1">
              <h3 className="text-base font-bold text-foreground">
                {isSw ? "Ombi Lako Limetumwa!" : "Money Request Sent!"}
              </h3>
              <p className="text-xs text-muted-foreground">
                {isSw
                  ? "Meneja na Mhasibu watapokea ombi hili mara moja kwenye Approvals Hub."
                  : "Management and Finance have received this request in Approvals Hub."}
              </p>
            </div>
            <div className="rounded-xl border border-border bg-muted/40 p-3.5 space-y-1.5 text-left text-xs">
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">{isSw ? "Namba ya Ombi" : "Reference"}:</span>
                <span className="font-mono font-bold text-foreground">{confirmed.request_number}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">{isSw ? "Kiasi" : "Amount"}:</span>
                <span className="font-bold text-emerald-600 dark:text-emerald-400">
                  {confirmed.currency === "USD"
                    ? `USD ${confirmed.amount.toLocaleString()}`
                    : formatMoney(confirmed.amount)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">{isSw ? "Hali" : "Status"}:</span>
                <Badge variant="outline" className="text-[10px] border-amber-500/40 text-amber-600">
                  {isSw ? "Inasubiri Idhini" : "Pending Approval"}
                </Badge>
              </div>
            </div>
            <Button className="w-full h-11" onClick={() => handleClose(false)}>
              {isSw ? "Rudi Kwenye Gari" : "Back to Vehicle Options"}
            </Button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3.5 pt-1">
            {/* Driver Identity */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <Label className="text-xs flex items-center gap-1">
                  <User className="h-3 w-3 text-muted-foreground" />
                  {isSw ? "Jina la Dereva *" : "Driver Name *"}
                </Label>
                <Input
                  value={driverName}
                  onChange={(e) => setDriverName(e.target.value)}
                  placeholder={isSw ? "Andika jina lako kamili" : "Your full name"}
                  className="h-10 text-sm"
                  required
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs flex items-center gap-1">
                  <Phone className="h-3 w-3 text-muted-foreground" />
                  {isSw ? "Namba ya Simu *" : "Phone Number *"}
                </Label>
                <Input
                  type="tel"
                  value={driverPhone}
                  onChange={(e) => {
                    setDriverPhone(e.target.value);
                    if (!paymentPhone || paymentPhone === driverPhone) {
                      setPaymentPhone(e.target.value);
                    }
                  }}
                  placeholder="+255 7XX XXX XXX"
                  className="h-10 text-sm"
                  required
                />
              </div>
            </div>

            {/* Category */}
            <div className="space-y-1">
              <Label className="text-xs">
                {isSw ? "Aina ya Mahitaji ya Pesa *" : "What is the money for? *"}
              </Label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as DriverMoneyCategory)}
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                {DRIVER_MONEY_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {isSw ? c.labelSw : c.labelEn}
                  </option>
                ))}
              </select>
            </div>

            {/* Amount & Currency */}
            <div className="space-y-1.5">
              <Label className="text-xs">
                {isSw ? "Kiasi Unachoomba *" : "Amount Requested *"}
              </Label>
              <div className="flex gap-2">
                <select
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value as "TZS" | "USD")}
                  className="h-11 w-24 rounded-md border border-input bg-background px-2.5 text-sm font-semibold"
                >
                  <option value="TZS">TZS</option>
                  <option value="USD">USD</option>
                </select>
                <Input
                  type="number"
                  inputMode="decimal"
                  min={1}
                  step="any"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder={currency === "TZS" ? "e.g. 150000" : "e.g. 100"}
                  className="h-11 text-base font-bold flex-1"
                  required
                />
              </div>
              {currency === "TZS" && (
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {TZS_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setAmount(String(preset))}
                      className="rounded-full border border-border bg-muted/40 hover:bg-emerald-500/10 hover:border-emerald-500/40 px-2.5 py-0.5 text-[11px] font-medium text-foreground transition-colors"
                    >
                      {preset.toLocaleString()}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Priority */}
            <div className="space-y-1">
              <Label className="text-xs">{isSw ? "Uharaka" : "Urgency"}</Label>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: "standard", label: isSw ? "Kawaida" : "Standard" },
                    { id: "urgent", label: isSw ? "Haraka" : "Urgent" },
                    { id: "emergency", label: isSw ? "Dharura" : "Emergency" },
                  ] as Array<{ id: DriverMoneyPriority; label: string }>
                ).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setPriority(p.id)}
                    className={`h-9 rounded-lg border text-xs font-semibold transition-all ${
                      priority === p.id
                        ? p.id === "emergency"
                          ? "border-rose-500 bg-rose-600 text-white shadow-sm"
                          : p.id === "urgent"
                          ? "border-amber-500 bg-amber-500 text-white shadow-sm"
                          : "border-primary bg-primary text-primary-foreground shadow-sm"
                        : "border-border bg-card text-muted-foreground hover:bg-muted"
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Payment Method & Receiving Phone */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <Label className="text-xs">
                  {isSw ? "Njia ya Kupokea Pesa" : "Receive Money Via"}
                </Label>
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value as DriverMoneyPaymentMethod)}
                  className="h-10 w-full rounded-md border border-input bg-background px-2.5 text-xs font-medium"
                >
                  <option value="mobile_money">
                    {isSw ? "Simu (M-Pesa / Mixx / Airtel)" : "Mobile Money (M-Pesa / Tigo / Airtel)"}
                  </option>
                  <option value="cash">{isSw ? "Taslimu (Cash)" : "Cash at Office / Depot"}</option>
                  <option value="bank_transfer">{isSw ? "Benki" : "Bank Transfer"}</option>
                </select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">
                  {paymentMethod === "bank_transfer"
                    ? isSw
                      ? "Namba ya Akaunti / Jina"
                      : "Account / Payment Details"
                    : isSw
                    ? "Namba ya Kupokea Pesa"
                    : "Receiving Phone Number"}
                </Label>
                <Input
                  value={paymentPhone}
                  onChange={(e) => setPaymentPhone(e.target.value)}
                  placeholder={driverPhone || "+255 7XX XXX XXX"}
                  className="h-10 text-sm"
                />
              </div>
            </div>

            {/* Reason */}
            <div className="space-y-1">
              <Label className="text-xs">
                {isSw ? "Maelezo / Sababu ya Ombi *" : "Reason & Details *"}
              </Label>
              <Textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                rows={3}
                placeholder={
                  isSw
                    ? "Mfano: Malipo ya mpaka Tunduma, panja ya tairi nyuma, au posho ya safari..."
                    : "e.g., Border clearance fee at Tunduma, rear tyre puncture repair, or trip safari float..."
                }
                className="text-sm"
                required
              />
            </div>

            {/* Optional Location / GPS */}
            <div className="space-y-1">
              <Label className="text-xs">
                {isSw ? "Mahali Ulipo (hiari)" : "Current Location (optional)"}
              </Label>
              <div className="flex gap-2">
                <Input
                  value={gpsLocation}
                  onChange={(e) => setGpsLocation(e.target.value)}
                  placeholder={isSw ? "Mfano: Mikumi, Morogoro au GPS" : "e.g. Mikumi, Morogoro or GPS"}
                  className="h-9 text-xs flex-1"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleCaptureGps}
                  disabled={capturingGps}
                  className="h-9 px-2.5 text-xs gap-1 shrink-0"
                >
                  {capturingGps ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <MapPin className="h-3.5 w-3.5 text-primary" />
                  )}
                  GPS
                </Button>
              </div>
            </div>

            <Button
              type="submit"
              disabled={submitting}
              className="w-full h-11 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold gap-2 shadow-sm"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {isSw ? "Inatuma Ombi..." : "Sending Request..."}
                </>
              ) : (
                <>
                  <Send className="h-4 w-4" />
                  {isSw ? "Tuma Ombi la Pesa" : "Send Money Request"}
                </>
              )}
            </Button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
