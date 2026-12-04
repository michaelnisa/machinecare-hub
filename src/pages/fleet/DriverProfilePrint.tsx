import React, { useEffect, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import {
  SAFE_DRIVER_COLUMNS,
  SAFE_MACHINE_COLUMNS,
  parseDriver,
  parseMachine,
  formatDriverContract,
  type FleetDriver,
  type FleetVehicle,
} from "@/lib/fleet-metadata";
import { scheduleStatus } from "@/lib/machine-constants";
import { formatDate } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { CoverImage } from "@/components/CoverImage";
import { CompanyBrandLogo } from "@/components/CompanyBrandLogo";
import { PageLoader } from "@/components/PageLoader";
import { Printer, ArrowLeft, User, Phone, MapPin, ShieldCheck, Truck } from "lucide-react";

export default function DriverProfilePrint() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { organisation, user, profile } = useAuth();
  const [loading, setLoading] = useState(true);
  const [driver, setDriver] = useState<FleetDriver | null>(null);
  const [assignedVehicle, setAssignedVehicle] = useState<FleetVehicle | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      if (!id) {
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        let q = supabase.from("drivers").select(SAFE_DRIVER_COLUMNS).eq("id", id);
        if (organisation?.id || profile?.organisation_id) {
          q = q.eq("organisation_id", organisation?.id || profile?.organisation_id || "");
        }
        const { data } = await q.maybeSingle();
        if (!active) return;

        if (data) {
          const parsed = parseDriver(data);
          setDriver(parsed);
          if (parsed.assigned_vehicle_id) {
            const { data: vData } = await supabase
              .from("machines")
              .select(SAFE_MACHINE_COLUMNS)
              .eq("id", parsed.assigned_vehicle_id)
              .maybeSingle();
            if (active && vData) {
              setAssignedVehicle(parseMachine(vData));
            }
          }
        }
      } catch (err) {
        console.error("Failed to load driver profile for printing:", err);
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [id, organisation?.id, profile?.organisation_id]);

  const companyName =
    organisation?.name && organisation.name !== "MachineCare" && organisation.name !== "My Company"
      ? organisation.name
      : user?.user_metadata?.company_name ||
        user?.user_metadata?.organisation_name ||
        "LOGISTIXWARE LOGISTICS & HAULAGE LTD";

  if (loading) return <PageLoader />;

  if (!driver) {
    return (
      <div className="min-h-screen bg-slate-100 p-8 text-center text-slate-600 space-y-4">
        <p className="text-base font-semibold">Driver KYC record not found.</p>
        <Button variant="outline" size="sm" onClick={() => navigate("/fleet/drivers")} className="gap-2">
          <ArrowLeft className="h-4 w-4" /> Back to Drivers
        </Button>
      </div>
    );
  }

  const licStatus = scheduleStatus(driver.licence_expiry);
  const medStatus = driver.medical_expiry ? scheduleStatus(driver.medical_expiry) : null;

  return (
    <div className="min-h-screen bg-slate-100 p-4 md:p-8 print:p-0 print:bg-white text-slate-900">
      {/* Control Toolbar */}
      <div className="max-w-3xl mx-auto mb-6 flex items-center justify-between print:hidden">
        <Button variant="outline" size="sm" onClick={() => navigate(-1)} className="gap-2 bg-white">
          <ArrowLeft className="h-4 w-4" /> Back to Drivers
        </Button>
        <Button size="sm" onClick={() => window.print()} className="gap-2 bg-primary text-primary-foreground">
          <Printer className="h-4 w-4" /> Print Driver Profile
        </Button>
      </div>

      {/* Printable A4 Sheet */}
      <div
        className="max-w-3xl mx-auto bg-white p-8 md:p-10 rounded-lg shadow-sm print:shadow-none print:border-none border border-slate-200"
        style={{ fontFamily: "Calibri, Arial, sans-serif" }}
      >
        {/* Header */}
        <div className="border-b-2 border-slate-900 pb-4 mb-5">
          <div className="flex justify-between items-start gap-4">
            <div className="flex items-center gap-3">
              <CompanyBrandLogo
                logoUrl={organisation?.logo_url}
                companyName={companyName}
                className="h-12 w-12 rounded-lg border border-slate-200"
              />
              <div>
                <h1 className="text-xl font-bold tracking-tight text-slate-900 uppercase">
                  {companyName}
                </h1>
                <p className="text-xs text-slate-600 uppercase tracking-widest mt-0.5">
                  Fleet Operations &amp; Human Resources Compliance
                </p>
              </div>
            </div>
            <div className="text-right space-y-1">
              <span className="inline-block text-xs font-mono font-bold bg-slate-100 px-2.5 py-1 rounded border border-slate-300">
                Code: {driver.driver_code}
              </span>
              <div className="text-[11px] uppercase font-bold text-emerald-700">
                Status: {driver.status}
              </div>
              <div className="text-[10px] text-slate-500">
                Printed: {formatDate(new Date())}
              </div>
            </div>
          </div>
          <div className="text-center mt-5">
            <h2 className="text-base font-bold uppercase tracking-wider text-slate-900 border-y border-slate-300 py-1.5 bg-slate-50">
              Commercial Driver Profile &amp; Dual-KYC Verification Dossier
            </h2>
          </div>
        </div>

        {/* Section 1: Driver Identity & Vehicle Coupling */}
        <div className="mb-5 space-y-2">
          <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide border-b border-slate-300 pb-1">
            Section 1: Driver Identity &amp; Assignment
          </h3>
          <div className="flex items-start gap-4 pt-1">
            <div className="h-24 w-24 rounded-lg border border-slate-300 bg-slate-50 overflow-hidden shrink-0 flex items-center justify-center">
              <CoverImage
                value={driver.photo_url}
                alt={driver.full_name}
                className="h-full w-full object-cover"
                fallback={<User className="h-10 w-10 text-slate-400" />}
              />
            </div>

            <div className="flex-1 grid grid-cols-2 gap-x-5 gap-y-2 text-xs">
              <div className="flex items-baseline">
                <span className="w-28 font-semibold text-slate-600 shrink-0">Full Name:</span>
                <span className="flex-1 border-b border-slate-300 font-bold text-slate-900 pb-0.5">
                  {driver.full_name}
                </span>
              </div>
              <div className="flex items-baseline">
                <span className="w-28 font-semibold text-slate-600 shrink-0">Driver Code:</span>
                <span className="flex-1 border-b border-slate-300 font-mono font-bold text-slate-900 pb-0.5">
                  {driver.driver_code}
                </span>
              </div>
              <div className="flex items-baseline">
                <span className="w-28 font-semibold text-slate-600 shrink-0">Phone:</span>
                <span className="flex-1 border-b border-slate-300 font-semibold text-slate-900 pb-0.5">
                  {driver.phone || "—"}
                </span>
              </div>
              <div className="flex items-baseline">
                <span className="w-28 font-semibold text-slate-600 shrink-0">Email:</span>
                <span className="flex-1 border-b border-slate-300 font-medium text-slate-900 pb-0.5 truncate">
                  {driver.email || "—"}
                </span>
              </div>
              <div className="flex items-baseline">
                <span className="w-28 font-semibold text-slate-600 shrink-0">Contract Term:</span>
                <span className="flex-1 border-b border-slate-300 font-semibold text-slate-900 pb-0.5">
                  {formatDriverContract(driver.contract_type)}
                </span>
              </div>
              <div className="flex items-baseline">
                <span className="w-28 font-semibold text-slate-600 shrink-0">Start Date:</span>
                <span className="flex-1 border-b border-slate-300 font-medium text-slate-900 pb-0.5">
                  {driver.date_of_joining ? formatDate(driver.date_of_joining) : "—"}
                </span>
              </div>
              <div className="col-span-2 flex items-baseline">
                <span className="w-28 font-semibold text-slate-600 shrink-0">Assigned Truck:</span>
                <span className="flex-1 border-b border-slate-300 font-semibold text-slate-900 pb-0.5 flex items-center gap-1.5">
                  <Truck className="h-3 w-3 text-slate-500" />
                  {assignedVehicle
                    ? `${assignedVehicle.plate_number || assignedVehicle.name} (${assignedVehicle.make || ""} ${assignedVehicle.model || ""})`.trim()
                    : "Unassigned / Pool Driver"}
                </span>
              </div>
              <div className="col-span-2 flex items-baseline">
                <span className="w-28 font-semibold text-slate-600 shrink-0">Residence:</span>
                <span className="flex-1 border-b border-slate-300 font-medium text-slate-900 pb-0.5">
                  {driver.residential_address || driver.address || "Not recorded"}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Section 2: Driving Licence, Medical & KYC IDs */}
        <div className="mb-5 space-y-2">
          <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide border-b border-slate-300 pb-1">
            Section 2: Driving Licence, Medical Clearance &amp; Legal KYC
          </h3>
          <div className="grid grid-cols-3 gap-3 pt-1 text-xs">
            <div className="p-2.5 rounded border border-slate-300 bg-slate-50">
              <span className="text-[10px] uppercase text-slate-500 block">Licence No. &amp; Class</span>
              <strong className="font-mono text-slate-900">
                {driver.licence_number || "Not recorded"} {driver.licence_class ? `(Class ${driver.licence_class})` : ""}
              </strong>
            </div>
            <div className="p-2.5 rounded border border-slate-300 bg-slate-50">
              <span className="text-[10px] uppercase text-slate-500 block">Licence Expiry</span>
              <strong className="text-slate-900">{formatDate(driver.licence_expiry)}</strong>
              <span className="ml-1.5 text-[10px] uppercase font-bold text-slate-600">({licStatus})</span>
            </div>
            <div className="p-2.5 rounded border border-slate-300 bg-slate-50">
              <span className="text-[10px] uppercase text-slate-500 block">Medical Expiry</span>
              <strong className="text-slate-900">{formatDate(driver.medical_expiry)}</strong>
              {medStatus && <span className="ml-1.5 text-[10px] uppercase font-bold text-slate-600">({medStatus})</span>}
            </div>
            <div className="p-2.5 rounded border border-slate-300 bg-slate-50">
              <span className="text-[10px] uppercase text-slate-500 block">NIDA Number</span>
              <strong className="font-mono text-slate-900 break-all">{driver.nida_number || "Not recorded"}</strong>
            </div>
            <div className="p-2.5 rounded border border-slate-300 bg-slate-50">
              <span className="text-[10px] uppercase text-slate-500 block">Passport Number</span>
              <strong className="font-mono text-slate-900">{driver.passport_number || "Not recorded"}</strong>
            </div>
            <div className="p-2.5 rounded border border-slate-300 bg-slate-50">
              <span className="text-[10px] uppercase text-slate-500 block">{driver.other_id_type || "Secondary ID"}</span>
              <strong className="font-mono text-slate-900">{driver.other_id_number || "Not recorded"}</strong>
            </div>
          </div>
        </div>

        {/* Section 3: Dual Next of Kin Emergency Profile */}
        <div className="mb-5 space-y-2">
          <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide border-b border-slate-300 pb-1">
            Section 3: Emergency Next of Kin Contacts (Dual KYC)
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            {/* NOK 1 */}
            <div className="p-3 rounded border border-slate-300 bg-slate-50/70 flex items-start gap-3">
              <div className="h-14 w-14 rounded border border-slate-300 bg-white overflow-hidden shrink-0 flex items-center justify-center">
                <CoverImage
                  value={driver.next_of_kin_photo_url}
                  alt={driver.next_of_kin_name || "NOK 1"}
                  className="h-full w-full object-cover"
                  fallback={<User className="h-6 w-6 text-slate-400" />}
                />
              </div>
              <div className="text-xs space-y-0.5 min-w-0">
                <span className="text-[10px] font-bold uppercase text-slate-500 block">Primary (NOK 1)</span>
                <div className="font-bold text-slate-900">{driver.next_of_kin_name || "Not recorded"}</div>
                <div className="text-slate-600">Relation: {driver.next_of_kin_relation || "—"}</div>
                {driver.next_of_kin_nida && (
                  <div className="text-slate-600 font-mono text-[11px]">NIDA: {driver.next_of_kin_nida}</div>
                )}
                <div className="text-slate-700 flex items-center gap-1">
                  <Phone className="h-3 w-3" /> {driver.next_of_kin_phone || "—"}
                </div>
                <div className="text-slate-600 flex items-start gap-1">
                  <MapPin className="h-3 w-3 shrink-0 mt-0.5" />
                  <span>{driver.next_of_kin_address || "—"}</span>
                </div>
              </div>
            </div>

            {/* NOK 2 */}
            <div className="p-3 rounded border border-slate-300 bg-slate-50/70 flex items-start gap-3">
              <div className="h-14 w-14 rounded border border-slate-300 bg-white overflow-hidden shrink-0 flex items-center justify-center">
                <CoverImage
                  value={driver.next_of_kin_2_photo_url}
                  alt={driver.next_of_kin_2_name || "NOK 2"}
                  className="h-full w-full object-cover"
                  fallback={<User className="h-6 w-6 text-slate-400" />}
                />
              </div>
              <div className="text-xs space-y-0.5 min-w-0">
                <span className="text-[10px] font-bold uppercase text-slate-500 block">Secondary (NOK 2)</span>
                <div className="font-bold text-slate-900">{driver.next_of_kin_2_name || "Not recorded"}</div>
                <div className="text-slate-600">Relation: {driver.next_of_kin_2_relation || "—"}</div>
                {driver.next_of_kin_2_nida && (
                  <div className="text-slate-600 font-mono text-[11px]">NIDA: {driver.next_of_kin_2_nida}</div>
                )}
                <div className="text-slate-700 flex items-center gap-1">
                  <Phone className="h-3 w-3" /> {driver.next_of_kin_2_phone || "—"}
                </div>
                <div className="text-slate-600 flex items-start gap-1">
                  <MapPin className="h-3 w-3 shrink-0 mt-0.5" />
                  <span>{driver.next_of_kin_2_address || "—"}</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Operational Notes */}
        {driver.user_notes && (
          <div className="mb-5 p-3 rounded border border-slate-300 bg-slate-50 text-xs">
            <span className="font-bold text-slate-800 block mb-1">Operational Notes &amp; Remarks:</span>
            <p className="text-slate-700 whitespace-pre-wrap">{driver.user_notes}</p>
          </div>
        )}

        {/* Verification Signatures */}
        <div className="border-t border-slate-300 pt-4 grid grid-cols-3 gap-6 text-xs">
          <div>
            <div className="h-8 border-b border-slate-400" />
            <span className="text-[11px] font-semibold text-slate-700 block mt-1">Driver Signature</span>
          </div>
          <div>
            <div className="h-8 border-b border-slate-400" />
            <span className="text-[11px] font-semibold text-slate-700 block mt-1">HR / Fleet Manager Verification</span>
          </div>
          <div>
            <div className="h-8 border-b border-slate-400" />
            <span className="text-[11px] font-semibold text-slate-700 block mt-1">Date &amp; Official Stamp</span>
          </div>
        </div>

        {/* Footer */}
        <div className="mt-6 pt-3 border-t-2 border-slate-900 text-center text-[10px] text-slate-500 uppercase tracking-wider flex items-center justify-center gap-1.5">
          <ShieldCheck className="h-3.5 w-3.5" />
          Confidential Fleet &amp; HR Driver KYC Dossier • {companyName}
        </div>
      </div>
    </div>
  );
}
