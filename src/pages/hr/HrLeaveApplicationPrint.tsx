import React, { useEffect, useRef, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { resolveCompanyContactDetails } from "@/services/customerService";
import { useUserRole } from "@/hooks/useUserRole";
import { isRouteAllowedForScope } from "@/core/permissions/usePermissions";
import { syncHrDataFromCloud, getLeaveApplications, type LeaveApplication } from "@/services/hrService";
import { Button } from "@/components/ui/button";
import { Printer, ArrowLeft, Download, Building2, CheckCircle2 } from "lucide-react";

export default function HrLeaveApplicationPrint() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { organisation, user, profile } = useAuth();
  const { departmentScope } = useUserRole();
  const orgId = organisation?.id || profile?.organisation_id || "";
  const sheetRef = useRef<HTMLDivElement>(null);
  const [, setSyncTick] = useState(0);

  useEffect(() => {
    if (!orgId) return;
    let cancelled = false;
    void syncHrDataFromCloud(orgId).then(() => {
      if (!cancelled) setSyncTick((t) => t + 1);
    });
    return () => {
      cancelled = true;
    };
  }, [orgId]);

  if (!isRouteAllowedForScope("/hr", departmentScope)) {
    return (
      <div className="p-8 text-center text-muted-foreground">
        Access denied: you do not have permission to view confidential HR documents.
      </div>
    );
  }

  const applications = getLeaveApplications(orgId);
  const app: LeaveApplication | undefined = id
    ? applications.find((a) => a.id === id || a.application_number === id)
    : undefined;

  const companyName =
    organisation?.name && organisation.name !== "MachineCare" && organisation.name !== "My Company"
      ? organisation.name
      : user?.user_metadata?.company_name ||
        user?.user_metadata?.organisation_name ||
        "LOGISTIXWARE LOGISTICS & HAULAGE LTD";

  const handlePrint = () => {
    window.print();
  };

  if (!app) {
    return (
      <div className="p-8 text-center text-muted-foreground">
        Leave application record not found.
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-100 p-4 md:p-8 print:p-0 print:bg-white text-slate-900">
      {/* Control Toolbar - Hidden during print */}
      <div className="max-w-3xl mx-auto mb-6 flex items-center justify-between print:hidden">
        <Button variant="outline" size="sm" onClick={() => navigate(-1)} className="gap-2">
          <ArrowLeft className="h-4 w-4" /> Back to HR Hub
        </Button>
        <div className="flex items-center gap-2">
          <Button size="sm" onClick={handlePrint} className="gap-2 bg-primary text-primary-foreground">
            <Printer className="h-4 w-4" /> Print Official Form
          </Button>
        </div>
      </div>

      {/* Printable Sheet */}
      <div
        ref={sheetRef}
        className="max-w-3xl mx-auto bg-white p-8 md:p-12 rounded-lg shadow-sm print:shadow-none print:border-none border border-slate-200"
        style={{ minHeight: "1050px", fontFamily: "Calibri, Arial, sans-serif" }}
      >
        {/* Header */}
        <div className="border-b-2 border-slate-900 pb-4 mb-6">
          <div className="flex justify-between items-start">
            <div>
              <h1 className="text-xl font-bold tracking-tight text-slate-900 uppercase">
                {companyName}
              </h1>
              <p className="text-xs text-slate-600 uppercase tracking-widest mt-0.5">
                Human Resources & Personnel Department
              </p>
              <p className="text-[10px] text-slate-500 mt-0.5">
                {resolveCompanyContactDetails(organisation).address}
              </p>
              <p className="text-[10px] text-slate-500">
                Tel: {resolveCompanyContactDetails(organisation).phone} · Email: {resolveCompanyContactDetails(organisation).email}
              </p>
            </div>
            <div className="text-right">
              <span className="text-xs font-mono font-bold bg-slate-100 px-2.5 py-1 rounded border border-slate-300">
                Ref: {app.application_number}
              </span>
              <div className="text-[11px] text-slate-500 mt-1">
                Date: {new Date(app.created_at).toLocaleDateString("en-GB")}
              </div>
            </div>
          </div>
          <div className="text-center mt-6">
            <h2 className="text-lg font-bold uppercase tracking-wider text-slate-900 border-y border-slate-300 py-1.5 bg-slate-50">
              Staff Leave Application Form
            </h2>
          </div>
        </div>

        {/* Section 1: Employee Information */}
        <div className="mb-6 space-y-2">
          <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wide border-b border-slate-200 pb-1">
            Employee Information:
          </h3>
          <div className="space-y-3 pt-2 text-sm">
            <div className="flex items-baseline">
              <span className="w-48 font-semibold text-slate-700">• Employee Name:</span>
              <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 text-slate-900">
                {app.employee_name} ({app.employee_id})
              </span>
            </div>
            <div className="flex items-baseline">
              <span className="w-48 font-semibold text-slate-700">• Department:</span>
              <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 text-slate-900">
                {app.department}
              </span>
            </div>
            <div className="flex items-baseline">
              <span className="w-48 font-semibold text-slate-700">• Designation:</span>
              <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 text-slate-900">
                {app.designation}
              </span>
            </div>
          </div>
        </div>

        {/* Section 2: Leave Details */}
        <div className="mb-6 space-y-2">
          <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wide border-b border-slate-200 pb-1">
            Leave Details:
          </h3>
          <div className="space-y-3 pt-2 text-sm">
            <div className="flex items-baseline">
              <span className="w-48 font-semibold text-slate-700">
                • Leave Type:
              </span>
              <span className="flex-1 border-b border-slate-400 font-bold px-2 py-0.5 text-slate-900">
                {app.leave_type}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="flex items-baseline">
                <span className="w-28 font-semibold text-slate-700">• Start Date:</span>
                <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 text-slate-900">
                  {new Date(app.start_date).toLocaleDateString("en-GB")}
                </span>
              </div>
              <div className="flex items-baseline">
                <span className="w-28 font-semibold text-slate-700">• End Date:</span>
                <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 text-slate-900">
                  {new Date(app.end_date).toLocaleDateString("en-GB")}
                </span>
              </div>
            </div>
            <div className="flex items-baseline">
              <span className="w-48 font-semibold text-slate-700">• Number of Days:</span>
              <span className="flex-1 border-b border-slate-400 font-bold px-2 py-0.5 text-slate-900">
                {app.number_of_days} Day(s)
              </span>
            </div>
            <div className="flex items-baseline">
              <span className="w-48 font-semibold text-slate-700">• Reason for Leave:</span>
              <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 text-slate-900">
                {app.reason_for_leave}
              </span>
            </div>
          </div>
        </div>

        {/* Section 3: Contact Information */}
        <div className="mb-6 space-y-2">
          <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wide border-b border-slate-200 pb-1">
            Contact Information (While on Leave):
          </h3>
          <div className="space-y-3 pt-2 text-sm">
            <div className="flex items-baseline">
              <span className="w-48 font-semibold text-slate-700">• Phone Number:</span>
              <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 text-slate-900">
                {app.phone_number}
              </span>
            </div>
            <div className="flex items-baseline">
              <span className="w-48 font-semibold text-slate-700">• Email Address:</span>
              <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 text-slate-900">
                {app.email_address || "—"}
              </span>
            </div>
          </div>
        </div>

        {/* Section 4: Emergency Contact Information */}
        <div className="mb-6 space-y-2">
          <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wide border-b border-slate-200 pb-1">
            Emergency Contact Information:
          </h3>
          <div className="space-y-3 pt-2 text-sm">
            <div className="flex items-baseline">
              <span className="w-48 font-semibold text-slate-700">• Name:</span>
              <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 text-slate-900">
                {app.emergency_contact_name}
              </span>
            </div>
            <div className="flex items-baseline">
              <span className="w-48 font-semibold text-slate-700">• Phone Number:</span>
              <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 text-slate-900">
                {app.emergency_contact_phone}
              </span>
            </div>
          </div>
        </div>

        {/* Section 5: Supervisor Approval */}
        <div className="mb-6 space-y-2 pt-2 border-t border-slate-200">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wide">
              Supervisor Approval:
            </h3>
            {app.supervisor_approval.status === "approved" && (
              <span className="text-xs font-bold text-emerald-700 uppercase flex items-center gap-1 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-300">
                <CheckCircle2 className="h-3 w-3" /> Approved by Supervisor
              </span>
            )}
          </div>
          <div className="space-y-3 pt-2 text-sm">
            <div className="flex items-baseline">
              <span className="w-48 font-semibold text-slate-700">• Supervisor Name:</span>
              <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 text-slate-900">
                {app.supervisor_approval.supervisor_name || "________________________"}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="flex items-baseline">
                <span className="w-28 font-semibold text-slate-700">• Signature:</span>
                <span className="flex-1 border-b border-slate-400 font-serif italic px-2 py-0.5 text-slate-900">
                  {app.supervisor_approval.signature || "________________________"}
                </span>
              </div>
              <div className="flex items-baseline">
                <span className="w-28 font-semibold text-slate-700">• Date:</span>
                <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 text-slate-900">
                  {app.supervisor_approval.date ? new Date(app.supervisor_approval.date).toLocaleDateString("en-GB") : "____/____/2026"}
                </span>
              </div>
            </div>
            {app.supervisor_approval.comments && (
              <div className="text-xs text-slate-600 bg-slate-50 p-2 rounded border border-slate-200">
                <strong>Comments:</strong> {app.supervisor_approval.comments}
              </div>
            )}
          </div>
        </div>

        {/* Section 6: HR Approval */}
        <div className="space-y-2 pt-2 border-t border-slate-200">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wide">
              HR Approval:
            </h3>
            {app.hr_approval.status === "approved" && (
              <span className="text-xs font-bold text-emerald-700 uppercase flex items-center gap-1 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-300">
                <CheckCircle2 className="h-3 w-3" /> Approved by HR Department
              </span>
            )}
          </div>
          <div className="space-y-3 pt-2 text-sm">
            <div className="flex items-baseline">
              <span className="w-48 font-semibold text-slate-700">• HR Representative Name:</span>
              <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 text-slate-900">
                {app.hr_approval.hr_name || "________________________"}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="flex items-baseline">
                <span className="w-28 font-semibold text-slate-700">• Signature:</span>
                <span className="flex-1 border-b border-slate-400 font-serif italic px-2 py-0.5 text-slate-900">
                  {app.hr_approval.signature || "________________________"}
                </span>
              </div>
              <div className="flex items-baseline">
                <span className="w-28 font-semibold text-slate-700">• Date:</span>
                <span className="flex-1 border-b border-slate-400 font-medium px-2 py-0.5 text-slate-900">
                  {app.hr_approval.date ? new Date(app.hr_approval.date).toLocaleDateString("en-GB") : "____/____/2026"}
                </span>
              </div>
            </div>
            {app.hr_approval.comments && (
              <div className="text-xs text-slate-600 bg-slate-50 p-2 rounded border border-slate-200">
                <strong>Comments:</strong> {app.hr_approval.comments}
              </div>
            )}
          </div>
        </div>

        {/* Official Footer */}
        <div className="mt-12 pt-4 border-t-2 border-slate-900 text-center text-[10px] text-slate-500 uppercase tracking-wider">
          Tanzania Employment and Labour Relations Act (ELRA) No. 6 of 2004 Compliance • Confidential Staff Document
        </div>
      </div>
    </div>
  );
}
