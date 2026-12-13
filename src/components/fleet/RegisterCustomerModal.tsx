import { useState, useEffect } from "react";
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
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  RegisteredCustomer,
  saveCustomCustomer,
} from "@/services/customerService";
import { toast } from "sonner";
import { Plus, Save } from "lucide-react";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCustomerRegistered?: (customer: RegisteredCustomer) => void;
  editingCustomer?: RegisteredCustomer | null;
}

const COMMON_CATEGORIES = [
  "Fast-Moving Consumer Goods & Beverages",
  "Beverage & Bottling",
  "Bulk Petroleum & Fuel Haulage",
  "International Shipping, Clearing & Forwarding",
  "Commercial Distribution & General Haulage",
  "Mining & Heavy Industrial Logistics",
  "Agricultural Produce & Grain Haulage",
  "Building Materials & Construction",
  "Other Commercial Consignment",
];

const COMMON_PAYMENT_TERMS = [
  "Within 30 Days (Direct Bank Transfer / EFT)",
  "Upon Delivery & Offloading",
  "Within 15 Days (Direct Bank Transfer)",
  "Within 7 Days of Invoicing",
  "50% Advance / 50% Upon Offloading",
  "Cash on Delivery / Lipa Namba",
];

const COMMON_COUNTRIES = [
  "Tanzania",
  "Rwanda",
  "Uganda",
  "DR Congo (DRC)",
  "Zambia",
  "Kenya",
  "Malawi",
  "Eswatini",
  "South Africa",
  "Burundi",
  "Mozambique",
  "Botswana",
  "United Arab Emirates",
  "Other",
];

