import React, { useEffect, useRef, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import {
  syncHrDataFromCloud,
  getHrEmployees,
  getLeaveBalances,
  getStaffLoans,
  formatEmploymentType,
  type HrEmployee,
} from "@/services/hrService";
import { Button } from "@/components/ui/button";
import { CoverImage } from "@/components/CoverImage";
import { CompanyBrandLogo } from "@/components/CompanyBrandLogo";
import { resolveCompanyContactDetails } from "@/services/customerService";
import { formatDate, formatMoney } from "@/lib/format";
import { Printer, ArrowLeft, User, Phone, MapPin, ShieldCheck } from "lucide-react";

export default function HrEmployeeProfilePrint() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { organisation, user, profile } = useAuth();
  const orgId = organisation?.id || profile?.organisation_id || "";
  const sheetRef = useRef<HTMLDivElement>(null);
  const [, setSyncTick] = useState(0);
  const [driverFallback, setDriverFallback] = useState<HrEmployee | undefined>(undefined);

  useEffect(() => {
    if (!orgId) return;
    let cancelled = false;
    void syncHrDataFromCloud(orgId).then(() => {
      if (!cancelled) setSyncTick((t) => t + 1);
    });
    if (id && id.startsWith("drv-")) {
      const driverUuid = id.slice(4);
      supabase
        .from("drivers")
        .select("id, full_name, phone, email, status, notes, created_at")
        .eq("id", driverUuid)
        .maybeSingle()
        .then(({ data: raw }: any) => {
          if (cancelled || !raw) return;
          let meta: Record<string, any> = {};
          if (raw.notes && typeof raw.notes === "string" && raw.notes.trim().startsWith("{")) {
            try {
              meta = JSON.parse(raw.notes);
            } catch {
              // ignore non-JSON notes
            }
          }
          setDriverFallback({
            id: `drv-${raw.id}`,
            organisation_id: orgId,
            employee_id: String(meta.driver_code || `DRV-${String(raw.id).slice(0, 4).toUpperCase()}`),
            full_name: String(raw.full_name || "Driver").trim(),
            department: "Fleet Operations",
            designation: meta.assigned_vehicle ? `Heavy Commercial Driver (${meta.assigned_vehicle})` : "Heavy Commercial Driver",
            employment_type: "permanent",
            location: "Dar-es-salaam",
            phone: String(raw.phone || "—"),
            email: raw.email || undefined,
            nida_number: meta.nida_number || undefined,
            residential_address: String(meta.residential_address || "Registered in Fleet Driver KYC"),
            date_of_joining: String(raw.created_at || new Date().toISOString()).slice(0, 10),
            base_salary_tzs: 0,
            payment_method: "bank",
            status: raw.status === "active" ? "active" : "suspended",
            next_of_kin_1: {
              name: String(meta.next_of_kin_name || ""),
              relation: String(meta.next_of_kin_relation || "Next of Kin"),
              phone: String(meta.next_of_kin_phone || ""),
              address: String(meta.next_of_kin_address || ""),
              nida: meta.next_of_kin_nida || undefined,
              photo_url: meta.next_of_kin_photo_url || undefined,
            },
            is_driver: true,
            driver_id: raw.id,
            created_at: raw.created_at || new Date().toISOString(),
          });
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [orgId, id]);

  const employees = getHrEmployees(orgId);
  const emp: HrEmployee | undefined =
    employees.find(
      (e) =>
        e?.id === id ||
        e?.employee_id === id ||
        (e?.employee_id && id && String(e.employee_id).toLowerCase() === String(id).toLowerCase()),
    ) || driverFallback;

  const leaveBalance = emp
    ? getLeaveBalances(orgId).find(
        (b) =>
          b?.employee_id === emp.employee_id ||
          String(b?.employee_name || "").toLowerCase() === String(emp.full_name || "").toLowerCase(),
      )
    : undefined;

  const activeLoans = emp
    ? getStaffLoans(orgId).filter(
        (l) =>
          (l?.employee_id === emp.employee_id ||
            String(l?.employee_name || "").toLowerCase() === String(emp.full_name || "").toLowerCase()) &&
          l?.status === "approved_active",
      )
    : [];

  const companyName =
    organisation?.name && organisation.name !== "MachineCare" && organisation.name !== "My Company"
      ? organisation.name
      : user?.user_metadata?.company_name ||
        user?.user_metadata?.organisation_name ||
        "LOGISTIXWARE LOGISTICS & HAULAGE LTD";

  if (!emp) {
    return (
      <div className="min-h-screen bg-slate-100 p-8 text-center text-slate-600 space-y-4">
        <p className="text-base font-semibold">Employee profile record not found.</p>
        <Button variant="outline" size="sm" onClick={() => navigate("/hr?tab=employees")} className="gap-2">
          <ArrowLeft className="h-4 w-4" /> Back to HR Hub
        </Button>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-100 p-4 md:p-8 print:p-0 print:bg-white text-slate-900">
      {/* Control Toolbar - Hidden during print */}
      <div className="max-w-3xl mx-auto mb-6 flex items-center justify-between print:hidden">
        <Button variant="outline" size="sm" onClick={() => navigate(-1)} className="gap-2 bg-white">
          <ArrowLeft className="h-4 w-4" /> Back to HR Hub
        </Button>
        <Button size="sm" onClick={() => window.print()} className="gap-2 bg-primary text-primary-foreground">
          <Printer className="h-4 w-4" /> Print Employee Dossier
        </Button>
      </div>

      {/* Printable A4 Sheet */}
      <div
        ref={sheetRef}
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
                  Human Resources &amp; Personnel Department
                </p>
                <p className="text-[10px] text-slate-500 mt-0.5">
                  {resolveCompanyContactDetails(organisation).address}
                </p>
                <p className="text-[10px] text-slate-500">
                  Tel: {resolveCompanyContactDetails(organisation).phone} · Email: {resolveCompanyContactDetails(organisation).email}
                </p>
              </div>
            </div>
            <div className="text-right space-y-1">
              <span className="inline-block text-xs font-mono font-bold bg-slate-100 px-2.5 py-1 rounded border border-slate-300">
                ID: {emp.employee_id}
              </span>
              <div className="text-[11px] uppercase font-bold text-emerald-700">
                Status: {String(emp?.status || "active").replace(/_/g, " ")}
              </div>
              <div className="text-[10px] text-slate-500">
                Printed: {formatDate(new Date())}
              </div>
            </div>
          </div>
          <div className="text-center mt-5">
            <h2 className="text-base font-bold uppercase tracking-wider text-slate-900 border-y border-slate-300 py-1.5 bg-slate-50">
              Official Employee Profile &amp; Emergency KYC Dossier
            </h2>
          </div>
        </div>

        {/* Section 1: Identity & Employment Details */}
        <div className="mb-5 space-y-2">
          <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide border-b border-slate-300 pb-1">
            Section 1: Personal &amp; Employment Particulars
          </h3>
          <div className="grid grid-cols-2 gap-x-6 gap-y-2.5 pt-1 text-xs">
            <div className="flex items-baseline">
              <span className="w-32 font-semibold text-slate-600 shrink-0">Full Name:</span>
              <span className="flex-1 border-b border-slate-300 font-bold text-slate-900 pb-0.5">
                {emp.full_name}
              </span>
            </div>
            <div className="flex items-baseline">
              <span className="w-32 font-semibold text-slate-600 shrink-0">Employee ID:</span>
              <span className="flex-1 border-b border-slate-300 font-mono font-bold text-slate-900 pb-0.5">
                {emp.employee_id}
              </span>
            </div>
            <div className="flex items-baseline">
              <span className="w-32 font-semibold text-slate-600 shrink-0">Department:</span>
              <span className="flex-1 border-b border-slate-300 font-medium text-slate-900 pb-0.5">
                {emp.department}
              </span>
            </div>
            <div className="flex items-baseline">
              <span className="w-32 font-semibold text-slate-600 shrink-0">Designation:</span>
              <span className="flex-1 border-b border-slate-300 font-medium text-slate-900 pb-0.5">
                {emp.designation}
              </span>
            </div>
            <div className="flex items-baseline">
              <span className="w-32 font-semibold text-slate-600 shrink-0">Contract Type:</span>
              <span className="flex-1 border-b border-slate-300 font-medium text-slate-900 pb-0.5">
                {formatEmploymentType(emp.employment_type)}
              </span>
            </div>
            <div className="flex items-baseline">
              <span className="w-32 font-semibold text-slate-600 shrink-0">Duty Station:</span>
              <span className="flex-1 border-b border-slate-300 font-medium text-slate-900 pb-0.5">
                {emp.location || "Dar-es-salaam"}
              </span>
            </div>
            <div className="flex items-baseline">
              <span className="w-32 font-semibold text-slate-600 shrink-0">Date of Joining:</span>
              <span className="flex-1 border-b border-slate-300 font-medium text-slate-900 pb-0.5">
                {formatDate(emp.date_of_joining)}
              </span>
            </div>
            <div className="flex items-baseline">
              <span className="w-32 font-semibold text-slate-600 shrink-0">NIDA Number:</span>
              <span className="flex-1 border-b border-slate-300 font-mono font-medium text-slate-900 pb-0.5">
                {emp.nida_number || "Not recorded"}
              </span>
            </div>
            <div className="flex items-baseline">
              <span className="w-32 font-semibold text-slate-600 shrink-0">Phone Number:</span>
              <span className="flex-1 border-b border-slate-300 font-semibold text-slate-900 pb-0.5">
                {emp.phone}
              </span>
            </div>
            <div className="flex items-baseline">
              <span className="w-32 font-semibold text-slate-600 shrink-0">Email Address:</span>
              <span className="flex-1 border-b border-slate-300 font-medium text-slate-900 pb-0.5 truncate">
                {emp.email || "—"}
              </span>
            </div>
            <div className="col-span-2 flex items-baseline">
              <span className="w-32 font-semibold text-slate-600 shrink-0">Residence Address:</span>
              <span className="flex-1 border-b border-slate-300 font-medium text-slate-900 pb-0.5">
                {emp.residential_address || emp.location || "Not specified"}
              </span>
            </div>
          </div>
        </div>

        {/* Section 2: Compensation & Payroll Account */}
        <div className="mb-5 space-y-2">
          <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide border-b border-slate-300 pb-1">
            Section 2: Compensation &amp; Payroll Disbursement
          </h3>
          <div className="grid grid-cols-3 gap-4 pt-1 text-xs">
            <div className="p-2.5 rounded border border-slate-300 bg-slate-50">
              <span className="text-[10px] uppercase text-slate-500 block">Basic Monthly Salary</span>
              <strong className="text-sm font-mono text-slate-900">{formatMoney(emp.base_salary_tzs)}</strong>
            </div>
            <div className="p-2.5 rounded border border-slate-300 bg-slate-50">
              <span className="text-[10px] uppercase text-slate-500 block">Payment Method</span>
              <strong className="text-sm capitalize text-slate-900">{String(emp?.payment_method || "bank").replace(/_/g, " ")}</strong>
            </div>
            <div className="p-2.5 rounded border border-slate-300 bg-slate-50">
              <span className="text-[10px] uppercase text-slate-500 block">Account / Mobile No.</span>
              <strong className="text-xs font-mono text-slate-900">
                {emp.bank_account_no || emp.mobile_money_no || "—"}
                {emp.payment_method === "bank" && emp.bank_name ? ` (${emp.bank_name})` : ""}
              </strong>
            </div>
          </div>
        </div>

        {/* Section 3: Statutory Leave & Active Loans Snapshot */}
        {leaveBalance && (
          <div className="mb-5 space-y-2">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide border-b border-slate-300 pb-1">
              Section 3: Statutory Leave Entitlement &amp; Balances (ELRA)
            </h3>
            <table className="w-full border-collapse border border-slate-300 text-xs">
              <thead>
                <tr className="bg-slate-100 text-slate-800">
                  <th className="border border-slate-300 p-1.5 text-left">Leave Category</th>
                  <th className="border border-slate-300 p-1.5 text-center">Annual Due</th>
                  <th className="border border-slate-300 p-1.5 text-center">Taken</th>
                  <th className="border border-slate-300 p-1.5 text-center">Remaining Balance</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="border border-slate-300 p-1.5 font-medium">Annual Leave</td>
                  <td className="border border-slate-300 p-1.5 text-center font-mono">{leaveBalance.annual_due}</td>
                  <td className="border border-slate-300 p-1.5 text-center font-mono">{leaveBalance.annual_taken}</td>
                  <td className="border border-slate-300 p-1.5 text-center font-mono font-bold">{leaveBalance.annual_balance}</td>
                </tr>
                <tr>
                  <td className="border border-slate-300 p-1.5 font-medium">Compassionate Leave</td>
                  <td className="border border-slate-300 p-1.5 text-center font-mono">{leaveBalance.compassionate_due}</td>
                  <td className="border border-slate-300 p-1.5 text-center font-mono">{leaveBalance.compassionate_taken}</td>
                  <td className="border border-slate-300 p-1.5 text-center font-mono font-bold">{leaveBalance.compassionate_balance}</td>
                </tr>
                <tr>
                  <td className="border border-slate-300 p-1.5 font-medium">Sick Leave</td>
                  <td className="border border-slate-300 p-1.5 text-center font-mono">{leaveBalance.sick_due}</td>
                  <td className="border border-slate-300 p-1.5 text-center font-mono">{leaveBalance.sick_taken}</td>
                  <td className="border border-slate-300 p-1.5 text-center font-mono font-bold">{leaveBalance.sick_balance}</td>
                </tr>
                <tr>
                  <td className="border border-slate-300 p-1.5 font-medium">Paternity / Maternity</td>
                  <td className="border border-slate-300 p-1.5 text-center font-mono">{leaveBalance.paternity_due} / {leaveBalance.maternity_due}</td>
                  <td className="border border-slate-300 p-1.5 text-center font-mono">{leaveBalance.paternity_taken} / {leaveBalance.maternity_taken}</td>
                  <td className="border border-slate-300 p-1.5 text-center font-mono font-bold">{leaveBalance.paternity_balance} / {leaveBalance.maternity_balance}</td>
                </tr>
              </tbody>
            </table>
            {activeLoans.length > 0 && (
              <div className="p-2 rounded border border-slate-300 bg-slate-50 text-[11px]">
                <strong>Active Staff Loans:</strong>{" "}
                {activeLoans
                  .map((l) => `${l.loan_reference} (${formatMoney(l.remaining_balance_tzs)} remaining @ ${formatMoney(l.monthly_deduction_tzs)}/mo)`)
                  .join(" • ")}
              </div>
            )}
          </div>
        )}

        {/* Section 4: Dual Next of Kin Emergency Contacts */}
        <div className="mb-6 space-y-2">
          <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide border-b border-slate-300 pb-1">
            Section 4: Emergency Next of Kin Contacts (Dual KYC)
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            {/* NOK 1 */}
            <div className="p-3 rounded border border-slate-300 bg-slate-50/70 flex items-start gap-3">
              <div className="h-14 w-14 rounded border border-slate-300 bg-white overflow-hidden shrink-0 flex items-center justify-center">
                {emp.next_of_kin_1?.photo_url ? (
                  <CoverImage
                    value={emp.next_of_kin_1.photo_url}
                    alt={emp.next_of_kin_1.name}
                    className="h-full w-full object-cover"
                    fallback={<User className="h-6 w-6 text-slate-400" />}
                  />
                ) : (
                  <User className="h-6 w-6 text-slate-400" />
                )}
              </div>
              <div className="text-xs space-y-0.5 min-w-0">
                <span className="text-[10px] font-bold uppercase text-slate-500 block">Primary (NOK 1)</span>
                <div className="font-bold text-slate-900">{emp.next_of_kin_1?.name || "—"}</div>
                <div className="text-slate-600">Relation: {emp.next_of_kin_1?.relation || "—"}</div>
                <div className="text-slate-700 flex items-center gap-1">
                  <Phone className="h-3 w-3" /> {emp.next_of_kin_1?.phone || "—"}
                </div>
                <div className="text-slate-600 flex items-start gap-1">
                  <MapPin className="h-3 w-3 shrink-0 mt-0.5" />
                  <span>{emp.next_of_kin_1?.address || "—"}</span>
                </div>
              </div>
            </div>

            {/* NOK 2 */}
            <div className="p-3 rounded border border-slate-300 bg-slate-50/70 flex items-start gap-3">
              <div className="h-14 w-14 rounded border border-slate-300 bg-white overflow-hidden shrink-0 flex items-center justify-center">
                {emp.next_of_kin_2?.photo_url ? (
                  <CoverImage
                    value={emp.next_of_kin_2.photo_url}
                    alt={emp.next_of_kin_2.name}
                    className="h-full w-full object-cover"
                    fallback={<User className="h-6 w-6 text-slate-400" />}
                  />
                ) : (
                  <User className="h-6 w-6 text-slate-400" />
                )}
              </div>
              <div className="text-xs space-y-0.5 min-w-0">
                <span className="text-[10px] font-bold uppercase text-slate-500 block">Secondary (NOK 2)</span>
                <div className="font-bold text-slate-900">{emp.next_of_kin_2?.name || "Not recorded"}</div>
                <div className="text-slate-600">Relation: {emp.next_of_kin_2?.relation || "—"}</div>
                <div className="text-slate-700 flex items-center gap-1">
                  <Phone className="h-3 w-3" /> {emp.next_of_kin_2?.phone || "—"}
                </div>
                <div className="text-slate-600 flex items-start gap-1">
                  <MapPin className="h-3 w-3 shrink-0 mt-0.5" />
                  <span>{emp.next_of_kin_2?.address || "—"}</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Verification Signatures */}
        <div className="border-t border-slate-300 pt-4 grid grid-cols-3 gap-6 text-xs">
          <div>
            <div className="h-8 border-b border-slate-400" />
            <span className="text-[11px] font-semibold text-slate-700 block mt-1">Employee Signature</span>
          </div>
          <div>
            <div className="h-8 border-b border-slate-400" />
            <span className="text-[11px] font-semibold text-slate-700 block mt-1">HR Officer Verification</span>
          </div>
          <div>
            <div className="h-8 border-b border-slate-400" />
            <span className="text-[11px] font-semibold text-slate-700 block mt-1">Date &amp; Official Stamp</span>
          </div>
        </div>

        {/* Footer */}
        <div className="mt-6 pt-3 border-t-2 border-slate-900 text-center text-[10px] text-slate-500 uppercase tracking-wider flex items-center justify-center gap-1.5">
          <ShieldCheck className="h-3.5 w-3.5" />
          Confidential HR Personnel Dossier • {companyName}
        </div>
      </div>
    </div>
  );
}