export function RegisterCustomerModal({
  open,
  onOpenChange,
  onCustomerRegistered,
  editingCustomer = null,
}: Props) {
  const isEditing = Boolean(editingCustomer);

  const [name, setName] = useState("");
  const [shortName, setShortName] = useState("");
  const [address, setAddress] = useState("");
  const [contactDetails, setContactDetails] = useState("");
  const [tin, setTin] = useState("");
  const [vrn, setVrn] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [country, setCountry] = useState("Tanzania");
  const [customCountry, setCustomCountry] = useState("");
  const [city, setCity] = useState("");
  const [industryCategory, setIndustryCategory] = useState(COMMON_CATEGORIES[0]);
  const [customCategory, setCustomCategory] = useState("");
  const [defaultCargo, setDefaultCargo] = useState("");
  const [defaultPaymentTerms, setDefaultPaymentTerms] = useState(COMMON_PAYMENT_TERMS[0]);
  const [customPaymentTerms, setCustomPaymentTerms] = useState("");
  const [isFuelCarrier, setIsFuelCarrier] = useState(false);
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);

  const resetForm = () => {
    setName("");
    setShortName("");
    setAddress("");
    setContactDetails("");
    setTin("");
    setVrn("");
    setPhone("");
    setEmail("");
    setCountry("Tanzania");
    setCustomCountry("");
    setCity("");
    setIndustryCategory(COMMON_CATEGORIES[0]);
    setCustomCategory("");
    setDefaultCargo("");
    setDefaultPaymentTerms(COMMON_PAYMENT_TERMS[0]);
    setCustomPaymentTerms("");
    setIsFuelCarrier(false);
    setNotes("");
  };

  useEffect(() => {
    if (!open) return;
    if (editingCustomer) {
      setName(editingCustomer.name || "");
      setShortName(editingCustomer.shortName || editingCustomer.name || "");
      setAddress(editingCustomer.address || "");
      setContactDetails(editingCustomer.contactDetails || "");
      setTin(editingCustomer.tin || "");
      setVrn(editingCustomer.vrn || "");
      setPhone(editingCustomer.phone || "");
      setEmail(editingCustomer.email || "");

      const existingCountry = (editingCustomer.country || "Tanzania").trim();
      if (COMMON_COUNTRIES.includes(existingCountry)) {
        setCountry(existingCountry);
        setCustomCountry("");
      } else {
        setCountry("Other");
        setCustomCountry(existingCountry);
      }
      setCity(editingCustomer.city || "");

      const existingCat = (editingCustomer.industryCategory || "").trim();
      if (COMMON_CATEGORIES.includes(existingCat)) {
        setIndustryCategory(existingCat);
        setCustomCategory("");
      } else if (existingCat) {
        setIndustryCategory("__custom__");
        setCustomCategory(existingCat);
      } else {
        setIndustryCategory(COMMON_CATEGORIES[0]);
        setCustomCategory("");
      }

      const existingTerms = (editingCustomer.defaultPaymentTerms || "").trim();
      if (COMMON_PAYMENT_TERMS.includes(existingTerms)) {
        setDefaultPaymentTerms(existingTerms);
        setCustomPaymentTerms("");
      } else if (existingTerms) {
        setDefaultPaymentTerms("__custom__");
        setCustomPaymentTerms(existingTerms);
      } else {
        setDefaultPaymentTerms(COMMON_PAYMENT_TERMS[0]);
        setCustomPaymentTerms("");
      }

      setDefaultCargo(editingCustomer.defaultCargo || "");
      setIsFuelCarrier(Boolean(editingCustomer.isFuelCarrier));
      setNotes(editingCustomer.notes || "");
    } else {
      resetForm();
    }
  }, [open, editingCustomer]);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) {
      toast.error("Please enter the official company or customer name");
      return;
    }

    setSaving(true);
    try {
      const finalCategory =
        industryCategory === "__custom__"
          ? customCategory.trim() || "Commercial Consignment"
          : industryCategory;

      const finalTerms =
        defaultPaymentTerms === "__custom__"
          ? customPaymentTerms.trim() || "Upon Delivery & Offloading"
          : defaultPaymentTerms;

      const finalCountry =
        country === "Other"
          ? customCountry.trim() || "Tanzania"
          : country;

      const savedCustomer = saveCustomCustomer({
        id: editingCustomer?.id,
        name: cleanName.toUpperCase(),
        shortName: shortName.trim() || cleanName,
        address: address.trim() || undefined,
        contactDetails: contactDetails.trim() || undefined,
        tin: tin.trim() || undefined,
        vrn: vrn.trim() || undefined,
        phone: phone.trim() || undefined,
        email: email.trim() || undefined,
        country: finalCountry,
        city: city.trim() || undefined,
        industryCategory: finalCategory,
        defaultCargo: defaultCargo.trim() || "Commercial Consignment / Bulk Cargo",
        defaultPaymentTerms: finalTerms,
        isFuelCarrier,
        notes: notes.trim() || undefined,
      });

      toast.success(
        isEditing
          ? `Customer profile "${savedCustomer.name}" updated across all modules`
          : `Customer "${savedCustomer.name}" registered and available everywhere`
      );
      onCustomerRegistered?.(savedCustomer);
      resetForm();
      onOpenChange(false);
    } catch (err: any) {
      toast.error(err.message || "Failed to save customer");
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
            {isEditing ? `Edit Customer Profile — ${editingCustomer?.name}` : "Register New Customer"}
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Customers saved here automatically appear across Trips, Customer Order Requests, Waybills, and Commercial Invoices.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSave} className="space-y-4 py-2">
          {/* Customer / Company Name & Short Name */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1.5 sm:col-span-2">
              <Label className="text-xs font-semibold">
                Customer / Company Name <span className="text-destructive">*</span>
              </Label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. BONITE BOTTLERS / BAKHRESA GROUP"
                className="h-9 text-xs sm:text-sm font-semibold uppercase"
                autoFocus
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-medium">Short Display Name</Label>
              <Input
                value={shortName}
                onChange={(e) => setShortName(e.target.value)}
                placeholder="e.g. Bakhresa"
                className="h-9 text-xs sm:text-sm"
              />
            </div>
          </div>

          {/* Physical / Postal Address */}
          <div className="space-y-1.5">
            <Label className="text-xs font-semibold">Address</Label>
            <Input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="e.g. P.O. Box 72675, Mbezi Beach, Plot 246/247 Block D"
              className="h-9 text-xs"
            />
          </div>

          {/* Country & City */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">Country</Label>
              <Select value={country} onValueChange={setCountry}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue placeholder="Select country" />
                </SelectTrigger>
                <SelectContent>
                  {COMMON_COUNTRIES.map((c) => (
                    <SelectItem key={c} value={c} className="text-xs">
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {country === "Other" && (
                <Input
                  value={customCountry}
                  onChange={(e) => setCustomCountry(e.target.value)}
                  placeholder="Enter country name..."
                  className="h-8 text-xs mt-1"
                />
              )}
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-semibold">City</Label>
              <Input
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="e.g. Dar es Salaam, Kigali, Kampala, Lusaka"
                className="h-9 text-xs"
              />
            </div>
          </div>

          {/* Tax Registration: TIN & VRN */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-lg border border-border bg-muted/20 p-3">
            <div className="space-y-1">
              <Label className="text-xs font-semibold">TIN (Tax Identification Number)</Label>
              <Input
                value={tin}
                onChange={(e) => setTin(e.target.value)}
                placeholder="e.g. 123-456-789"
                className="h-8 text-xs font-mono bg-background"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-semibold">VRN (VAT Registration Number)</Label>
              <Input
                value={vrn}
                onChange={(e) => setVrn(e.target.value)}
                placeholder="e.g. 40-012345-A"
                className="h-8 text-xs font-mono bg-background"
              />
            </div>
          </div>

          {/* Contact Person / Details, Phone/Mobile, Email */}
          <div className="space-y-3 pt-1 border-t border-border">
            <div className="space-y-1">
              <Label className="text-xs font-semibold">Contact Details (Contact Person / Desk)</Label>
              <Input
                value={contactDetails}
                onChange={(e) => setContactDetails(e.target.value)}
                placeholder="e.g. John Mushi — Logistics Manager / Dispatch Desk"
                className="h-9 text-xs"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Phone / Mobile</Label>
                <Input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+255 7XX XXX XXX"
                  className="h-9 text-xs font-mono"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Email</Label>
                <Input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="logistics@client.co.tz"
                  className="h-9 text-xs"
                />
              </div>
            </div>
          </div>

          {/* Fleet Operations Defaults */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 border-t border-border">
            <div className="space-y-1.5">
              <Label className="text-xs font-medium">Industry Category</Label>
              <Select value={industryCategory} onValueChange={setIndustryCategory}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue placeholder="Select industry category" />
                </SelectTrigger>
                <SelectContent>
                  {COMMON_CATEGORIES.map((cat) => (
                    <SelectItem key={cat} value={cat} className="text-xs">
                      {cat}
                    </SelectItem>
                  ))}
                  <SelectItem value="__custom__" className="text-xs text-primary font-medium">
                    + Other / Enter Custom Category...
                  </SelectItem>
                </SelectContent>
              </Select>
              {industryCategory === "__custom__" && (
                <Input
                  value={customCategory}
                  onChange={(e) => setCustomCategory(e.target.value)}
                  placeholder="Type industry category..."
                  className="h-8 text-xs mt-1"
                />
              )}
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-medium">Default Payment Terms</Label>
              <Select value={defaultPaymentTerms} onValueChange={setDefaultPaymentTerms}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue placeholder="Select default payment terms" />
                </SelectTrigger>
                <SelectContent>
                  {COMMON_PAYMENT_TERMS.map((term) => (
                    <SelectItem key={term} value={term} className="text-xs">
                      {term}
                    </SelectItem>
                  ))}
                  <SelectItem value="__custom__" className="text-xs text-primary font-medium">
                    + Custom Payment Terms...
                  </SelectItem>
                </SelectContent>
              </Select>
              {defaultPaymentTerms === "__custom__" && (
                <Input
                  value={customPaymentTerms}
                  onChange={(e) => setCustomPaymentTerms(e.target.value)}
                  placeholder="Type custom payment terms..."
                  className="h-8 text-xs mt-1"
                />
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-center">
            <div className="space-y-1 sm:col-span-2">
              <Label className="text-xs font-medium">Default Cargo Specification</Label>
              <Input
                value={defaultCargo}
                onChange={(e) => setDefaultCargo(e.target.value)}
                placeholder="e.g. Bulk Petroleum Diesel / Containerized Cargo"
                className="h-9 text-xs"
              />
            </div>

            <div className="flex items-center justify-between gap-2 rounded-lg border border-border p-2.5 bg-muted/20 mt-4 sm:mt-5">
              <div>
                <Label className="text-xs font-medium cursor-pointer">Fuel Carrier</Label>
                <p className="text-[10px] text-muted-foreground">Tanker / AGO</p>
              </div>
              <Switch checked={isFuelCarrier} onCheckedChange={setIsFuelCarrier} />
            </div>
          </div>

          <div className="space-y-1">
            <Label className="text-xs font-medium">Additional Notes (Optional)</Label>
            <Textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Contract notes, delivery instructions, or billing contacts..."
              className="text-xs"
            />
          </div>

          <DialogFooter className="pt-2 flex flex-col sm:flex-row gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              className="w-full sm:w-auto h-9 text-xs"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={saving || !name.trim()}
              className="w-full sm:w-auto h-9 text-xs gap-1.5 font-bold"
            >
              {isEditing ? <Save className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
              {isEditing ? "Save Customer Changes" : "Register Customer"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
