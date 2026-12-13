import React, { useState, useEffect, useMemo } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { useUserRole } from "@/hooks/useUserRole";
import { isLogistixwareAccount, purgeLogistixwareMockData } from "@/services/customerService";
import {
  syncHrDataFromCloud,
  getHrEmployees,
  saveHrEmployee,
  deleteHrEmployee,
  getLeaveBalances,
  saveLeaveBalance,
  getLeaveApplications,
  saveLeaveApplication,
  getProbationEvaluations,
  saveProbationEvaluation,
  getStaffLoans,
  saveStaffLoan,
  formatEmploymentType,
  normalizeEmploymentType,
  type EmploymentType,
  type HrEmployee,
  type LeaveBalanceRecord,
  type LeaveApplication,
  type ProbationEvaluation,
  type StaffLoanRecord,
} from "@/services/hrService";
import {
  SAFE_DRIVER_COLUMNS,
  parseDriver,
  normalizeTrakzeeDriverKey,
  generateStaffNumber,
  updateStaffNumberYear,
} from "@/lib/fleet-metadata";
import {
  getExcludedTrakzeeDrivers,
  isDeletedDriverRecord,
} from "@/services/trakzeeService";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";
import { formatMoney, formatDate, initials } from "@/lib/format";
import { supabase } from "@/integrations/supabase/client";
import { CoverImage } from "@/components/CoverImage";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import {
  Users,
  UserPlus,
  Calendar,
  FileText,
  Clock,
  DollarSign,
  HeartHandshake,
  CheckCircle2,
  Printer,
  Download,
  Search,
  Filter,
  Shield,
  Phone,
  Mail,
  MapPin,
  Building2,
  Trash2,
  Pencil,
  Eye,
  Check,
  X,
  Plus,
  Truck,
  AlertCircle,
  FileSpreadsheet,
  ArrowRight,
  UserCheck,
  Upload,
  User,
  Banknote,
  CreditCard,
  LayoutDashboard,
  ShieldCheck,
  ArrowUpRight,
  BarChart3,
} from "lucide-react";

function getNextSequenceCode(prefix: string, existingCodes: string[], pad = 3): string {
  let maxNum = 0;
  for (const code of existingCodes) {
    if (!code || typeof code !== "string" || !code.startsWith(prefix)) continue;
    const num = Number(code.slice(prefix.length));
    if (!Number.isNaN(num) && num > maxNum) maxNum = num;
  }
  return `${prefix}${String(maxNum + 1).padStart(pad, "0")}`;
}

function calcInclusiveDays(start: string, end: string): number {
  if (!start || !end) return 1;
  const s = new Date(`${start}T00:00:00`);
  const e = new Date(`${end}T00:00:00`);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return 1;
  const diff = Math.round((e.getTime() - s.getTime()) / 86400000) + 1;
  return Math.max(1, diff);
}

const DEPARTMENTS = [
  "Fleet Operations",
  "Workshop & Engineering",
  "Finance & Accounts",
  "Administration & HR",
  "Procurement & Stores",
  "Depot & Security",
  "Executive Management",
];

const NOK_RELATIONS = [
  "Spouse",
  "Parent",
  "Sibling",
  "Child",
  "Relative",
  "Next of Kin",
  "Other",
];

export default function HrDashboard() {
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get("tab") || "overview";
  const currentTab = rawTab === "leave-matrix" ? "leave" : rawTab;

  const { organisation, profile, user } = useAuth();
  const { isManager } = useUserRole();
  const orgId = organisation?.id || profile?.organisation_id || "";

  // Data states (HR Staff register + Live Fleet Drivers merged for HR Metrics, Leave Matrix & Probation)
  const [employees, setEmployees] = useState<HrEmployee[]>([]);
  const [driverPersonnel, setDriverPersonnel] = useState<HrEmployee[]>([]);
  const [driverCount, setDriverCount] = useState<number>(0);
  const [leaveBalances, setLeaveBalances] = useState<LeaveBalanceRecord[]>([]);
  const [leaveApplications, setLeaveApplications] = useState<LeaveApplication[]>([]);
  const [probations, setProbations] = useState<ProbationEvaluation[]>([]);
  const [loans, setLoans] = useState<StaffLoanRecord[]>([]);

  // Search and filter states
  const [search, setSearch] = useState("");
  const [deptFilter, setDeptFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [employmentTypeFilter, setEmploymentTypeFilter] = useState("all");
  const [leaveSearch, setLeaveSearch] = useState("");
  const [leaveRoleFilter, setLeaveRoleFilter] = useState<"all" | "staff" | "drivers">("all");
  const [probationSearch, setProbationSearch] = useState("");

  // Modals
  const [employeeModalOpen, setEmployeeModalOpen] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState<HrEmployee | null>(null);
  const [viewEmployee, setViewEmployee] = useState<HrEmployee | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<HrEmployee | null>(null);

  const [leaveAppModalOpen, setLeaveAppModalOpen] = useState(false);
  const [leaveLogModalOpen, setLeaveLogModalOpen] = useState(false);
  const [selectedBalanceForLog, setSelectedBalanceForLog] = useState<LeaveBalanceRecord | null>(null);

  const [probationModalOpen, setProbationModalOpen] = useState(false);
  const [loanModalOpen, setLoanModalOpen] = useState(false);
  const [repayLoanTarget, setRepayLoanTarget] = useState<StaffLoanRecord | null>(null);
  const [repayAmount, setRepayAmount] = useState<number>(0);

  // Next of Kin Photo states
  const [nok1PhotoFile, setNok1PhotoFile] = useState<File | null>(null);
  const [nok1PhotoPreview, setNok1PhotoPreview] = useState<string | null>(null);
  const [nok2PhotoFile, setNok2PhotoFile] = useState<File | null>(null);
  const [nok2PhotoPreview, setNok2PhotoPreview] = useState<string | null>(null);

  const onNok1PhotoSelected = (file: File | null) => {
    if (!file) {
      setNok1PhotoFile(null);
      setNok1PhotoPreview(null);
      return;
    }
    setNok1PhotoFile(file);
    setNok1PhotoPreview(URL.createObjectURL(file));
  };

  const onNok2PhotoSelected = (file: File | null) => {
    if (!file) {
      setNok2PhotoFile(null);
      setNok2PhotoPreview(null);
      return;
    }
    setNok2PhotoFile(file);
    setNok2PhotoPreview(URL.createObjectURL(file));
  };

  // Form states
  const [employeeForm, setEmployeeForm] = useState({
    employee_id: "",
    full_name: "",
    department: "Administration & HR",
    designation: "",
    employment_type: "permanent" as EmploymentType,
    location: "Dar-es-salaam",
    phone: "",
    email: "",
    nida_number: "",
    residential_address: "",
    date_of_joining: new Date().toISOString().slice(0, 10),
    probation_end_date: "",
    base_salary_tzs: 850000,
    payment_method: "bank" as "bank" | "mpesa" | "airtel_money" | "cash",
    bank_name: "CRDB Bank",
    bank_account_no: "",
    mobile_money_no: "",
    status: "active" as "active" | "on_leave" | "probation" | "suspended" | "terminated",
    next_of_kin_1_name: "",
    next_of_kin_1_relation: "Spouse",
    next_of_kin_1_phone: "",
    next_of_kin_1_address: "",
    next_of_kin_1_nida: "",
    next_of_kin_2_name: "",
    next_of_kin_2_relation: "Sibling",
    next_of_kin_2_phone: "",
    next_of_kin_2_address: "",
    next_of_kin_2_nida: "",
  });

  const [leaveAppForm, setLeaveAppForm] = useState({
    employee_id: "",
    employee_name: "",
    department: "Fleet Operations",
    designation: "Driver",
    leave_type: "Annual leave" as "Annual leave" | "Sick leave" | "Maternity leave" | "Paternity leave" | "Compassionate leave",
    start_date: new Date().toISOString().slice(0, 10),
    end_date: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
    number_of_days: 14,
    reason_for_leave: "",
    phone_number: "",
    email_address: "",
    emergency_contact_name: "",
    emergency_contact_phone: "",
  });

  const [leaveLogForm, setLeaveLogForm] = useState({
    leave_type: "annual" as "annual" | "compassionate" | "sick" | "paternity" | "maternity",
    days: 1,
  });

  const [probationForm, setProbationForm] = useState({
    employee_id: "",
    employee_name: "",
    job_title: "",
    department: "Workshop & Engineering",
    probation_start_date: new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10),
    probation_end_date: new Date().toISOString().slice(0, 10),
    key_achievements: "",
    challenges_encountered: "",
    job_knowledge_rating: "Satisfactory" as "Excellent" | "Satisfactory" | "Needs Improvement",
    quality_of_work_rating: "Satisfactory" as "Excellent" | "Satisfactory" | "Needs Improvement",
    attendance_rating: "Excellent" as "Excellent" | "Satisfactory" | "Needs Improvement",
    teamwork_rating: "Excellent" as "Excellent" | "Satisfactory" | "Needs Improvement",
    recommendation: "Confirm Appointment (Permanent)" as "Confirm Appointment (Permanent)" | "Extend Probation Period" | "Terminate Contract",
    extension_duration_months: 3,
    supervisor_comments: "",
    supervisor_name: profile?.full_name || "Department Head",
    operations_manager_name: "Operations Manager",
    operations_manager_comments: "",
    hr_compliance_comments: "Evaluated in accordance with Tanzania Employment and Labour Relations Act (ELRA) 2004.",
    hr_officer_name: profile?.full_name || "HR Officer",
    ceo_decision: "Pending" as "Pending" | "Approved" | "Disapproved",
    ceo_comments: "",
    ceo_name: "Managing Director",
  });

  const [loanForm, setLoanForm] = useState({
    employee_id: "",
    employee_name: "",
    department: "Fleet Operations",
    designation: "Heavy Commercial Driver",
    basic_salary_tzs: 850000,
    loan_amount_tzs: 500000,
    purpose_of_loan: "",
    repayment_period_months: 3,
    monthly_deduction_tzs: 166667,
    payment_disbursement_channel: "mpesa" as "bank" | "mpesa" | "airtel_money" | "cash",
    bank_or_mobile_account: "",
  });

  // Load HR Staff & Employee Register (excludes commercial fleet drivers — managed separately in Driver Management)
  const loadData = () => {
    const hrEmps = getHrEmployees(orgId).filter(
      (e) =>
        Boolean(e) &&
        !e.is_driver &&
        !e.driver_id &&
        !String(e.id || "").startsWith("drv-"),
    );
    setEmployees(hrEmps);
    setLeaveBalances(getLeaveBalances(orgId));
    setLeaveApplications(getLeaveApplications(orgId));
    setProbations(getProbationEvaluations(orgId));
    setLoans(getStaffLoans(orgId));
  };

  const loadDriverCount = async (targetOrgId: string) => {
    if (!targetOrgId) {
      setDriverCount(0);
      setDriverPersonnel([]);
      return;
    }
    try {
      const [excludedSet, { data: driverRows }] = await Promise.all([
        getExcludedTrakzeeDrivers(targetOrgId),
        supabase
          .from("drivers")
          .select(SAFE_DRIVER_COLUMNS)
          .eq("organisation_id", targetOrgId),
      ]);
      const visibleRows = (driverRows ?? []).filter((raw) => {
        if (isDeletedDriverRecord(raw)) {
          const nk = normalizeTrakzeeDriverKey(raw.full_name);
          if (nk) excludedSet.add(nk);
          return false;
        }
        return true;
      });
      const parsed = visibleRows.map((raw, idx) => parseDriver(raw, idx));
      const seenKeys = new Set<string>();
      const mappedDrivers: HrEmployee[] = [];
      for (const d of parsed) {
        const normKey = normalizeTrakzeeDriverKey(d.full_name);
        const trakzeeKey = normalizeTrakzeeDriverKey(d.trakzee_driver_key);
        const isAutoTelematics = d.source === "trakzee_telematics" && !d.manually_edited;
        if (isAutoTelematics && (excludedSet.has(normKey) || (trakzeeKey && excludedSet.has(trakzeeKey)))) {
          continue;
        }
        const alreadyTracked =
          (normKey && seenKeys.has(normKey)) || (trakzeeKey && seenKeys.has(trakzeeKey));
        if (!alreadyTracked) {
          if (normKey) seenKeys.add(normKey);
          if (trakzeeKey) seenKeys.add(trakzeeKey);

          const rawStatus = String(d.status || "active").toLowerCase().trim();
          const rawContract = String(d.contract_type || "").toLowerCase().trim();
          const joiningDate = d.date_of_joining || new Date().toISOString().slice(0, 10);
          const daysSinceJoin = d.date_of_joining
            ? Math.floor((Date.now() - new Date(d.date_of_joining).getTime()) / 86400000)
            : 999;
          const isDriverProbation =
            rawStatus === "probation" ||
            rawContract.includes("probation") ||
            (Number.isFinite(daysSinceJoin) && daysSinceJoin >= 0 && daysSinceJoin <= 90);

          const mappedStatus: HrEmployee["status"] =
            rawStatus === "probation" || isDriverProbation
              ? "probation"
              : rawStatus === "on_leave"
              ? "on_leave"
              : rawStatus === "suspended"
              ? "suspended"
              : rawStatus === "inactive" || rawStatus === "terminated"
              ? "terminated"
              : "active";

          const mappedEmpType: EmploymentType = isDriverProbation
            ? "probation"
            : rawContract.includes("3")
            ? "three_year_contract"
            : "permanent";

          const probEnd = d.date_of_joining
            ? new Date(new Date(d.date_of_joining).getTime() + 90 * 86400000).toISOString().slice(0, 10)
            : undefined;

          mappedDrivers.push({
            id: `drv-${d.id}`,
            organisation_id: targetOrgId,
            employee_id: d.driver_code || `DRV-${String(d.id).slice(0, 6).toUpperCase()}`,
            full_name: d.full_name,
            department: "Fleet Operations",
            designation: d.licence_class
              ? `Heavy Commercial Driver (${d.licence_class})`
              : "Commercial Fleet Driver",
            employment_type: mappedEmpType,
            location: "Dar-es-salaam",
            phone: d.phone || "",
            email: d.email || undefined,
            nida_number: d.nida_number || undefined,
            residential_address: d.residential_address || d.address || "",
            date_of_joining: joiningDate,
            probation_end_date: isDriverProbation ? probEnd : undefined,
            base_salary_tzs: Number((d as any).base_salary_tzs || (d as any).monthly_salary_tzs || 0),
            payment_method: "bank",
            status: mappedStatus,
            next_of_kin_1: {
              name: d.next_of_kin_name || "",
              relation: d.next_of_kin_relation || "",
              phone: d.next_of_kin_phone || "",
              address: d.next_of_kin_address || "",
              nida: d.next_of_kin_nida || undefined,
            },
            next_of_kin_2: d.next_of_kin_2_name
              ? {
                  name: d.next_of_kin_2_name,
                  relation: d.next_of_kin_2_relation || "",
                  phone: d.next_of_kin_2_phone || "",
                  address: d.next_of_kin_2_address || "",
                  nida: d.next_of_kin_2_nida || undefined,
                }
              : undefined,
            is_driver: true,
            driver_id: d.id,
            created_at: new Date().toISOString(),
          });
        }
      }
      setDriverPersonnel(mappedDrivers);
      setDriverCount(mappedDrivers.length);
    } catch {
      // Non-fatal if drivers count fails transiently
    }
  };

  useEffect(() => {
    let cancelled = false;
    if (isLogistixwareAccount(organisation) || (orgId && orgId.toLowerCase().includes("logistix"))) {
      purgeLogistixwareMockData(orgId);
    }
    loadData();
    if (orgId) {
      void loadDriverCount(orgId);
    }

    if (orgId) {
      void syncHrDataFromCloud(orgId).then(() => {
        if (!cancelled) loadData();
      });
    }
    const handleHrSync = () => {
      loadData();
      if (orgId) void loadDriverCount(orgId);
    };
    const handleWindowFocus = () => {
      if (orgId) {
        void loadDriverCount(orgId);
        void syncHrDataFromCloud(orgId).then(() => {
          if (!cancelled) loadData();
        });
      }
    };
    window.addEventListener("mc_hr_updated", handleHrSync);
    window.addEventListener("mc_org_data_synced", handleHrSync);
    window.addEventListener("storage", handleHrSync);
    window.addEventListener("focus", handleWindowFocus);

    let channel: any = null;
    if (orgId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orgId)) {
      try {
        channel = supabase
          .channel(`hr-records-${orgId}`)
          .on(
            "postgres_changes",
            {
              event: "*",
              schema: "public",
              table: "hr_records",
              filter: `organisation_id=eq.${orgId}`,
            },
            () => {
              void syncHrDataFromCloud(orgId).then(() => {
                if (!cancelled) loadData();
              });
            },
          )
          .on(
            "postgres_changes",
            {
              event: "*",
              schema: "public",
              table: "drivers",
              filter: `organisation_id=eq.${orgId}`,
            },
            () => {
              if (!cancelled) void loadDriverCount(orgId);
            },
          )
          .subscribe();
      } catch {
        // non-fatal if realtime is unavailable
      }
    }

    return () => {
      cancelled = true;
      window.removeEventListener("mc_hr_updated", handleHrSync);
      window.removeEventListener("mc_org_data_synced", handleHrSync);
      window.removeEventListener("storage", handleHrSync);
      window.removeEventListener("focus", handleWindowFocus);
      if (channel) {
        supabase.removeChannel(channel);
      }
    };
  }, [orgId, organisation]);

  // Tab switch handler
  const handleTabChange = (val: string) => {
    setSearchParams({ tab: val });
  };

  // Open Add Employee Modal
  const openNewEmployee = () => {
    setEditingEmployee(null);
    setNok1PhotoFile(null);
    setNok1PhotoPreview(null);
    setNok2PhotoFile(null);
    setNok2PhotoPreview(null);
    const todayIso = new Date().toISOString().slice(0, 10);
    const nextCode = generateStaffNumber(
      employees.map((e) => e.employee_id),
      todayIso,
      "LW",
    );
    setEmployeeForm({
      employee_id: nextCode,
      full_name: "",
      department: "Administration & HR",
      designation: "",
      employment_type: "permanent",
      location: "Dar-es-salaam",
      phone: "+255 ",
      email: "",
      nida_number: "",
      residential_address: "",
      date_of_joining: todayIso,
      probation_end_date: "",
      base_salary_tzs: 850000,
      payment_method: "bank",
      bank_name: "CRDB Bank",
      bank_account_no: "",
      mobile_money_no: "",
      status: "active",
      next_of_kin_1_name: "",
      next_of_kin_1_relation: "Spouse",
      next_of_kin_1_phone: "+255 ",
      next_of_kin_1_address: "",
      next_of_kin_1_nida: "",
      next_of_kin_2_name: "",
      next_of_kin_2_relation: "Sibling",
      next_of_kin_2_phone: "+255 ",
      next_of_kin_2_address: "",
      next_of_kin_2_nida: "",
    });
    setEmployeeModalOpen(true);
  };

  // Open Edit Employee
  const openEditEmployee = (emp: HrEmployee) => {
    setEditingEmployee(emp);
    setNok1PhotoFile(null);
    setNok1PhotoPreview(null);
    setNok2PhotoFile(null);
    setNok2PhotoPreview(null);
    setEmployeeForm({
      employee_id: emp.employee_id,
      full_name: emp.full_name,
      department: emp.department,
      designation: emp.designation,
      employment_type: normalizeEmploymentType(emp.employment_type),
      location: emp.location || "Dar-es-salaam",
      phone: emp.phone,
      email: emp.email || "",
      nida_number: emp.nida_number || "",
      residential_address: emp.residential_address || "",
      date_of_joining: emp.date_of_joining,
      probation_end_date: emp.probation_end_date || "",
      base_salary_tzs: emp.base_salary_tzs || 850000,
      payment_method: emp.payment_method || "bank",
      bank_name: emp.bank_name || "CRDB Bank",
      bank_account_no: emp.bank_account_no || "",
      mobile_money_no: emp.mobile_money_no || "",
      status: emp.status,
      next_of_kin_1_name: emp.next_of_kin_1?.name || "",
      next_of_kin_1_relation: emp.next_of_kin_1?.relation || "Spouse",
      next_of_kin_1_phone: emp.next_of_kin_1?.phone || "",
      next_of_kin_1_address: emp.next_of_kin_1?.address || "",
      next_of_kin_1_nida: emp.next_of_kin_1?.nida || "",
      next_of_kin_2_name: emp.next_of_kin_2?.name || "",
      next_of_kin_2_relation: emp.next_of_kin_2?.relation || "Sibling",
      next_of_kin_2_phone: emp.next_of_kin_2?.phone || "",
      next_of_kin_2_address: emp.next_of_kin_2?.address || "",
      next_of_kin_2_nida: emp.next_of_kin_2?.nida || "",
    });
    setEmployeeModalOpen(true);
  };

  // Submit Employee Form
  const handleSubmitEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!employeeForm.full_name.trim()) return toast.error("Full name is required");
    if (!employeeForm.phone.trim()) return toast.error("Phone number is required");
    if (!employeeForm.residential_address.trim()) return toast.error("Driver / Employee residential address is required");
    if (!employeeForm.next_of_kin_1_name.trim()) return toast.error("Next of Kin 1 name is required");
    if (!employeeForm.next_of_kin_1_phone.trim()) return toast.error("Next of Kin 1 phone is required");
    if (!employeeForm.next_of_kin_1_address.trim()) return toast.error("Next of Kin 1 physical address is required");

    let nok1PhotoUrl = editingEmployee?.next_of_kin_1?.photo_url || undefined;
    if (nok1PhotoFile && orgId) {
      try {
        const ext = (nok1PhotoFile.name.split(".").pop() || "jpg").toLowerCase();
        const path = `${orgId}/hr/nok1_${crypto.randomUUID()}.${ext}`;
        const { error: upErr } = await supabase.storage
          .from("machine-docs")
          .upload(path, nok1PhotoFile, { contentType: nok1PhotoFile.type, upsert: false });
        if (!upErr) {
          nok1PhotoUrl = path;
        }
      } catch (err) {
        console.error("Failed to upload NOK 1 photo", err);
      }
    }

    let nok2PhotoUrl = editingEmployee?.next_of_kin_2?.photo_url || undefined;
    if (nok2PhotoFile && orgId) {
      try {
        const ext = (nok2PhotoFile.name.split(".").pop() || "jpg").toLowerCase();
        const path = `${orgId}/hr/nok2_${crypto.randomUUID()}.${ext}`;
        const { error: upErr2 } = await supabase.storage
          .from("machine-docs")
          .upload(path, nok2PhotoFile, { contentType: nok2PhotoFile.type, upsert: false });
        if (!upErr2) {
          nok2PhotoUrl = path;
        }
      } catch (err) {
        console.error("Failed to upload NOK 2 photo", err);
      }
    }

    const record: HrEmployee = {
      id: editingEmployee?.id || `emp-${Date.now()}`,
      employee_id: employeeForm.employee_id.trim().toUpperCase(),
      full_name: employeeForm.full_name.trim(),
      department: employeeForm.department,
      designation: employeeForm.designation.trim(),
      employment_type: employeeForm.employment_type,
      location: employeeForm.location.trim() || "Dar-es-salaam",
      phone: employeeForm.phone.trim(),
      email: employeeForm.email.trim() || undefined,
      nida_number: employeeForm.nida_number.trim() || undefined,
      residential_address: employeeForm.residential_address.trim(),
      date_of_joining: employeeForm.date_of_joining,
      probation_end_date: employeeForm.probation_end_date || undefined,
      base_salary_tzs: Number(employeeForm.base_salary_tzs) || 850000,
      payment_method: employeeForm.payment_method,
      bank_name: employeeForm.bank_name,
      bank_account_no: employeeForm.bank_account_no.trim() || undefined,
      mobile_money_no: employeeForm.mobile_money_no.trim() || undefined,
      status: employeeForm.status,
      next_of_kin_1: {
        name: employeeForm.next_of_kin_1_name.trim(),
        relation: employeeForm.next_of_kin_1_relation,
        phone: employeeForm.next_of_kin_1_phone.trim(),
        address: employeeForm.next_of_kin_1_address.trim(),
        nida: employeeForm.next_of_kin_1_nida.trim() || undefined,
        photo_url: nok1PhotoUrl,
      },
      next_of_kin_2: employeeForm.next_of_kin_2_name.trim()
        ? {
            name: employeeForm.next_of_kin_2_name.trim(),
            relation: employeeForm.next_of_kin_2_relation,
            phone: employeeForm.next_of_kin_2_phone.trim(),
            address: employeeForm.next_of_kin_2_address.trim(),
            nida: employeeForm.next_of_kin_2_nida.trim() || undefined,
            photo_url: nok2PhotoUrl,
          }
        : undefined,
      is_driver: false,
      created_at: editingEmployee?.created_at || new Date().toISOString(),
    };

    saveHrEmployee(orgId, record);
    loadData();
    setEmployeeModalOpen(false);
    toast.success(editingEmployee ? "Employee profile updated successfully" : "Employee registered successfully");
  };

  // Submit Leave Application
  const handleSubmitLeaveApp = (e: React.FormEvent) => {
    e.preventDefault();
    if (!leaveAppForm.employee_name.trim()) return toast.error("Employee name is required");
    if (!leaveAppForm.reason_for_leave.trim()) return toast.error("Reason for leave is required");
    if (leaveAppForm.number_of_days <= 0) return toast.error("Leave days must be greater than 0");

    const year = new Date().getFullYear();
    const appNumber = getNextSequenceCode(
      `LAPP-${year}-`,
      leaveApplications.map((a) => a.application_number),
      3,
    );
    const matchedEmployee = allPersonnel.find(
      (emp) =>
        (leaveAppForm.employee_id && emp.employee_id === leaveAppForm.employee_id) ||
        String(emp?.full_name || "").trim().toLowerCase() === String(leaveAppForm.employee_name || "").trim().toLowerCase(),
    );
    const newApp: LeaveApplication = {
      id: `lapp-${Date.now()}`,
      application_number: appNumber,
      employee_id: leaveAppForm.employee_id || matchedEmployee?.employee_id || `EMP-${Math.floor(100 + Math.random() * 900)}`,
      employee_name: leaveAppForm.employee_name.trim(),
      department: leaveAppForm.department || "Fleet Operations",
      designation: leaveAppForm.designation || "Staff",
      leave_type: leaveAppForm.leave_type,
      start_date: leaveAppForm.start_date,
      end_date: leaveAppForm.end_date,
      number_of_days: Number(leaveAppForm.number_of_days),
      reason_for_leave: leaveAppForm.reason_for_leave.trim(),
      phone_number: leaveAppForm.phone_number.trim(),
      email_address: leaveAppForm.email_address.trim(),
      emergency_contact_name: leaveAppForm.emergency_contact_name.trim(),
      emergency_contact_phone: leaveAppForm.emergency_contact_phone.trim(),
      supervisor_approval: {
        supervisor_name: profile?.full_name || "Immediate Supervisor",
        status: "pending",
      },
      hr_approval: {
        hr_name: profile?.full_name || "HR Officer",
        status: "pending",
      },
      status: "pending_supervisor",
      created_at: new Date().toISOString(),
    };

    saveLeaveApplication(orgId, newApp);
    loadData();
    setLeaveAppModalOpen(false);
    toast.success(`Leave application ${appNumber} submitted for supervisor review.`);
  };

  // Approve Leave Application
  const handleApproveLeave = (app: LeaveApplication) => {
    const approverName = profile?.full_name || "HR Officer";
    const approverSig = approverName ? `${approverName.slice(0, 1)}. ${approverName.split(" ").slice(-1)[0]}` : "Approved";
    const updated: LeaveApplication = {
      ...app,
      supervisor_approval: {
        ...app.supervisor_approval,
        supervisor_name: app.supervisor_approval.supervisor_name || profile?.full_name || "Supervisor",
        signature: "Approved",
        date: new Date().toISOString().slice(0, 10),
        status: "approved",
      },
      hr_approval: {
        ...app.hr_approval,
        hr_name: approverName,
        signature: approverSig,
        date: new Date().toISOString().slice(0, 10),
        status: "approved",
        comments: `Statutory entitlement verified. Deducted ${app.number_of_days} days.`,
      },
      status: "approved",
    };
    saveLeaveApplication(orgId, updated);
    loadData();
    toast.success(`Leave Application ${app.application_number} approved and deducted from leave balance.`);
  };

  // Reject Leave Application
  const handleRejectLeave = (app: LeaveApplication) => {
    const approverName = profile?.full_name || "HR Officer";
    const approverSig = approverName ? `${approverName.slice(0, 1)}. ${approverName.split(" ").slice(-1)[0]}` : "Rejected";
    const updated: LeaveApplication = {
      ...app,
      supervisor_approval: {
        ...app.supervisor_approval,
        signature: "Rejected",
        date: new Date().toISOString().slice(0, 10),
        status: "rejected",
      },
      hr_approval: {
        ...app.hr_approval,
        hr_name: approverName,
        signature: approverSig,
        date: new Date().toISOString().slice(0, 10),
        status: "rejected",
        comments: "Leave application declined.",
      },
      status: "rejected",
    };
    saveLeaveApplication(orgId, updated);
    loadData();
    toast.error(`Leave Application ${app.application_number} was rejected.`);
  };

  // Submit Leave Log (deducting days directly from matrix)
  const handleSubmitLeaveLog = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBalanceForLog) return;
    const b = { ...selectedBalanceForLog };
    const days = Number(leaveLogForm.days);
    if (leaveLogForm.leave_type === "annual") {
      b.annual_taken = (b.annual_taken || 0) + days;
      b.annual_balance = Math.max(0, b.annual_due - b.annual_taken);
    } else if (leaveLogForm.leave_type === "compassionate") {
      b.compassionate_taken = (b.compassionate_taken || 0) + days;
      b.compassionate_balance = Math.max(0, b.compassionate_due - b.compassionate_taken);
    } else if (leaveLogForm.leave_type === "sick") {
      b.sick_taken = (b.sick_taken || 0) + days;
      b.sick_balance = Math.max(0, b.sick_due - b.sick_taken);
    } else if (leaveLogForm.leave_type === "paternity") {
      b.paternity_taken = (b.paternity_taken || 0) + days;
      b.paternity_balance = Math.max(0, b.paternity_due - b.paternity_taken);
    } else if (leaveLogForm.leave_type === "maternity") {
      b.maternity_taken = (b.maternity_taken || 0) + days;
      b.maternity_balance = Math.max(0, b.maternity_due - b.maternity_taken);
    }
    const { is_driver: _ignored, ...cleanBalance } = b as LeaveBalanceRecord & { is_driver?: boolean };
    saveLeaveBalance(orgId, cleanBalance);
    loadData();
    setLeaveLogModalOpen(false);
    toast.success(`Recorded ${days} days ${leaveLogForm.leave_type} leave for ${b.employee_name}`);
  };

  // Submit Probation Evaluation
  const handleSubmitProbation = (e: React.FormEvent) => {
    e.preventDefault();
    if (!probationForm.employee_name.trim()) return toast.error("Employee name is required");

    const year = new Date().getFullYear();
    const evalNum = getNextSequenceCode(
      `PRB-${year}-`,
      probations.map((p) => p.evaluation_number),
      3,
    );
    const newPrb: ProbationEvaluation = {
      id: `prb-${Date.now()}`,
      evaluation_number: evalNum,
      employee_id: probationForm.employee_id || `EMP-${Math.floor(100 + Math.random() * 900)}`,
      employee_name: probationForm.employee_name.trim(),
      job_title: probationForm.job_title.trim() || "Staff",
      department: probationForm.department || "Workshop & Engineering",
      probation_start_date: probationForm.probation_start_date,
      probation_end_date: probationForm.probation_end_date,
      section_2_self_assessment: {
        key_achievements: probationForm.key_achievements || "Accomplished assigned duties with consistency and technical competence.",
        challenges_encountered: probationForm.challenges_encountered || "None reported.",
        employee_signature: probationForm.employee_name.split(" ")[0],
        date: new Date().toISOString().slice(0, 10),
      },
      section_3_supervisor_evaluation: {
        job_knowledge_rating: probationForm.job_knowledge_rating,
        quality_of_work_rating: probationForm.quality_of_work_rating,
        attendance_rating: probationForm.attendance_rating,
        teamwork_rating: probationForm.teamwork_rating,
        recommendation: probationForm.recommendation,
        extension_duration_months: probationForm.recommendation === "Extend Probation Period" ? Number(probationForm.extension_duration_months) : undefined,
        supervisor_comments: probationForm.supervisor_comments || "Consistently showed strong work ethic and adherence to safety protocols.",
        supervisor_name: probationForm.supervisor_name,
        supervisor_signature: probationForm.supervisor_name,
        date: new Date().toISOString().slice(0, 10),
      },
      operations_manager_review: {
        manager_name: probationForm.operations_manager_name.trim() || "Operations Manager",
        comments: probationForm.operations_manager_comments.trim(),
        signature: probationForm.operations_manager_comments.trim()
          ? probationForm.operations_manager_name.trim() || "Operations Manager"
          : undefined,
        date: probationForm.operations_manager_comments.trim() ? new Date().toISOString().slice(0, 10) : undefined,
      },
      section_4_hr_review: {
        hr_officer_name: probationForm.hr_officer_name,
        compliance_comments: probationForm.hr_compliance_comments,
        hr_signature: probationForm.hr_officer_name ? `${probationForm.hr_officer_name.slice(0, 1)}. ${probationForm.hr_officer_name.split(" ").slice(-1)[0]}` : "HR Dept",
        date: new Date().toISOString().slice(0, 10),
      },
      section_5_ceo_approval: {
        ceo_name: probationForm.ceo_name,
        final_decision: probationForm.ceo_decision,
        ceo_comments:
          probationForm.ceo_comments ||
          (probationForm.ceo_decision === "Pending"
            ? "Awaiting Management / CEO final decision."
            : "Decision recorded."),
        ceo_signature: probationForm.ceo_decision === "Pending" ? undefined : probationForm.ceo_decision,
        date: probationForm.ceo_decision === "Pending" ? undefined : new Date().toISOString().slice(0, 10),
      },
      status:
        probationForm.ceo_decision === "Pending"
          ? "under_review"
          : probationForm.recommendation === "Confirm Appointment (Permanent)" && probationForm.ceo_decision === "Approved"
          ? "confirmed_permanent"
          : probationForm.recommendation === "Extend Probation Period"
          ? "probation_extended"
          : probationForm.recommendation === "Terminate Contract"
          ? "contract_terminated"
          : "under_review",
      created_at: new Date().toISOString(),
    };

    saveProbationEvaluation(orgId, newPrb);
    loadData();
    setProbationModalOpen(false);
    toast.success(`Probation evaluation ${evalNum} completed and recorded.`);
  };

  // Submit Staff Loan
  const handleSubmitLoan = (e: React.FormEvent) => {
    e.preventDefault();
    if (!loanForm.employee_name.trim()) return toast.error("Employee name is required");
    if (!loanForm.purpose_of_loan.trim()) return toast.error("Loan purpose is required");
    if (loanForm.loan_amount_tzs <= 0) return toast.error("Loan amount must be greater than 0");

    const year = new Date().getFullYear();
    const loanRef = getNextSequenceCode(
      `LN-${year}-`,
      loans.map((l) => l.loan_reference),
      3,
    );
    const monthlyDeduction = Math.round(loanForm.loan_amount_tzs / (loanForm.repayment_period_months || 1));

    const newLoan: StaffLoanRecord = {
      id: `loan-${Date.now()}`,
      loan_reference: loanRef,
      employee_id: loanForm.employee_id || `EMP-${Math.floor(100 + Math.random() * 900)}`,
      employee_name: loanForm.employee_name.trim(),
      department: loanForm.department || "Fleet Operations",
      designation: loanForm.designation || "Staff",
      basic_salary_tzs: Number(loanForm.basic_salary_tzs),
      loan_amount_tzs: Number(loanForm.loan_amount_tzs),
      purpose_of_loan: loanForm.purpose_of_loan.trim(),
      repayment_period_months: Number(loanForm.repayment_period_months),
      monthly_deduction_tzs: monthlyDeduction,
      amount_repaid_tzs: 0,
      remaining_balance_tzs: Number(loanForm.loan_amount_tzs),
      payment_disbursement_channel: loanForm.payment_disbursement_channel,
      bank_or_mobile_account: loanForm.bank_or_mobile_account.trim(),
      applicant_signature: loanForm.employee_name.split(" ")[0],
      applicant_date: new Date().toISOString().slice(0, 10),
      supervisor_name: profile?.full_name || "Department Head",
      supervisor_status: "approved",
      hr_name: profile?.full_name || "HR Officer",
      hr_status: "approved",
      finance_approver: "Management / Finance",
      finance_status: "pending",
      status: "pending_approval",
      created_at: new Date().toISOString(),
    };

    saveStaffLoan(orgId, newLoan);
    loadData();
    setLoanModalOpen(false);
    toast.success(`Staff loan application ${loanRef} submitted for Management & Finance approval.`);
  };

  // Approve Staff Loan
  const handleApproveLoan = (ln: StaffLoanRecord) => {
    const updated: StaffLoanRecord = {
      ...ln,
      status: "approved_active",
      hr_status: "approved",
      supervisor_status: "approved",
      finance_status: "approved",
    };
    saveStaffLoan(orgId, updated);
    loadData();
    toast.success(`Staff loan ${ln.loan_reference} approved.`);
  };

  // Reject Staff Loan
  const handleRejectLoan = (ln: StaffLoanRecord) => {
    const updated: StaffLoanRecord = {
      ...ln,
      status: "rejected",
      hr_status: "rejected",
      supervisor_status: "rejected",
      finance_status: "rejected",
    };
    saveStaffLoan(orgId, updated);
    loadData();
    toast.error(`Staff loan ${ln.loan_reference} rejected.`);
  };

  // Record Loan Repayment Installment
  const handleRecordLoanRepayment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!repayLoanTarget) return;
    const amt = Math.max(0, Number(repayAmount) || 0);
    if (amt <= 0) return toast.error("Enter a valid repayment amount");
    const newRepaid = Math.min(
      repayLoanTarget.loan_amount_tzs,
      (repayLoanTarget.amount_repaid_tzs || 0) + amt,
    );
    const newRemaining = Math.max(0, repayLoanTarget.loan_amount_tzs - newRepaid);
    const updated: StaffLoanRecord = {
      ...repayLoanTarget,
      amount_repaid_tzs: newRepaid,
      remaining_balance_tzs: newRemaining,
      status: newRemaining === 0 ? "fully_repaid" : repayLoanTarget.status,
    };
    saveStaffLoan(orgId, updated);
    loadData();
    setRepayLoanTarget(null);
    toast.success(
      newRemaining === 0
        ? `Loan ${repayLoanTarget.loan_reference} marked as fully repaid!`
        : `Recorded ${formatMoney(amt)} repayment on ${repayLoanTarget.loan_reference}.`,
    );
  };

  // Approve / Confirm Probation Evaluation
  const handleApproveProbation = (prb: ProbationEvaluation) => {
    const reviewerName = profile?.full_name || "Management";
    const updated: ProbationEvaluation = {
      ...prb,
      section_5_ceo_approval: {
        ...prb.section_5_ceo_approval,
        ceo_name: reviewerName,
        final_decision: "Approved",
        ceo_comments:
          prb.section_5_ceo_approval.ceo_comments &&
          !String(prb.section_5_ceo_approval?.ceo_comments || "").startsWith("Awaiting")
            ? prb.section_5_ceo_approval.ceo_comments
            : "Approved by Management. Permanent appointment confirmed.",
        ceo_signature: reviewerName,
        date: new Date().toISOString().slice(0, 10),
      },
      status:
        prb.section_3_supervisor_evaluation.recommendation === "Extend Probation Period"
          ? "probation_extended"
          : prb.section_3_supervisor_evaluation.recommendation === "Terminate Contract"
          ? "contract_terminated"
          : "confirmed_permanent",
    };
    saveProbationEvaluation(orgId, updated);
    loadData();
    toast.success(`Probation evaluation ${prb.evaluation_number} confirmed.`);
  };

  // Disapprove / Extend Probation Evaluation
  const handleRejectProbation = (prb: ProbationEvaluation) => {
    const reviewerName = profile?.full_name || "Management";
    const updated: ProbationEvaluation = {
      ...prb,
      section_5_ceo_approval: {
        ...prb.section_5_ceo_approval,
        ceo_name: reviewerName,
        final_decision: "Disapproved",
        ceo_comments: "Probation confirmation deferred / extended for further review.",
        ceo_signature: reviewerName,
        date: new Date().toISOString().slice(0, 10),
      },
      status: "probation_extended",
    };
    saveProbationEvaluation(orgId, updated);
    loadData();
    toast.info(`Probation evaluation ${prb.evaluation_number} marked as probation extended.`);
  };

  // Combined Workforce: ALL HR Staff + ALL Fleet Drivers (deduplicated) for HR Metrics, Leave Matrix & Probation
  const allPersonnel = useMemo(() => {
    const combined: HrEmployee[] = [];
    const seenIds = new Set<string>();
    const seenNames = new Set<string>();

    for (const emp of employees) {
      if (!emp) continue;
      const idKey = String(emp.employee_id || emp.id || "").trim().toLowerCase();
      const nameKey = String(emp.full_name || "").trim().toLowerCase();
      if (idKey) seenIds.add(idKey);
      if (nameKey) seenNames.add(nameKey);
      combined.push(emp);
    }

    for (const drv of driverPersonnel) {
      if (!drv) continue;
      const idKey = String(drv.employee_id || drv.id || "").trim().toLowerCase();
      const nameKey = String(drv.full_name || "").trim().toLowerCase();
      if ((idKey && seenIds.has(idKey)) || (nameKey && seenNames.has(nameKey))) continue;
      if (idKey) seenIds.add(idKey);
      if (nameKey) seenNames.add(nameKey);
      combined.push(drv);
    }

    return combined;
  }, [employees, driverPersonnel]);

  // Personnel currently on probation (includes BOTH Staff AND Drivers; excludes anyone already confirmed permanent)
  const probationPersonnel = useMemo(() => {
    const confirmedNames = new Set(
      probations
        .filter((p) => p.status === "confirmed_permanent")
        .map((p) => String(p.employee_name || "").trim().toLowerCase()),
    );
    const confirmedIds = new Set(
      probations
        .filter((p) => p.status === "confirmed_permanent")
        .map((p) => String(p.employee_id || "").trim().toLowerCase()),
    );

    return allPersonnel.filter((p) => {
      const nameKey = String(p.full_name || "").trim().toLowerCase();
      const idKey = String(p.employee_id || "").trim().toLowerCase();
      if (confirmedNames.has(nameKey) || confirmedIds.has(idKey)) return false;
      return p.employment_type === "probation" || p.status === "probation";
    });
  }, [allPersonnel, probations]);

  // Unified Leave Tracking Matrix covering ALL Staff AND ALL Drivers (preserving any saved balances)
  const combinedLeaveBalances = useMemo(() => {
    const driverIdSet = new Set(driverPersonnel.map((d) => String(d.employee_id || "").trim().toLowerCase()));
    const driverNameSet = new Set(driverPersonnel.map((d) => String(d.full_name || "").trim().toLowerCase()));

    const byKey = new Map<string, LeaveBalanceRecord & { is_driver?: boolean }>();
    const result: Array<LeaveBalanceRecord & { is_driver?: boolean }> = [];

    for (const b of leaveBalances) {
      if (!b) continue;
      const idKey = String(b.employee_id || "").trim().toLowerCase();
      const nameKey = String(b.employee_name || "").trim().toLowerCase();
      const isDriver =
        idKey.startsWith("drv") ||
        driverIdSet.has(idKey) ||
        driverNameSet.has(nameKey) ||
        String(b.job_name || "").toLowerCase().includes("driver");
      const item = { ...b, is_driver: isDriver };
      result.push(item);
      if (idKey) byKey.set(`id:${idKey}`, item);
      if (nameKey) byKey.set(`name:${nameKey}`, item);
    }

    for (const p of allPersonnel) {
      const safeId = String(p.employee_id || p.id || "").trim();
      const idKey = safeId.toLowerCase();
      const nameKey = String(p.full_name || "").trim().toLowerCase();
      if ((idKey && byKey.has(`id:${idKey}`)) || (nameKey && byKey.has(`name:${nameKey}`))) {
        continue;
      }
      const generated: LeaveBalanceRecord & { is_driver?: boolean } = {
        id: `lb-${idKey || Date.now()}`,
        employee_id: safeId,
        employee_name: p.full_name,
        job_name: p.designation || (p.is_driver ? "Commercial Fleet Driver" : "Staff"),
        location_name: p.location || "Dar-es-salaam",
        vacpack_name: "Tanzania Standard Holiday",
        annual_due: 28,
        annual_taken: 0,
        annual_balance: 28,
        compassionate_due: 7,
        compassionate_taken: 0,
        compassionate_balance: 7,
        sick_due: 126,
        sick_taken: 0,
        sick_balance: 126,
        paternity_due: 7,
        paternity_taken: 0,
        paternity_balance: 7,
        maternity_due: 84,
        maternity_taken: 0,
        maternity_balance: 84,
        is_driver: Boolean(p.is_driver),
      };
      result.push(generated);
      if (idKey) byKey.set(`id:${idKey}`, generated);
      if (nameKey) byKey.set(`name:${nameKey}`, generated);
    }

    return result;
  }, [leaveBalances, allPersonnel, driverPersonnel]);

  // Filtered employees (permanent / HR staff register)
  const filteredEmployees = useMemo(() => {
    const q = String(search || "").toLowerCase();
    return employees.filter((e) => {
      if (!e) return false;
      const matchSearch =
        q === "" ||
        String(e.full_name || "").toLowerCase().includes(q) ||
        String(e.employee_id || "").toLowerCase().includes(q) ||
        String(e.designation || "").toLowerCase().includes(q) ||
        String(e.phone || "").includes(search);
      const matchDept = deptFilter === "all" || e.department === deptFilter;
      const matchStatus = statusFilter === "all" || e.status === statusFilter;
      const matchType =
        employmentTypeFilter === "all" ||
        normalizeEmploymentType(e.employment_type) === employmentTypeFilter;
      return matchSearch && matchDept && matchStatus && matchType;
    });
  }, [employees, search, deptFilter, statusFilter, employmentTypeFilter]);

  const filteredLeaveBalances = useMemo(() => {
    const q = String(leaveSearch || "").trim().toLowerCase();
    return combinedLeaveBalances.filter((b) => {
      if (!b) return false;
      if (leaveRoleFilter === "staff" && b.is_driver) return false;
      if (leaveRoleFilter === "drivers" && !b.is_driver) return false;
      if (!q) return true;
      return (
        String(b.employee_name || "").toLowerCase().includes(q) ||
        String(b.employee_id || "").toLowerCase().includes(q) ||
        String(b.job_name || "").toLowerCase().includes(q) ||
        String(b.location_name || "").toLowerCase().includes(q)
      );
    });
  }, [combinedLeaveBalances, leaveSearch, leaveRoleFilter]);

  // HR Overview Dashboard Analytics (ALL Staff + ALL Drivers combined)
  const hrMetrics = useMemo(() => {
    const totalPersonnel = allPersonnel.length;
    const activePersonnel = allPersonnel.filter(
      (e) => e.status !== "terminated" && e.status !== "suspended",
    );
    const totalPayrollTzs = activePersonnel.reduce(
      (sum, e) => sum + (Number(e.base_salary_tzs) || 0),
      0,
    );

    const dualNokCount = allPersonnel.filter(
      (e) => Boolean(e.next_of_kin_1?.name && e.next_of_kin_2?.name),
    ).length;
    const kycCompliancePct =
      totalPersonnel > 0 ? Math.round((dualNokCount / totalPersonnel) * 100) : 0;

    const deptCounts = new Map<string, number>();
    for (const emp of allPersonnel) {
      const d = emp.department || (emp.is_driver ? "Fleet Operations" : "Unassigned");
      deptCounts.set(d, (deptCounts.get(d) || 0) + 1);
    }
    const departmentBreakdown = Array.from(deptCounts.entries())
      .map(([department, count]) => ({
        department,
        count,
        pct: totalPersonnel > 0 ? Math.round((count / totalPersonnel) * 100) : 0,
      }))
      .sort((a, b) => b.count - a.count);

    const pendingLeaves = leaveApplications.filter((a) => String(a?.status || "").startsWith("pending"));
    const pendingLoans = loans.filter((l) => l.status === "pending_approval");
    const pendingProbations = probations.filter(
      (p) => p.status === "under_review" || p.section_5_ceo_approval?.final_decision === "Pending",
    );

    const totalPendingApprovals =
      pendingLeaves.length + pendingLoans.length + pendingProbations.length;

    const leaveTotals = combinedLeaveBalances.reduce(
      (acc, b) => {
        acc.annualDue += b.annual_due || 0;
        acc.annualTaken += b.annual_taken || 0;
        acc.compassionateDue += b.compassionate_due || 0;
        acc.compassionateTaken += b.compassionate_taken || 0;
        acc.sickDue += b.sick_due || 0;
        acc.sickTaken += b.sick_taken || 0;
        return acc;
      },
      { annualDue: 0, annualTaken: 0, compassionateDue: 0, compassionateTaken: 0, sickDue: 0, sickTaken: 0 },
    );

    const outstandingLoanBalance = loans
      .filter((l) => l.status === "approved_active")
      .reduce((sum, l) => sum + (l.remaining_balance_tzs || 0), 0);

    return {
      totalPersonnel,
      activePersonnelCount: activePersonnel.length,
      totalPayrollTzs,
      dualNokCount,
      kycCompliancePct,
      departmentBreakdown,
      pendingLeaves,
      pendingLoans,
      pendingProbations,
      totalPendingApprovals,
      leaveTotals,
      outstandingLoanBalance,
    };
  }, [allPersonnel, leaveApplications, loans, probations, combinedLeaveBalances]);

  // Export leave matrix to CSV
  const handleExportLeaveMatrixCsv = () => {
    const headers = [
      "S/N",
      "Employee Name",
      "Job Name",
      "Location Name",
      "Vacpack Name",
      "Annual Due",
      "Annual Taken",
      "Annual Balance",
      "Compassionate Due",
      "Compassionate Taken",
      "Compassionate Balance",
      "Sick Leave Due",
      "Sick Leave Taken",
      "Sick Leave Balance",
    ];

    const rows = filteredLeaveBalances.map((b, idx) => [
      idx + 1,
      `"${b.employee_name}"`,
      `"${b.job_name}"`,
      `"${b.location_name}"`,
      `"${b.vacpack_name}"`,
      b.annual_due,
      b.annual_taken,
      b.annual_balance,
      b.compassionate_due,
      b.compassionate_taken,
      b.compassionate_balance,
      b.sick_due,
      b.sick_taken,
      b.sick_balance,
    ]);

    const csvContent = "data:text/csv;charset=utf-8," + [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `staff_leave_roster_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success("Leave roster CSV downloaded successfully");
  };

  return (
    <div className="space-y-6 pb-12">
      {/* Header Banner */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between border-b pb-5">
        <div>
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-primary border border-primary/20 shadow-xs">
              <Users className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-foreground">
                Human Resources (HR) & Personnel Hub
              </h1>
              <p className="text-xs text-muted-foreground">
                Workforce directory, dual-NOK driver KYC, ELRA statutory leave matrix, probation reviews &amp; staff loans.
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" asChild className="gap-1.5 text-xs">
            <Link to="/fleet/drivers">
              <Truck className="h-3.5 w-3.5 text-emerald-600" /> Driver KYC
            </Link>
          </Button>
          <Button variant="outline" size="sm" asChild className="gap-1.5 text-xs">
            <Link to="/finance/payroll">
              <Banknote className="h-3.5 w-3.5 text-primary" /> Staff Payroll
            </Link>
          </Button>
          <Button onClick={openNewEmployee} size="sm" className="gap-2 cursor-pointer shadow-sm">
            <UserPlus className="h-4 w-4" /> Register Employee
          </Button>
        </div>
      </div>

      {/* Top Level Metric Cards */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-xl border bg-card p-4 shadow-sm hover:border-primary/30 hover:shadow-xs transition-all">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-medium">Total Staff Registered</span>
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Users className="h-3.5 w-3.5" />
            </div>
          </div>
          <div className="mt-2 text-2xl font-bold text-foreground">{hrMetrics.totalPersonnel}</div>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            {employees.length} staff + {driverCount} drivers
          </p>
        </div>

        <div className="rounded-xl border bg-card p-4 shadow-sm hover:border-emerald-500/30 hover:shadow-xs transition-all">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-medium">Permanent Staff</span>
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
              <UserCheck className="h-3.5 w-3.5" />
            </div>
          </div>
          <div className="mt-2 text-2xl font-bold text-foreground">
            {employees.length}
          </div>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            Registered staff without drivers
          </p>
        </div>

        <div className="rounded-xl border bg-card p-4 shadow-sm hover:border-blue-500/30 hover:shadow-xs transition-all">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-medium">Approved Leaves</span>
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-400">
              <Calendar className="h-3.5 w-3.5" />
            </div>
          </div>
          <div className="mt-2 text-2xl font-bold text-foreground">
            {leaveApplications.filter((a) => a.status === "approved").length}
          </div>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            {leaveApplications.filter((a) => String(a?.status || "").startsWith("pending")).length} pending review
          </p>
        </div>

        <div className="rounded-xl border bg-card p-4 shadow-sm hover:border-amber-500/30 hover:shadow-xs transition-all">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-medium">Under Probation</span>
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400">
              <Clock className="h-3.5 w-3.5" />
            </div>
          </div>
          <div className="mt-2 text-2xl font-bold text-foreground">
            {probationPersonnel.length}
          </div>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            Staff &amp; drivers · {probations.length} evaluation{probations.length === 1 ? "" : "s"} logged
          </p>
        </div>

        <div className="rounded-xl border bg-card p-4 shadow-sm hover:border-purple-500/30 hover:shadow-xs transition-all">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-medium">Active Staff Loans</span>
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-purple-500/10 text-purple-600 dark:text-purple-400">
              <DollarSign className="h-3.5 w-3.5" />
            </div>
          </div>
          <div className="mt-2 text-2xl font-bold text-foreground">
            {loans.filter((l) => l.status === "approved_active").length}
          </div>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            {formatMoney(
              loans
                .filter((l) => l.status === "approved_active")
                .reduce((s, l) => s + (l.monthly_deduction_tzs || 0), 0),
            )}{" "}
            / mo deduction
          </p>
        </div>
      </div>

      {/* Main Tabs */}
      <Tabs value={currentTab} onValueChange={handleTabChange} className="space-y-4">
        <TabsList className="bg-muted/60 p-1 flex-wrap h-auto">
          <TabsTrigger value="overview" className="gap-2 text-xs">
            <LayoutDashboard className="h-4 w-4" /> HR Dashboard
            {hrMetrics.totalPendingApprovals > 0 && (
              <span className="ml-0.5 rounded-full bg-amber-500/20 text-amber-700 dark:text-amber-300 px-1.5 py-0.2 text-[10px] font-bold">
                {hrMetrics.totalPendingApprovals}
              </span>
            )}
          </TabsTrigger>
          <TabsTrigger value="employees" className="gap-2 text-xs">
            <Users className="h-4 w-4" /> Employee Register ({employees.length})
          </TabsTrigger>
          <TabsTrigger value="leave" className="gap-2 text-xs">
            <FileSpreadsheet className="h-4 w-4" /> Leave Tracking Matrix
          </TabsTrigger>
          <TabsTrigger value="leave-applications" className="gap-2 text-xs">
            <FileText className="h-4 w-4" /> Leave Applications ({leaveApplications.length})
          </TabsTrigger>
          <TabsTrigger value="probation" className="gap-2 text-xs">
            <Clock className="h-4 w-4" /> Probation Evaluations ({probations.length})
          </TabsTrigger>
          <TabsTrigger value="loans" className="gap-2 text-xs">
            <DollarSign className="h-4 w-4" /> Staff Loans &amp; Advances ({loans.length})
          </TabsTrigger>
        </TabsList>

        {/* ------------------------------------------------------------- */}
        {/* TAB 0: HR DEPARTMENT OVERVIEW DASHBOARD                       */}
        {/* ------------------------------------------------------------- */}
        <TabsContent value="overview" className="space-y-5">
          {/* Executive Summary Banner */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-primary/20 bg-card p-4 shadow-sm">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span className="font-medium uppercase tracking-wider text-[11px]">Monthly Base Payroll</span>
                <Banknote className="h-4 w-4 text-primary" />
              </div>
              <div className="mt-2 text-xl font-bold text-foreground font-mono">
                {formatMoney(hrMetrics.totalPayrollTzs)}
              </div>
              <p className="text-[11px] text-muted-foreground mt-1">
                Across {hrMetrics.activePersonnelCount} active staff &amp; drivers
              </p>
            </div>

            <div className="rounded-xl border border-amber-500/20 bg-card p-4 shadow-sm">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span className="font-medium uppercase tracking-wider text-[11px]">Pending Approvals</span>
                <ShieldCheck className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              </div>
              <div className="mt-2 text-2xl font-bold text-foreground">
                {hrMetrics.totalPendingApprovals}
              </div>
              <div className="mt-1 flex items-center justify-between text-[11px]">
                <span className="text-muted-foreground">
                  {hrMetrics.pendingLeaves.length} leave · {hrMetrics.pendingLoans.length} loan · {hrMetrics.pendingProbations.length} probation
                </span>
                <Link to="/fleet/approvals?tab=hr" className="text-primary font-semibold hover:underline inline-flex items-center gap-0.5">
                  Mgmt <ArrowUpRight className="h-3 w-3" />
                </Link>
              </div>
            </div>

            <div className="rounded-xl border border-emerald-500/20 bg-card p-4 shadow-sm">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span className="font-medium uppercase tracking-wider text-[11px]">Dual-NOK KYC Coverage</span>
                <HeartHandshake className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div className="mt-2 text-2xl font-bold text-foreground">
                {hrMetrics.kycCompliancePct}%
              </div>
              <p className="text-[11px] text-muted-foreground mt-1">
                {hrMetrics.dualNokCount} of {hrMetrics.totalPersonnel} staff &amp; driver dossiers with 2 NOK
              </p>
            </div>

            <div className="rounded-xl border border-purple-500/20 bg-card p-4 shadow-sm">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span className="font-medium uppercase tracking-wider text-[11px]">Loan Portfolio Balance</span>
                <CreditCard className="h-4 w-4 text-purple-600 dark:text-purple-400" />
              </div>
              <div className="mt-2 text-xl font-bold text-foreground font-mono">
                {formatMoney(hrMetrics.outstandingLoanBalance)}
              </div>
              <p className="text-[11px] text-muted-foreground mt-1">
                Outstanding staff advance balance
              </p>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            {/* Pending HR Requests Queue (Synced with Management Approvals) */}
            <div className="lg:col-span-2 rounded-xl border bg-card p-5 space-y-4 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-primary" />
                  <div>
                    <h3 className="text-sm font-bold text-foreground">
                      HR Requests &amp; Management Approval Queue
                    </h3>
                    <p className="text-[11px] text-muted-foreground">
                      Leave applications, staff loans, and probation confirmations synced directly with Management Approvals.
                    </p>
                  </div>
                </div>
                <Button variant="outline" size="sm" asChild className="h-8 text-xs gap-1.5">
                  <Link to="/fleet/approvals?tab=hr">
                    Open in Management Approvals <ArrowUpRight className="h-3.5 w-3.5" />
                  </Link>
                </Button>
              </div>

              {hrMetrics.totalPendingApprovals === 0 ? (
                <div className="rounded-xl border border-dashed bg-muted/20 p-8 text-center space-y-2">
                  <CheckCircle2 className="mx-auto h-7 w-7 text-emerald-600 dark:text-emerald-400" />
                  <p className="text-sm font-semibold text-foreground">All HR requests are up to date</p>
                  <p className="text-xs text-muted-foreground">
                    New leave applications, staff loan requests, or probation reviews submitted here will appear both in this queue and in Management &amp; Executive Approvals.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {hrMetrics.pendingLeaves.map((app) => (
                    <div
                      key={app.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-background p-3.5 hover:border-primary/40 transition-colors"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[11px] font-bold text-foreground">{app.application_number}</span>
                          <Badge variant="outline" className="bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/30 text-[10px]">
                            Leave Application
                          </Badge>
                          <span className="text-[11px] text-muted-foreground">
                            {app.number_of_days} days • {formatDate(app.start_date)} – {formatDate(app.end_date)}
                          </span>
                        </div>
                        <p className="text-xs font-semibold text-foreground">
                          {app.employee_name} — <span className="font-normal text-muted-foreground">{app.leave_type} ({app.department})</span>
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Button size="sm" variant="outline" onClick={() => handleApproveLeave(app)} className="h-7 text-xs gap-1 text-emerald-600 border-emerald-500/30 hover:bg-emerald-500/10">
                          <Check className="h-3.5 w-3.5" /> Approve
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => handleRejectLeave(app)} className="h-7 text-xs gap-1 text-rose-600 border-rose-500/30 hover:bg-rose-500/10">
                          <X className="h-3.5 w-3.5" /> Reject
                        </Button>
                        <Button size="sm" variant="ghost" asChild className="h-7 px-2 text-xs">
                          <Link to={`/hr/leave/${app.id}/print`} title="Print Form">
                            <Printer className="h-3.5 w-3.5" />
                          </Link>
                        </Button>
                      </div>
                    </div>
                  ))}

                  {hrMetrics.pendingLoans.map((ln) => (
                    <div
                      key={ln.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-background p-3.5 hover:border-primary/40 transition-colors"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[11px] font-bold text-foreground">{ln.loan_reference}</span>
                          <Badge variant="outline" className="bg-purple-500/10 text-purple-700 dark:text-purple-300 border-purple-500/30 text-[10px]">
                            Staff Loan / Advance
                          </Badge>
                          <span className="text-[11px] font-bold text-primary font-mono">
                            {formatMoney(ln.loan_amount_tzs)}
                          </span>
                          <span className="text-[11px] text-muted-foreground">
                            ({ln.repayment_period_months} mo @ {formatMoney(ln.monthly_deduction_tzs)}/mo)
                          </span>
                        </div>
                        <p className="text-xs font-semibold text-foreground">
                          {ln.employee_name} — <span className="font-normal text-muted-foreground">{ln.purpose_of_loan}</span>
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Button size="sm" variant="outline" onClick={() => handleApproveLoan(ln)} className="h-7 text-xs gap-1 text-emerald-600 border-emerald-500/30 hover:bg-emerald-500/10">
                          <Check className="h-3.5 w-3.5" /> Approve
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => handleRejectLoan(ln)} className="h-7 text-xs gap-1 text-rose-600 border-rose-500/30 hover:bg-rose-500/10">
                          <X className="h-3.5 w-3.5" /> Reject
                        </Button>
                        <Button size="sm" variant="ghost" asChild className="h-7 px-2 text-xs">
                          <Link to={`/hr/loans/${ln.id}/print`} title="Print Form">
                            <Printer className="h-3.5 w-3.5" />
                          </Link>
                        </Button>
                      </div>
                    </div>
                  ))}

                  {hrMetrics.pendingProbations.map((prb) => (
                    <div
                      key={prb.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-background p-3.5 hover:border-primary/40 transition-colors"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[11px] font-bold text-foreground">{prb.evaluation_number}</span>
                          <Badge variant="outline" className="bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30 text-[10px]">
                            Probation Review
                          </Badge>
                          <span className="text-[11px] text-muted-foreground">
                            Rec: {prb.section_3_supervisor_evaluation.recommendation}
                          </span>
                        </div>
                        <p className="text-xs font-semibold text-foreground">
                          {prb.employee_name} — <span className="font-normal text-muted-foreground">{prb.job_title} ({prb.department})</span>
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Button size="sm" variant="outline" onClick={() => handleApproveProbation(prb)} className="h-7 text-xs gap-1 text-emerald-600 border-emerald-500/30 hover:bg-emerald-500/10">
                          <Check className="h-3.5 w-3.5" /> Confirm
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => handleRejectProbation(prb)} className="h-7 text-xs gap-1 text-amber-600 border-amber-500/30 hover:bg-amber-500/10">
                          <Clock className="h-3.5 w-3.5" /> Extend
                        </Button>
                        <Button size="sm" variant="ghost" asChild className="h-7 px-2 text-xs">
                          <Link to={`/hr/probation/${prb.id}/print`} title="Print Form">
                            <Printer className="h-3.5 w-3.5" />
                          </Link>
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Department Headcount & Quick Actions */}
            <div className="space-y-4">
              <div className="rounded-xl border bg-card p-5 space-y-3 shadow-sm">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                    <BarChart3 className="h-4 w-4 text-primary" /> Workforce by Department
                  </h3>
                  <Button variant="ghost" size="sm" onClick={() => handleTabChange("employees")} className="h-7 text-xs text-primary">
                    View All
                  </Button>
                </div>

                {hrMetrics.departmentBreakdown.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-4 text-center">
                    No employees registered yet.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {hrMetrics.departmentBreakdown.map((dept) => (
                      <div key={dept.department} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-foreground truncate max-w-[180px]">{dept.department}</span>
                          <span className="font-mono text-muted-foreground">{dept.count} ({dept.pct}%)</span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                          <div className="h-full bg-primary rounded-full transition-all" style={{ width: `${dept.pct}%` }} />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Statutory Leave Utilization */}
              <div className="rounded-xl border bg-card p-5 space-y-3 shadow-sm">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                    <FileSpreadsheet className="h-4 w-4 text-blue-600 dark:text-blue-400" /> Leave Utilization
                  </h3>
                  <Button variant="ghost" size="sm" onClick={() => handleTabChange("leave")} className="h-7 text-xs text-primary">
                    Open Matrix
                  </Button>
                </div>
                <div className="space-y-2 text-xs">
                  {[
                    {
                      label: "Annual Leave",
                      taken: hrMetrics.leaveTotals.annualTaken,
                      due: hrMetrics.leaveTotals.annualDue,
                      color: "bg-blue-500",
                    },
                    {
                      label: "Compassionate",
                      taken: hrMetrics.leaveTotals.compassionateTaken,
                      due: hrMetrics.leaveTotals.compassionateDue,
                      color: "bg-amber-500",
                    },
                    {
                      label: "Sick Leave",
                      taken: hrMetrics.leaveTotals.sickTaken,
                      due: hrMetrics.leaveTotals.sickDue,
                      color: "bg-rose-500",
                    },
                  ].map((item) => {
                    const pct = item.due > 0 ? Math.min(100, Math.round((item.taken / item.due) * 100)) : 0;
                    return (
                      <div key={item.label} className="space-y-1">
                        <div className="flex justify-between">
                          <span className="text-muted-foreground">{item.label}</span>
                          <span className="font-mono font-medium text-foreground">
                            {item.taken} / {item.due} days
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                          <div className={`h-full ${item.color} rounded-full`} style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Quick Workflows */}
              <div className="rounded-xl border bg-card p-5 space-y-2.5 shadow-sm">
                <h3 className="text-sm font-bold text-foreground">Quick HR Workflows</h3>
                <div className="grid grid-cols-2 gap-2">
                  <Button variant="outline" size="sm" onClick={openNewEmployee} className="justify-start gap-1.5 text-xs h-8">
                    <UserPlus className="h-3.5 w-3.5 text-primary" /> Add Staff
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => handleTabChange("leave-applications")} className="justify-start gap-1.5 text-xs h-8">
                    <FileText className="h-3.5 w-3.5 text-blue-600" /> Leave Form
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => handleTabChange("probation")} className="justify-start gap-1.5 text-xs h-8">
                    <Clock className="h-3.5 w-3.5 text-amber-600" /> Probation
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => handleTabChange("loans")} className="justify-start gap-1.5 text-xs h-8">
                    <DollarSign className="h-3.5 w-3.5 text-purple-600" /> Staff Loan
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </TabsContent>

        {/* ------------------------------------------------------------- */}
        {/* TAB 1: EMPLOYEES & STAFF MASTER REGISTER                      */}
        {/* ------------------------------------------------------------- */}
        <TabsContent value="employees" className="space-y-4">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-card p-3 rounded-xl border">
            <div className="relative w-full sm:w-72">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search staff by name, ID, role or phone..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-9 h-9 text-xs"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <Button
                type="button"
                variant="outline"
                size="sm"
                asChild
                className="h-9 gap-1.5 text-xs border-primary/30 text-primary hover:bg-primary/5"
                title="Commercial fleet drivers are managed separately in Driver Management"
              >
                <Link to="/fleet/drivers">
                  <Truck className="h-3.5 w-3.5" />
                  Driver Management
                </Link>
              </Button>

              <Select value={employmentTypeFilter} onValueChange={setEmploymentTypeFilter}>
                <SelectTrigger className="h-9 text-xs w-[160px]">
                  <SelectValue placeholder="Employment Type" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Contract Types</SelectItem>
                  <SelectItem value="permanent">Permanent</SelectItem>
                  <SelectItem value="probation">Probation</SelectItem>
                  <SelectItem value="three_year_contract">3 Year Contract</SelectItem>
                  <SelectItem value="renew_contract">Renew Contract</SelectItem>
                  <SelectItem value="casual">Casual / Daily</SelectItem>
                </SelectContent>
              </Select>

              <Select value={deptFilter} onValueChange={setDeptFilter}>
                <SelectTrigger className="h-9 text-xs w-[180px]">
                  <SelectValue placeholder="Department" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Departments</SelectItem>
                  {DEPARTMENTS.map((d) => (
                    <SelectItem key={d} value={d}>{d}</SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="h-9 text-xs w-[140px]">
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Statuses</SelectItem>
                  <SelectItem value="active">Active</SelectItem>
                  <SelectItem value="probation">Probation</SelectItem>
                  <SelectItem value="on_leave">On Leave</SelectItem>
                  <SelectItem value="suspended">Suspended</SelectItem>
                  <SelectItem value="terminated">Terminated</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="rounded-xl border bg-card overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-muted/60 text-muted-foreground uppercase text-[11px] font-semibold border-b">
                  <tr>
                    <th className="py-3.5 px-4">Employee ID</th>
                    <th className="py-3.5 px-4">Full Name &amp; Contact</th>
                    <th className="py-3.5 px-4">Department &amp; Job Title</th>
                    <th className="py-3.5 px-4">Status</th>
                    <th className="py-3.5 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredEmployees.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-12 px-4 text-center">
                        <div className="mx-auto max-w-sm space-y-2">
                          <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
                            <Users className="h-5 w-5" />
                          </div>
                          <p className="text-sm font-semibold text-foreground">
                            {employees.length === 0 ? "No staff registered yet" : "No matching employees found"}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {employees.length === 0
                              ? "Register your permanent & office staff with residential addresses and dual Next-of-Kin contacts. Commercial drivers are managed in Driver Management."
                              : "Try clearing or adjusting your search and filters."}
                          </p>
                          <div className="pt-2">
                            {employees.length === 0 ? (
                              <Button size="sm" onClick={openNewEmployee} className="gap-1.5">
                                <UserPlus className="h-3.5 w-3.5" /> Register First Employee
                              </Button>
                            ) : (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                  setSearch("");
                                  setDeptFilter("all");
                                  setStatusFilter("all");
                                  setEmploymentTypeFilter("all");
                                }}
                              >
                                Clear Filters
                              </Button>
                            )}
                          </div>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    filteredEmployees.map((emp) => (
                    <tr
                      key={emp.id}
                      onClick={() => setViewEmployee(emp)}
                      className="hover:bg-muted/40 cursor-pointer transition-colors group"
                    >
                      <td className="py-3.5 px-4 font-mono font-bold text-foreground">
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-muted/70 text-xs text-foreground border border-border/50">
                          {emp.employee_id}
                        </span>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-bold text-foreground text-sm flex items-center gap-2.5">
                          <div className="h-9 w-9 rounded-full bg-primary/10 text-primary font-bold text-xs flex items-center justify-center shrink-0 border border-primary/20">
                            {initials(emp.full_name)}
                          </div>
                          <div>
                            <span className="group-hover:text-primary transition-colors block">
                              {emp.full_name}
                            </span>
                            <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[11px] font-normal text-muted-foreground">
                              <span>{emp.phone}</span>
                              <span
                                className={
                                  emp.employment_type === "renew_contract"
                                    ? "inline-flex items-center text-[10px] font-semibold text-amber-700 dark:text-amber-300 bg-amber-500/15 px-1.5 py-0.2 rounded"
                                    : normalizeEmploymentType(emp.employment_type) === "three_year_contract"
                                    ? "inline-flex items-center text-[10px] font-semibold text-blue-700 dark:text-blue-300 bg-blue-500/15 px-1.5 py-0.2 rounded"
                                    : "inline-flex items-center text-[10px] font-medium text-muted-foreground bg-muted px-1.5 py-0.2 rounded"
                                }
                              >
                                {formatEmploymentType(emp.employment_type)}
                              </span>
                              {emp.next_of_kin_2?.name && (
                                <span className="inline-flex items-center text-[10px] font-medium text-primary bg-primary/10 px-1.5 py-0.2 rounded">
                                  Dual NOK
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-foreground">{emp.designation}</div>
                        <div className="text-[11px] text-muted-foreground">
                          {emp.department} • {emp.location || "Dar-es-salaam"}
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        <Badge
                          variant="outline"
                          className={
                            emp.status === "active"
                              ? "bg-primary/10 text-primary border-primary/20 capitalize font-medium"
                              : emp.status === "probation"
                              ? "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30 capitalize font-medium"
                              : emp.status === "on_leave"
                              ? "bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/30 capitalize font-medium"
                              : "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30 capitalize font-medium"
                          }
                        >
                          {String(emp?.status || "active").replace(/_/g, " ")}
                        </Badge>
                      </td>
                      <td className="py-3.5 px-4 text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-1.5">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setViewEmployee(emp)}
                            className="h-8 gap-1.5 text-xs font-semibold hover:border-primary hover:text-primary shadow-2xs"
                          >
                            <Eye className="h-3.5 w-3.5 text-primary" />
                            <span>Full Information</span>
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            asChild
                            title="Print employee profile dossier"
                            className="h-8 gap-1.5 text-xs font-semibold shadow-2xs"
                          >
                            <Link to={`/hr/employees/${emp.id}/print`}>
                              <Printer className="h-3.5 w-3.5" />
                              <span className="hidden xl:inline">Print</span>
                            </Link>
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => openEditEmployee(emp)}
                            title="Edit Profile"
                            className="h-8 w-8 p-0"
                          >
                            <Pencil className="h-4 w-4 text-muted-foreground hover:text-primary" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setDeleteTarget(emp)}
                            title="Delete"
                            className="h-8 w-8 p-0 text-destructive hover:bg-destructive/10"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  )))}
                </tbody>
              </table>
            </div>
          </div>
        </TabsContent>

        {/* ------------------------------------------------------------- */}
        {/* TAB 2: LEAVE TRACKING MATRIX (ELRA STATUTORY BALANCES)        */}
        {/* ------------------------------------------------------------- */}
        <TabsContent value="leave" className="space-y-4">
          <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-3 bg-card p-3 rounded-xl border">
            <div>
              <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                <FileSpreadsheet className="h-4 w-4 text-primary" /> Annual &amp; Statutory Leave Matrix ({filteredLeaveBalances.length})
              </h3>
              <p className="text-xs text-muted-foreground">
                Covers ALL Staff &amp; Drivers · Annual (28d) • Compassionate (7d) • Sick (126d) • Paternity (7d) • Maternity (84d)
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
              <div className="inline-flex items-center rounded-lg border border-border bg-muted/40 p-0.5 text-[11px]">
                {(
                  [
                    { id: "all", label: `All (${combinedLeaveBalances.length})` },
                    { id: "staff", label: `Staff (${combinedLeaveBalances.filter((b) => !b.is_driver).length})` },
                    { id: "drivers", label: `Drivers (${combinedLeaveBalances.filter((b) => b.is_driver).length})` },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setLeaveRoleFilter(opt.id)}
                    className={`px-2 py-1 rounded-md font-semibold transition-colors ${
                      leaveRoleFilter === opt.id
                        ? "bg-primary text-primary-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <div className="relative flex-1 sm:w-52">
                <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  placeholder="Filter staff or drivers..."
                  value={leaveSearch}
                  onChange={(e) => setLeaveSearch(e.target.value)}
                  className="pl-8 h-8 text-xs"
                />
              </div>
              <Button variant="outline" size="sm" onClick={handleExportLeaveMatrixCsv} className="gap-1.5 h-8 text-xs">
                <Download className="h-3.5 w-3.5" /> Export CSV
              </Button>
              <Button size="sm" onClick={() => window.print()} className="gap-1.5 h-8 text-xs">
                <Printer className="h-3.5 w-3.5" /> Print Roster
              </Button>
            </div>
          </div>

          <div className="rounded-xl border bg-card overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead className="text-[11px] font-bold uppercase tracking-wider text-foreground">
                  <tr className="border-b bg-muted/70">
                    <th className="py-2.5 px-3 border-r">S/N</th>
                    <th className="py-2.5 px-3 border-r min-w-[150px]">Employee Name</th>
                    <th className="py-2.5 px-3 border-r">Job Title</th>
                    <th className="py-2.5 px-3 border-r">Station</th>

                    {/* Annual Leave Header */}
                    <th className="py-2.5 px-3 bg-blue-500/10 text-blue-800 dark:text-blue-200 border-r text-center" colSpan={3}>
                      Annual (28d)
                    </th>

                    {/* Compassionate Leave Header */}
                    <th className="py-2.5 px-3 bg-amber-500/10 text-amber-800 dark:text-amber-200 border-r text-center" colSpan={3}>
                      Compassionate (7d)
                    </th>

                    {/* Sick Leave Header */}
                    <th className="py-2.5 px-3 bg-rose-500/10 text-rose-800 dark:text-rose-200 border-r text-center" colSpan={3}>
                      Sick (126d)
                    </th>

                    {/* Paternity / Maternity */}
                    <th className="py-2.5 px-3 bg-purple-500/10 text-purple-800 dark:text-purple-200 border-r text-center" colSpan={2}>
                      Parental Bal
                    </th>

                    <th className="py-2.5 px-3 text-right">Action</th>
                  </tr>
                  <tr className="border-b bg-muted/40 text-[10px] text-muted-foreground">
                    <th className="py-1 px-3 border-r">#</th>
                    <th className="py-1 px-3 border-r">NAME</th>
                    <th className="py-1 px-3 border-r">TITLE</th>
                    <th className="py-1 px-3 border-r">STATION</th>

                    <th className="py-1 px-2 text-center border-r bg-blue-500/5">DUE</th>
                    <th className="py-1 px-2 text-center border-r bg-blue-500/5 font-bold text-rose-600 dark:text-rose-400">TAKEN</th>
                    <th className="py-1 px-2 text-center border-r bg-blue-500/5 font-bold text-foreground">BAL</th>

                    <th className="py-1 px-2 text-center border-r bg-amber-500/5">DUE</th>
                    <th className="py-1 px-2 text-center border-r bg-amber-500/5 font-bold text-rose-600 dark:text-rose-400">TAKEN</th>
                    <th className="py-1 px-2 text-center border-r bg-amber-500/5 font-bold text-foreground">BAL</th>

                    <th className="py-1 px-2 text-center border-r bg-rose-500/5">DUE</th>
                    <th className="py-1 px-2 text-center border-r bg-rose-500/5 font-bold text-rose-600 dark:text-rose-400">TAKEN</th>
                    <th className="py-1 px-2 text-center border-r bg-rose-500/5 font-bold text-foreground">BAL</th>

                    <th className="py-1 px-2 text-center border-r bg-purple-500/5">PAT</th>
                    <th className="py-1 px-2 text-center border-r bg-purple-500/5">MAT</th>

                    <th className="py-1 px-3 text-right">LOG</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredLeaveBalances.length === 0 ? (
                    <tr>
                      <td colSpan={16} className="py-10 text-center text-muted-foreground font-sans">
                        {leaveBalances.length === 0
                          ? "No registered staff records found. Add employees in the Employee Register to automatically track statutory leave balances."
                          : "No employees match your leave matrix search."}
                      </td>
                    </tr>
                  ) : (
                    filteredLeaveBalances.map((b, idx) => (
                    <tr key={b.id} className="hover:bg-muted/30 font-mono">
                      <td className="py-2.5 px-3 border-r text-muted-foreground font-sans">{idx + 1}</td>
                      <td className="py-2.5 px-3 border-r font-sans font-bold text-foreground">
                        <div className="flex items-center gap-1.5">
                          <span>{b.employee_name}</span>
                          {b.is_driver && (
                            <Badge variant="outline" className="text-[9px] px-1.5 py-0 bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/30">
                              Driver
                            </Badge>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 border-r font-sans text-muted-foreground">{b.job_name}</td>
                      <td className="py-2.5 px-3 border-r font-sans text-muted-foreground">{b.location_name}</td>

                      {/* Annual */}
                      <td className="py-2.5 px-2 text-center border-r">{b.annual_due}</td>
                      <td className="py-2.5 px-2 text-center border-r text-rose-600 dark:text-rose-400 font-bold">
                        {b.annual_taken > 0 ? b.annual_taken : "—"}
                      </td>
                      <td className="py-2.5 px-2 text-center border-r font-bold text-foreground">
                        {b.annual_balance}
                      </td>

                      {/* Compassionate */}
                      <td className="py-2.5 px-2 text-center border-r">{b.compassionate_due}</td>
                      <td className="py-2.5 px-2 text-center border-r text-rose-600 dark:text-rose-400 font-bold">
                        {b.compassionate_taken > 0 ? b.compassionate_taken : "—"}
                      </td>
                      <td className="py-2.5 px-2 text-center border-r font-bold text-foreground">
                        {b.compassionate_balance}
                      </td>

                      {/* Sick Leave */}
                      <td className="py-2.5 px-2 text-center border-r">{b.sick_due}</td>
                      <td className="py-2.5 px-2 text-center border-r text-rose-600 dark:text-rose-400 font-bold">
                        {b.sick_taken > 0 ? b.sick_taken : "—"}
                      </td>
                      <td className="py-2.5 px-2 text-center border-r font-bold text-foreground">
                        {b.sick_balance}
                      </td>

                      {/* Paternity / Maternity */}
                      <td className="py-2.5 px-2 text-center border-r text-muted-foreground">
                        {b.paternity_balance ?? 7}
                      </td>
                      <td className="py-2.5 px-2 text-center border-r text-muted-foreground">
                        {b.maternity_balance ?? 84}
                      </td>

                      <td className="py-2.5 px-3 text-right font-sans">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setSelectedBalanceForLog(b);
                            setLeaveLogModalOpen(true);
                          }}
                          className="h-7 text-xs text-primary"
                        >
                          + Log Days
                        </Button>
                      </td>
                    </tr>
                  )))}
                </tbody>
              </table>
            </div>
          </div>
        </TabsContent>

        {/* ------------------------------------------------------------- */}
        {/* TAB 3: LEAVE APPLICATIONS (WORKFLOW & PRINTABLE FORM)         */}
        {/* ------------------------------------------------------------- */}
        <TabsContent value="leave-applications" className="space-y-4">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-card p-3 rounded-xl border">
            <div>
              <h3 className="text-sm font-bold text-foreground">Staff Leave Application Forms</h3>
              <p className="text-xs text-muted-foreground">Formal employee leave requisitions with supervisor & HR sign-off</p>
            </div>
            <Button
              onClick={() => {
                const first = allPersonnel[0];
                if (first) {
                  setLeaveAppForm({
                    employee_id: first.employee_id,
                    employee_name: first.full_name,
                    department: first.department,
                    designation: first.designation,
                    leave_type: "Annual leave",
                    start_date: new Date().toISOString().slice(0, 10),
                    end_date: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
                    number_of_days: 14,
                    reason_for_leave: "",
                    phone_number: first.phone || "",
                    email_address: first.email || "",
                    emergency_contact_name: first.next_of_kin_1?.name || "",
                    emergency_contact_phone: first.next_of_kin_1?.phone || "",
                  });
                } else {
                  setLeaveAppForm({
                    employee_id: "",
                    employee_name: "",
                    department: "Fleet Operations",
                    designation: "Heavy Commercial Driver",
                    leave_type: "Annual leave",
                    start_date: new Date().toISOString().slice(0, 10),
                    end_date: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
                    number_of_days: 14,
                    reason_for_leave: "",
                    phone_number: "+255 ",
                    email_address: "",
                    emergency_contact_name: "",
                    emergency_contact_phone: "",
                  });
                }
                setLeaveAppModalOpen(true);
              }}
              className="gap-2 cursor-pointer"
            >
              <Plus className="h-4 w-4" /> New Leave Application
            </Button>
          </div>

          {leaveApplications.length === 0 ? (
            <div className="rounded-xl border border-dashed bg-card p-10 text-center space-y-2">
              <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
                <FileText className="h-5 w-5" />
              </div>
              <p className="text-sm font-semibold text-foreground">No leave applications submitted</p>
              <p className="text-xs text-muted-foreground max-w-md mx-auto">
                Create a formal employee leave application to track supervisor approval, HR verification, and automatic statutory balance deduction.
              </p>
            </div>
          ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {leaveApplications.map((app) => (
              <div key={app.id} className="rounded-xl border bg-card p-4 space-y-3 shadow-sm hover:border-primary/30 hover:shadow-xs transition-all">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-bold text-foreground">{app.application_number}</span>
                  <Badge
                    variant="outline"
                    className={
                      app.status === "approved"
                        ? "bg-primary/10 text-primary border-primary/20"
                        : app.status === "rejected"
                        ? "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30"
                        : "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30"
                    }
                  >
                    {app.status === "approved" ? "Approved" : app.status === "rejected" ? "Rejected" : app.status === "pending_supervisor" ? "Pending Supervisor" : "Pending HR"}
                  </Badge>
                </div>

                <div>
                  <h4 className="text-sm font-bold text-foreground">{app.employee_name}</h4>
                  <div className="text-xs text-muted-foreground">{app.designation} • {app.department}</div>
                </div>

                <div className="space-y-1 text-xs bg-muted/30 p-2.5 rounded-lg">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Type:</span>
                    <strong className="text-foreground">{app.leave_type}</strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Duration:</span>
                    <span className="font-bold text-primary">{app.number_of_days} Days</span>
                  </div>
                  <div className="flex justify-between text-[11px]">
                    <span className="text-muted-foreground">Dates:</span>
                    <span>{formatDate(app.start_date)} to {formatDate(app.end_date)}</span>
                  </div>
                  <div className="pt-1 text-[11px] text-muted-foreground truncate">
                    <strong>Reason:</strong> {app.reason_for_leave}
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2 border-t">
                  {app.status !== "approved" && app.status !== "rejected" ? (
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleApproveLeave(app)}
                        className="gap-1.5 text-xs text-primary border-primary/30 hover:bg-primary/10"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" /> Approve &amp; Deduct
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleRejectLeave(app)}
                        className="gap-1.5 text-xs text-rose-600 dark:text-rose-400 border-rose-500/30 hover:bg-rose-500/10"
                      >
                        <X className="h-3.5 w-3.5" /> Reject
                      </Button>
                    </div>
                  ) : app.status === "approved" ? (
                    <span className="text-xs text-primary font-semibold flex items-center gap-1">
                      <CheckCircle2 className="h-3.5 w-3.5" /> Authorized
                    </span>
                  ) : (
                    <span className="text-xs text-rose-600 dark:text-rose-400 font-semibold flex items-center gap-1">
                      <X className="h-3.5 w-3.5" /> Rejected
                    </span>
                  )}

                  <Button size="sm" variant="ghost" asChild className="gap-1.5 text-xs">
                    <Link to={`/hr/leave/${app.id}/print`}>
                      <Printer className="h-3.5 w-3.5" /> Print Form
                    </Link>
                  </Button>
                </div>
              </div>
            ))}
          </div>
          )}
        </TabsContent>

        {/* ------------------------------------------------------------- */}
        {/* TAB 4: PROBATION EVALUATIONS (5-SECTION FORM)                 */}
        {/* ------------------------------------------------------------- */}
        <TabsContent value="probation" className="space-y-4">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-card p-3 rounded-xl border">
            <div>
              <h3 className="text-sm font-bold text-foreground">Probationary Period Evaluation Forms (Staff &amp; Drivers)</h3>
              <p className="text-xs text-muted-foreground">
                5-Section statutory assessment covering all HR Staff and Fleet Drivers ({allPersonnel.length} total personnel · {probationPersonnel.length} currently under probation)
              </p>
            </div>
            <Button
              onClick={() => {
                const probationer = probationPersonnel[0] || allPersonnel[0];
                if (probationer) {
                  setProbationForm((prev) => ({
                    ...prev,
                    employee_id: probationer.employee_id,
                    employee_name: probationer.full_name,
                    job_title: probationer.designation,
                    department: probationer.department,
                    probation_start_date: probationer.date_of_joining || prev.probation_start_date,
                    probation_end_date: probationer.probation_end_date || prev.probation_end_date,
                  }));
                }
                setProbationModalOpen(true);
              }}
              className="gap-2 cursor-pointer"
            >
              <Plus className="h-4 w-4" /> Complete Evaluation Form
            </Button>
          </div>

          {/* Active Probation Roster — All Staff & Drivers */}
          {allPersonnel.length > 0 && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/[0.04] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                    <Clock className="h-3.5 w-3.5" />
                    Staff &amp; Drivers Probation Tracker ({probationPersonnel.length} Under Probation · {allPersonnel.length} Total Eligible)
                  </h4>
                  <p className="text-[11px] text-muted-foreground">
                    Click &quot;Evaluate&quot; next to any staff member or driver to launch their pre-filled 5-section probation form.
                  </p>
                </div>
                <div className="relative w-full sm:w-56">
                  <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
                  <Input
                    value={probationSearch}
                    onChange={(e) => setProbationSearch(e.target.value)}
                    placeholder="Search staff or driver..."
                    className="pl-8 h-8 text-xs bg-background"
                  />
                </div>
              </div>

              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 max-h-56 overflow-y-auto pr-1">
                {(probationSearch.trim()
                  ? allPersonnel.filter((p) => {
                      const q = probationSearch.trim().toLowerCase();
                      return (
                        String(p.full_name || "").toLowerCase().includes(q) ||
                        String(p.employee_id || "").toLowerCase().includes(q) ||
                        String(p.designation || "").toLowerCase().includes(q) ||
                        String(p.department || "").toLowerCase().includes(q)
                      );
                    })
                  : probationPersonnel.length > 0
                  ? probationPersonnel
                  : allPersonnel.slice(0, 12)
                ).map((person) => {
                  const isUnderProb =
                    person.employment_type === "probation" || person.status === "probation";
                  return (
                    <div
                      key={person.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-bold text-foreground truncate">{person.full_name}</span>
                          <Badge
                            variant="outline"
                            className={`text-[9px] px-1 py-0 shrink-0 ${
                              person.is_driver
                                ? "bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/30"
                                : "bg-primary/10 text-primary border-primary/20"
                            }`}
                          >
                            {person.is_driver ? "Driver" : "Staff"}
                          </Badge>
                        </div>
                        <div className="text-[10.5px] text-muted-foreground truncate">
                          {person.employee_id} · {person.designation}
                          {isUnderProb ? " · On Probation" : ""}
                        </div>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 text-[11px] shrink-0"
                        onClick={() => {
                          setProbationForm((prev) => ({
                            ...prev,
                            employee_id: person.employee_id,
                            employee_name: person.full_name,
                            job_title: person.designation,
                            department: person.department || (person.is_driver ? "Fleet Operations" : "Workshop & Engineering"),
                            probation_start_date: person.date_of_joining || prev.probation_start_date,
                            probation_end_date: person.probation_end_date || prev.probation_end_date,
                          }));
                          setProbationModalOpen(true);
                        }}
                      >
                        Evaluate
                      </Button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {probations.length === 0 ? (
            <div className="rounded-xl border border-dashed bg-card p-10 text-center space-y-2">
              <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
                <Clock className="h-5 w-5" />
              </div>
              <p className="text-sm font-semibold text-foreground">No probation evaluations recorded</p>
              <p className="text-xs text-muted-foreground max-w-md mx-auto">
                Complete a 5-section probation assessment to confirm permanent appointment, extend probation, and generate a printable HR dossier.
              </p>
            </div>
          ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {probations.map((prb) => (
              <div key={prb.id} className="rounded-xl border bg-card p-4 space-y-3 shadow-sm hover:border-primary/30 hover:shadow-xs transition-all">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-bold text-foreground">{prb.evaluation_number}</span>
                  <Badge
                    variant="outline"
                    className={
                      prb.status === "confirmed_permanent"
                        ? "bg-primary/10 text-primary border-primary/20"
                        : prb.status === "probation_extended"
                        ? "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30"
                        : prb.status === "contract_terminated"
                        ? "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30"
                        : "bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/30"
                    }
                  >
                    {prb.status === "confirmed_permanent"
                      ? "Appointment Confirmed (Permanent)"
                      : prb.status === "probation_extended"
                      ? "Probation Extended"
                      : prb.status === "contract_terminated"
                      ? "Contract Terminated"
                      : "Under Evaluation"}
                  </Badge>
                </div>

                <div>
                  <h4 className="text-base font-bold text-foreground">{prb.employee_name}</h4>
                  <div className="text-xs text-muted-foreground">{prb.job_title} • {prb.department}</div>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs bg-muted/20 p-2.5 rounded-lg border">
                  <div>
                    <span className="text-muted-foreground">Start:</span>{" "}
                    <strong>{formatDate(prb.probation_start_date)}</strong>
                  </div>
                  <div>
                    <span className="text-muted-foreground">End:</span>{" "}
                    <strong>{formatDate(prb.probation_end_date)}</strong>
                  </div>
                  <div className="col-span-2 pt-1 border-t">
                    <span className="text-muted-foreground">Supervisor Rec:</span>{" "}
                    <strong className="text-primary">{prb.section_3_supervisor_evaluation.recommendation}</strong>
                  </div>
                  {prb.operations_manager_review?.comments && (
                    <div className="col-span-2 pt-1 border-t">
                      <span className="text-muted-foreground">Ops Manager Comment:</span>{" "}
                      <span className="text-foreground">{prb.operations_manager_review.comments}</span>
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between pt-2 border-t">
                  <span className="text-[11px] text-muted-foreground">
                    CEO Decision: <strong className="text-foreground">{prb.section_5_ceo_approval.final_decision}</strong>
                  </span>
                  <Button size="sm" variant="outline" asChild className="gap-1.5 text-xs">
                    <Link to={`/hr/probation/${prb.id}/print`}>
                      <Printer className="h-3.5 w-3.5" /> Print 5-Section Form
                    </Link>
                  </Button>
                </div>
              </div>
            ))}
          </div>
          )}
        </TabsContent>

        {/* ------------------------------------------------------------- */}
        {/* TAB 5: STAFF LOANS & SALARY ADVANCES                          */}
        {/* ------------------------------------------------------------- */}
        <TabsContent value="loans" className="space-y-4">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-card p-3 rounded-xl border">
            <div>
              <h3 className="text-sm font-bold text-foreground">Staff Loan &amp; Salary Advance Applications</h3>
              <p className="text-xs text-muted-foreground">
                Formal company salary advances with irrevocable monthly payroll deduction authorization
              </p>
            </div>
            <Button
              onClick={() => {
                const first = allPersonnel[0];
                if (first) {
                  setLoanForm({
                    employee_id: first.employee_id,
                    employee_name: first.full_name,
                    department: first.department,
                    designation: first.designation,
                    basic_salary_tzs: first.base_salary_tzs,
                    loan_amount_tzs: 500000,
                    purpose_of_loan: "",
                    repayment_period_months: 3,
                    monthly_deduction_tzs: Math.round(500000 / 3),
                    payment_disbursement_channel: "mpesa",
                    bank_or_mobile_account: first.mobile_money_no || first.phone,
                  });
                } else {
                  setLoanForm({
                    employee_id: "",
                    employee_name: "",
                    department: "Fleet Operations",
                    designation: "Heavy Commercial Driver",
                    basic_salary_tzs: 850000,
                    loan_amount_tzs: 500000,
                    purpose_of_loan: "",
                    repayment_period_months: 3,
                    monthly_deduction_tzs: Math.round(500000 / 3),
                    payment_disbursement_channel: "mpesa",
                    bank_or_mobile_account: "+255 ",
                  });
                }
                setLoanModalOpen(true);
              }}
              className="gap-2 cursor-pointer"
            >
              <Plus className="h-4 w-4" /> New Loan Application
            </Button>
          </div>

          {loans.length === 0 ? (
            <div className="rounded-xl border border-dashed bg-card p-10 text-center space-y-2">
              <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
                <DollarSign className="h-5 w-5" />
              </div>
              <p className="text-sm font-semibold text-foreground">No staff loans or advances recorded</p>
              <p className="text-xs text-muted-foreground max-w-md mx-auto">
                Issue staff loans or salary advances with automated monthly payroll deduction tracking and printable authorization agreements.
              </p>
            </div>
          ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {loans.map((ln) => {
              const repaidPct =
                ln.loan_amount_tzs > 0
                  ? Math.min(100, Math.round(((ln.amount_repaid_tzs || 0) / ln.loan_amount_tzs) * 100))
                  : 0;
              return (
              <div key={ln.id} className="rounded-xl border bg-card p-4 space-y-3 shadow-sm hover:border-primary/30 hover:shadow-xs transition-all">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-bold text-foreground">{ln.loan_reference}</span>
                  <Badge
                    variant="outline"
                    className={
                      ln.status === "approved_active"
                        ? "bg-primary/10 text-primary border-primary/20"
                        : ln.status === "fully_repaid"
                        ? "bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/30"
                        : ln.status === "rejected"
                        ? "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30"
                        : "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30"
                    }
                  >
                    {ln.status === "approved_active"
                      ? "Active Payroll Deduction"
                      : ln.status === "fully_repaid"
                      ? "Fully Repaid"
                      : ln.status === "rejected"
                      ? "Rejected"
                      : "Pending Approval"}
                  </Badge>
                </div>

                <div>
                  <h4 className="text-base font-bold text-foreground">{ln.employee_name}</h4>
                  <div className="text-xs text-muted-foreground">{ln.designation} • {ln.department}</div>
                </div>

                <div className="space-y-1.5 text-xs bg-muted/20 p-2.5 rounded-lg border">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Loan Amount:</span>
                    <strong className="text-foreground">{formatMoney(ln.loan_amount_tzs)}</strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Monthly Deduction:</span>
                    <strong className="text-primary">{formatMoney(ln.monthly_deduction_tzs)} / mo</strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Remaining Balance:</span>
                    <strong className={ln.remaining_balance_tzs === 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}>
                      {formatMoney(ln.remaining_balance_tzs)}
                    </strong>
                  </div>
                  <div className="pt-1">
                    <div className="flex justify-between text-[10px] text-muted-foreground mb-1">
                      <span>Repayment Progress</span>
                      <span>{repaidPct}%</span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                      <div
                        className="h-full bg-primary transition-all"
                        style={{ width: `${repaidPct}%` }}
                      />
                    </div>
                  </div>
                  <div className="pt-1 text-[11px] text-muted-foreground truncate">
                    <strong>Purpose:</strong> {ln.purpose_of_loan}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t">
                  {ln.status === "pending_approval" ? (
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleApproveLoan(ln)}
                        className="gap-1 text-xs text-primary border-primary/30 hover:bg-primary/10"
                      >
                        <Check className="h-3.5 w-3.5" /> Approve
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleRejectLoan(ln)}
                        className="gap-1 text-xs text-rose-600 dark:text-rose-400 border-rose-500/30 hover:bg-rose-500/10"
                      >
                        <X className="h-3.5 w-3.5" /> Reject
                      </Button>
                    </div>
                  ) : ln.status === "approved_active" && ln.remaining_balance_tzs > 0 ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setRepayLoanTarget(ln);
                        setRepayAmount(Math.min(ln.monthly_deduction_tzs || ln.remaining_balance_tzs, ln.remaining_balance_tzs));
                      }}
                      className="gap-1 text-xs text-primary border-primary/30 hover:bg-primary/10"
                    >
                      <CreditCard className="h-3.5 w-3.5" /> Record Payment
                    </Button>
                  ) : (
                    <span className="text-[11px] text-muted-foreground">
                      Term: <strong>{ln.repayment_period_months} Months</strong>
                    </span>
                  )}
                  <Button size="sm" variant="outline" asChild className="gap-1.5 text-xs">
                    <Link to={`/hr/loans/${ln.id}/print`}>
                      <Printer className="h-3.5 w-3.5" /> Print Form
                    </Link>
                  </Button>
                </div>
              </div>
              );
            })}
          </div>
          )}
        </TabsContent>
      </Tabs>

      {/* ------------------------------------------------------------- */}
      {/* MODAL 1: REGISTER / EDIT EMPLOYEE                             */}
      {/* ------------------------------------------------------------- */}
      <Dialog open={employeeModalOpen} onOpenChange={setEmployeeModalOpen}>
        <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <UserPlus className="h-5 w-5 text-primary" />
              {editingEmployee ? "Edit Employee Profile" : "Register Employee (Dual Next-of-Kin)"}
            </DialogTitle>
            <DialogDescription>
              Complete staff record with residential address and two next-of-kin contacts for HR & emergency filing.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmitEmployee} className="space-y-4 pt-2">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <Label className="text-xs">Employee ID *</Label>
                  <button
                    type="button"
                    onClick={() =>
                      setEmployeeForm((prev) => ({
                        ...prev,
                        employee_id: generateStaffNumber(
                          employees.map((e) => e.employee_id),
                          prev.date_of_joining,
                          "LW",
                        ),
                      }))
                    }
                    className="text-[10px] text-primary hover:underline font-semibold cursor-pointer"
                  >
                    Auto-Gen
                  </button>
                </div>
                <Input
                  value={employeeForm.employee_id}
                  onChange={(e) => setEmployeeForm({ ...employeeForm, employee_id: e.target.value.toUpperCase() })}
                  placeholder="e.g. LW/2026/00008"
                  className="h-9 text-xs font-mono font-bold"
                  required
                />
                <p className="text-[10px] text-muted-foreground">Format: LW/YYYY/00001 (YYYY = year started working)</p>
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Full Name *</Label>
                <Input
                  value={employeeForm.full_name}
                  onChange={(e) => setEmployeeForm({ ...employeeForm, full_name: e.target.value })}
                  placeholder="e.g. Emmanuel Baraka Mwita"
                  className="h-9 text-xs"
                  required
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Department *</Label>
                <Select
                  value={employeeForm.department}
                  onValueChange={(v) => setEmployeeForm({ ...employeeForm, department: v })}
                >
                  <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {DEPARTMENTS.map((d) => (
                      <SelectItem key={d} value={d}>{d}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Job Title / Designation *</Label>
                <Input
                  value={employeeForm.designation}
                  onChange={(e) => setEmployeeForm({ ...employeeForm, designation: e.target.value })}
                  placeholder="e.g. Heavy Commercial Driver / Mechanic"
                  className="h-9 text-xs"
                  required
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Phone Number *</Label>
                <Input
                  value={employeeForm.phone}
                  onChange={(e) => setEmployeeForm({ ...employeeForm, phone: e.target.value })}
                  placeholder="e.g. +255 754 112 334"
                  className="h-9 text-xs"
                  required
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Email Address</Label>
                <Input
                  value={employeeForm.email}
                  onChange={(e) => setEmployeeForm({ ...employeeForm, email: e.target.value })}
                  placeholder="staff@logistixware.co.tz"
                  className="h-9 text-xs"
                />
              </div>

              <div className="space-y-1 sm:col-span-2">
                <Label className="text-xs font-bold text-primary">
                  Residential / Permanent Physical Address *
                </Label>
                <Input
                  value={employeeForm.residential_address}
                  onChange={(e) => setEmployeeForm({ ...employeeForm, residential_address: e.target.value })}
                  placeholder="e.g. Mbagala Kuu, Plot 14, Dar es Salaam"
                  className="h-9 text-xs"
                  required
                />
                <p className="text-[10px] text-muted-foreground">Permanent address, street, house number or home village for HR dossier</p>
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Employment Type</Label>
                <Select
                  value={employeeForm.employment_type}
                  onValueChange={(v: any) => setEmployeeForm({ ...employeeForm, employment_type: v })}
                >
                  <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="permanent">Permanent Appointment</SelectItem>
                    <SelectItem value="probation">Probation (3 Months)</SelectItem>
                    <SelectItem value="three_year_contract">3 Year Contract</SelectItem>
                    <SelectItem value="renew_contract">Renew Contract</SelectItem>
                    <SelectItem value="casual">Casual / Daily</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Employment Status</Label>
                <Select
                  value={employeeForm.status}
                  onValueChange={(v: any) => setEmployeeForm({ ...employeeForm, status: v })}
                >
                  <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="active">Active</SelectItem>
                    <SelectItem value="probation">Probation</SelectItem>
                    <SelectItem value="on_leave">On Leave</SelectItem>
                    <SelectItem value="suspended">Suspended</SelectItem>
                    <SelectItem value="terminated">Terminated</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Duty Station / Location</Label>
                <Input
                  value={employeeForm.location}
                  onChange={(e) => setEmployeeForm({ ...employeeForm, location: e.target.value })}
                  placeholder="e.g. Dar-es-salaam / Tunduma / Mwanza"
                  className="h-9 text-xs"
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Date of Joining (Start Working Year)</Label>
                <Input
                  type="date"
                  value={employeeForm.date_of_joining}
                  onChange={(e) => {
                    const newDate = e.target.value;
                    setEmployeeForm((prev) => ({
                      ...prev,
                      date_of_joining: newDate,
                      employee_id: !editingEmployee
                        ? updateStaffNumberYear(prev.employee_id, newDate, "LW")
                        : prev.employee_id,
                    }));
                  }}
                  className="h-9 text-xs"
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs">National ID (NIDA)</Label>
                <Input
                  value={employeeForm.nida_number}
                  onChange={(e) => setEmployeeForm({ ...employeeForm, nida_number: e.target.value })}
                  placeholder="e.g. 19900101-14110-00001-20"
                  className="h-9 text-xs font-mono"
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Basic Monthly Salary (TZS)</Label>
                <Input
                  type="number"
                  value={employeeForm.base_salary_tzs}
                  onChange={(e) => setEmployeeForm({ ...employeeForm, base_salary_tzs: Number(e.target.value) })}
                  className="h-9 text-xs font-mono font-bold"
                />
              </div>
            </div>

            {/* Salary Disbursement Details */}
            <div className="rounded-xl border border-border bg-muted/20 p-3.5 space-y-3">
              <h4 className="text-xs font-bold uppercase text-foreground flex items-center gap-1.5">
                <Banknote className="h-4 w-4 text-primary" /> Compensation &amp; Payment Account
              </h4>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1">
                  <Label className="text-[11px]">Payment Method</Label>
                  <Select
                    value={employeeForm.payment_method}
                    onValueChange={(v: any) => setEmployeeForm({ ...employeeForm, payment_method: v })}
                  >
                    <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="bank">Bank Transfer</SelectItem>
                      <SelectItem value="mpesa">M-Pesa</SelectItem>
                      <SelectItem value="airtel_money">Airtel Money</SelectItem>
                      <SelectItem value="cash">Cash</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {employeeForm.payment_method === "bank" ? (
                  <>
                    <div className="space-y-1">
                      <Label className="text-[11px]">Bank Name</Label>
                      <Input
                        value={employeeForm.bank_name}
                        onChange={(e) => setEmployeeForm({ ...employeeForm, bank_name: e.target.value })}
                        placeholder="e.g. CRDB Bank / NMB"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px]">Bank Account No</Label>
                      <Input
                        value={employeeForm.bank_account_no}
                        onChange={(e) => setEmployeeForm({ ...employeeForm, bank_account_no: e.target.value })}
                        placeholder="Account number"
                        className="h-8 text-xs font-mono"
                      />
                    </div>
                  </>
                ) : employeeForm.payment_method !== "cash" ? (
                  <div className="space-y-1 sm:col-span-2">
                    <Label className="text-[11px]">Mobile Money Number</Label>
                    <Input
                      value={employeeForm.mobile_money_no}
                      onChange={(e) => setEmployeeForm({ ...employeeForm, mobile_money_no: e.target.value })}
                      placeholder="+255 7XX XXX XXX"
                      className="h-8 text-xs font-mono"
                    />
                  </div>
                ) : (
                  <div className="sm:col-span-2 flex items-end text-[11px] text-muted-foreground pb-1">
                    Paid via petty cash / payroll voucher on payday.
                  </div>
                )}
              </div>
            </div>

            {/* Next of Kin Section */}
            <div className="rounded-xl border border-border bg-card p-4 space-y-3">
              <h4 className="text-xs font-bold uppercase text-foreground flex items-center gap-1.5">
                <HeartHandshake className="h-4 w-4 text-primary" /> Next of Kin Contacts (Two Emergency Contacts)
              </h4>

              {/* NOK 1 */}
              <div className="p-3 bg-muted/20 rounded-lg border border-border space-y-3">
                <span className="text-[11px] font-bold text-foreground">Next of Kin 1 (Primary Emergency Contact) *</span>
                <div className="grid gap-2 sm:grid-cols-2">
                  <Input
                    placeholder="Full Name *"
                    value={employeeForm.next_of_kin_1_name}
                    onChange={(e) => setEmployeeForm({ ...employeeForm, next_of_kin_1_name: e.target.value })}
                    className="h-8 text-xs"
                    required
                  />
                  <Select
                    value={employeeForm.next_of_kin_1_relation}
                    onValueChange={(v) => setEmployeeForm({ ...employeeForm, next_of_kin_1_relation: v })}
                  >
                    <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {NOK_RELATIONS.map((r) => (
                        <SelectItem key={r} value={r}>{r}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Input
                    placeholder="Phone Number *"
                    value={employeeForm.next_of_kin_1_phone}
                    onChange={(e) => setEmployeeForm({ ...employeeForm, next_of_kin_1_phone: e.target.value })}
                    className="h-8 text-xs"
                    required
                  />
                  <Input
                    placeholder="Physical Address *"
                    value={employeeForm.next_of_kin_1_address}
                    onChange={(e) => setEmployeeForm({ ...employeeForm, next_of_kin_1_address: e.target.value })}
                    className="h-8 text-xs"
                    required
                  />
                </div>

                {/* NOK 1 Photo Upload */}
                <div className="flex items-center gap-3 pt-2 border-t border-dashed">
                  <div className="h-12 w-12 rounded-lg border bg-muted flex items-center justify-center overflow-hidden shrink-0">
                    {nok1PhotoPreview ? (
                      <img src={nok1PhotoPreview} alt="NOK 1" className="h-full w-full object-cover" />
                    ) : editingEmployee?.next_of_kin_1?.photo_url ? (
                      <CoverImage
                        value={editingEmployee.next_of_kin_1.photo_url}
                        alt="NOK 1"
                        className="h-full w-full object-cover"
                        fallback={<User className="h-5 w-5 text-muted-foreground" />}
                      />
                    ) : (
                      <User className="h-5 w-5 text-muted-foreground" />
                    )}
                  </div>
                  <div className="flex-1 space-y-1">
                    <Label className="text-[11px] font-medium text-muted-foreground">Next of Kin 1 Photo (Optional)</Label>
                    <div className="flex items-center gap-2">
                      <label className="cursor-pointer inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border border-border bg-background hover:bg-muted text-foreground transition-colors">
                        <Upload className="h-3.5 w-3.5 text-muted-foreground" />
                        <span>{nok1PhotoFile ? nok1PhotoFile.name : "Attach photo"}</span>
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => onNok1PhotoSelected(e.target.files?.[0] ?? null)}
                        />
                      </label>
                      {(nok1PhotoFile || nok1PhotoPreview) && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs text-rose-500 hover:text-rose-700"
                          onClick={() => { setNok1PhotoFile(null); setNok1PhotoPreview(null); }}
                        >
                          Remove
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* NOK 2 */}
              <div className="p-3 bg-muted/20 rounded-lg border border-border space-y-3">
                <span className="text-[11px] font-bold text-muted-foreground">Next of Kin 2 (Secondary Emergency Contact)</span>
                <div className="grid gap-2 sm:grid-cols-2">
                  <Input
                    placeholder="Full Name"
                    value={employeeForm.next_of_kin_2_name}
                    onChange={(e) => setEmployeeForm({ ...employeeForm, next_of_kin_2_name: e.target.value })}
                    className="h-8 text-xs"
                  />
                  <Select
                    value={employeeForm.next_of_kin_2_relation}
                    onValueChange={(v) => setEmployeeForm({ ...employeeForm, next_of_kin_2_relation: v })}
                  >
                    <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {NOK_RELATIONS.map((r) => (
                        <SelectItem key={r} value={r}>{r}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Input
                    placeholder="Phone Number"
                    value={employeeForm.next_of_kin_2_phone}
                    onChange={(e) => setEmployeeForm({ ...employeeForm, next_of_kin_2_phone: e.target.value })}
                    className="h-8 text-xs"
                  />
                  <Input
                    placeholder="Physical Address"
                    value={employeeForm.next_of_kin_2_address}
                    onChange={(e) => setEmployeeForm({ ...employeeForm, next_of_kin_2_address: e.target.value })}
                    className="h-8 text-xs"
                  />
                </div>

                {/* NOK 2 Photo Upload */}
                <div className="flex items-center gap-3 pt-2 border-t border-dashed">
                  <div className="h-12 w-12 rounded-lg border bg-muted flex items-center justify-center overflow-hidden shrink-0">
                    {nok2PhotoPreview ? (
                      <img src={nok2PhotoPreview} alt="NOK 2" className="h-full w-full object-cover" />
                    ) : editingEmployee?.next_of_kin_2?.photo_url ? (
                      <CoverImage
                        value={editingEmployee.next_of_kin_2.photo_url}
                        alt="NOK 2"
                        className="h-full w-full object-cover"
                        fallback={<User className="h-5 w-5 text-muted-foreground" />}
                      />
                    ) : (
                      <User className="h-5 w-5 text-muted-foreground" />
                    )}
                  </div>
                  <div className="flex-1 space-y-1">
                    <Label className="text-[11px] font-medium text-muted-foreground">Next of Kin 2 Photo (Attachment)</Label>
                    <div className="flex items-center gap-2">
                      <label className="cursor-pointer inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border border-border bg-background hover:bg-muted text-foreground transition-colors">
                        <Upload className="h-3.5 w-3.5 text-muted-foreground" />
                        <span>{nok2PhotoFile ? nok2PhotoFile.name : "Attach photo"}</span>
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => onNok2PhotoSelected(e.target.files?.[0] ?? null)}
                        />
                      </label>
                      {(nok2PhotoFile || nok2PhotoPreview) && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs text-rose-500 hover:text-rose-700"
                          onClick={() => { setNok2PhotoFile(null); setNok2PhotoPreview(null); }}
                        >
                          Remove
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEmployeeModalOpen(false)}>Cancel</Button>
              <Button type="submit">Save Employee</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* ------------------------------------------------------------- */}
      {/* MODAL 2: LOG LEAVE DAYS TAKEN (DEDUCT FROM MATRIX)            */}
      {/* ------------------------------------------------------------- */}
      <Dialog open={leaveLogModalOpen} onOpenChange={setLeaveLogModalOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Calendar className="h-5 w-5 text-muted-foreground" />
              Log Leave Taken: {selectedBalanceForLog?.employee_name}
            </DialogTitle>
            <DialogDescription>
              Record days taken and deduct from statutory leave balance.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmitLeaveLog} className="space-y-4 pt-2">
            <div className="space-y-2">
              <Label className="text-xs">Leave Category</Label>
              <Select
                value={leaveLogForm.leave_type}
                onValueChange={(v: any) => setLeaveLogForm({ ...leaveLogForm, leave_type: v })}
              >
                <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="annual">Annual Leave (28 Days Standard)</SelectItem>
                  <SelectItem value="compassionate">Compassionate Leave (7 Days)</SelectItem>
                  <SelectItem value="sick">Sick Leave (126 Days Statutory)</SelectItem>
                  <SelectItem value="paternity">Paternity Leave (7 Days)</SelectItem>
                  <SelectItem value="maternity">Maternity Leave (84 Days)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label className="text-xs">Number of Days Taken</Label>
              <Input
                type="number"
                min={1}
                max={90}
                value={leaveLogForm.days}
                onChange={(e) => setLeaveLogForm({ ...leaveLogForm, days: Number(e.target.value) })}
                className="h-9 text-xs font-mono font-bold"
                required
              />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setLeaveLogModalOpen(false)}>Cancel</Button>
              <Button type="submit">
                Deduct & Update Matrix
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* ------------------------------------------------------------- */}
      {/* MODAL 3: NEW LEAVE APPLICATION                                */}
      {/* ------------------------------------------------------------- */}
      <Dialog open={leaveAppModalOpen} onOpenChange={setLeaveAppModalOpen}>
        <DialogContent className="sm:max-w-xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileText className="h-5 w-5 text-primary" />
              Submit Staff Leave Application Form
            </DialogTitle>
            <DialogDescription>
              Requisition form complying with company policy and Tanzania Labour standards.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmitLeaveApp} className="space-y-4 pt-2">
            <div className="grid gap-3 sm:grid-cols-2">
              {allPersonnel.length > 0 && (
                <div className="space-y-1">
                  <Label className="text-xs">Quick Select Staff or Driver ({allPersonnel.length})</Label>
                  <Select
                    value={leaveAppForm.employee_id}
                    onValueChange={(val) => {
                      const emp = allPersonnel.find((e) => e.employee_id === val);
                      if (emp) {
                        setLeaveAppForm((prev) => ({
                          ...prev,
                          employee_id: emp.employee_id,
                          employee_name: emp.full_name,
                          department: emp.department,
                          designation: emp.designation,
                          phone_number: emp.phone || prev.phone_number,
                          email_address: emp.email || prev.email_address,
                          emergency_contact_name: emp.next_of_kin_1?.name || prev.emergency_contact_name,
                          emergency_contact_phone: emp.next_of_kin_1?.phone || prev.emergency_contact_phone,
                        }));
                      }
                    }}
                  >
                    <SelectTrigger className="h-9 text-xs"><SelectValue placeholder="Select staff or driver..." /></SelectTrigger>
                    <SelectContent>
                      {allPersonnel.map((e) => (
                        <SelectItem key={e.id} value={e.employee_id}>
                          {e.full_name} ({e.employee_id}){e.is_driver ? " · Driver" : " · Staff"}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}

              <div className="space-y-1">
                <Label className="text-xs">Employee Full Name *</Label>
                <Input
                  value={leaveAppForm.employee_name}
                  onChange={(e) => setLeaveAppForm({ ...leaveAppForm, employee_name: e.target.value })}
                  placeholder="e.g. Ally Uledi"
                  className="h-9 text-xs"
                  required
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Department</Label>
                <Select
                  value={leaveAppForm.department}
                  onValueChange={(v) => setLeaveAppForm({ ...leaveAppForm, department: v })}
                >
                  <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {DEPARTMENTS.map((d) => (
                      <SelectItem key={d} value={d}>{d}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Job Title / Designation</Label>
                <Input
                  value={leaveAppForm.designation}
                  onChange={(e) => setLeaveAppForm({ ...leaveAppForm, designation: e.target.value })}
                  placeholder="e.g. Heavy Commercial Driver"
                  className="h-9 text-xs"
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Leave Type *</Label>
                <Select
                  value={leaveAppForm.leave_type}
                  onValueChange={(v: any) => setLeaveAppForm({ ...leaveAppForm, leave_type: v })}
                >
                  <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Annual leave">Annual leave (Standard)</SelectItem>
                    <SelectItem value="Compassionate leave">Compassionate leave</SelectItem>
                    <SelectItem value="Sick leave">Sick leave</SelectItem>
                    <SelectItem value="Paternity leave">Paternity leave</SelectItem>
                    <SelectItem value="Maternity leave">Maternity leave</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Start Date *</Label>
                <Input
                  type="date"
                  value={leaveAppForm.start_date}
                  onChange={(e) => {
                    const start = e.target.value;
                    setLeaveAppForm((prev) => ({
                      ...prev,
                      start_date: start,
                      number_of_days: calcInclusiveDays(start, prev.end_date),
                    }));
                  }}
                  className="h-9 text-xs"
                  required
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs">End Date *</Label>
                <Input
                  type="date"
                  value={leaveAppForm.end_date}
                  onChange={(e) => {
                    const end = e.target.value;
                    setLeaveAppForm((prev) => ({
                      ...prev,
                      end_date: end,
                      number_of_days: calcInclusiveDays(prev.start_date, end),
                    }));
                  }}
                  className="h-9 text-xs"
                  required
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Number of Days *</Label>
                <Input
                  type="number"
                  min={1}
                  value={leaveAppForm.number_of_days}
                  onChange={(e) => setLeaveAppForm({ ...leaveAppForm, number_of_days: Number(e.target.value) })}
                  className="h-9 text-xs font-mono font-bold"
                  required
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Phone While on Leave</Label>
                <Input
                  value={leaveAppForm.phone_number}
                  onChange={(e) => setLeaveAppForm({ ...leaveAppForm, phone_number: e.target.value })}
                  className="h-9 text-xs"
                />
              </div>

              <div className="space-y-1 sm:col-span-2">
                <Label className="text-xs">Reason for Leave *</Label>
                <Input
                  value={leaveAppForm.reason_for_leave}
                  onChange={(e) => setLeaveAppForm({ ...leaveAppForm, reason_for_leave: e.target.value })}
                  placeholder="e.g. Annual leave with family in Morogoro / Medical rest"
                  className="h-9 text-xs"
                  required
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Emergency Contact Name</Label>
                <Input
                  value={leaveAppForm.emergency_contact_name}
                  onChange={(e) => setLeaveAppForm({ ...leaveAppForm, emergency_contact_name: e.target.value })}
                  className="h-9 text-xs"
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Emergency Contact Phone</Label>
                <Input
                  value={leaveAppForm.emergency_contact_phone}
                  onChange={(e) => setLeaveAppForm({ ...leaveAppForm, emergency_contact_phone: e.target.value })}
                  className="h-9 text-xs"
                />
              </div>
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setLeaveAppModalOpen(false)}>Cancel</Button>
              <Button type="submit">Submit Application</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* ------------------------------------------------------------- */}
      {/* MODAL 4: PROBATION EVALUATION 5-SECTION FORM                  */}
      {/* ------------------------------------------------------------- */}
      <Dialog open={probationModalOpen} onOpenChange={setProbationModalOpen}>
        <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Clock className="h-5 w-5 text-amber-600" />
              Complete Probationary Period Evaluation
            </DialogTitle>
            <DialogDescription>
              Sections 1 to 5 assessment conforming to statutory labor review requirements.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmitProbation} className="space-y-4 pt-2 text-xs">
            {/* Section 1 */}
            <div className="p-3 bg-muted/30 rounded-lg space-y-2 border">
              <span className="font-bold text-foreground uppercase">Section 1: Employee Details</span>
              <div className="grid gap-2 sm:grid-cols-2">
                {allPersonnel.length > 0 && (
                  <div>
                    <Label className="text-[11px]">Quick Select Staff or Driver ({allPersonnel.length})</Label>
                    <Select
                      value={probationForm.employee_id}
                      onValueChange={(val) => {
                        const emp = allPersonnel.find((e) => e.employee_id === val);
                        if (emp) {
                          setProbationForm((prev) => ({
                            ...prev,
                            employee_id: emp.employee_id,
                            employee_name: emp.full_name,
                            job_title: emp.designation,
                            department: emp.department,
                            probation_start_date: emp.date_of_joining || prev.probation_start_date,
                            probation_end_date: emp.probation_end_date || prev.probation_end_date,
                          }));
                        }
                      }}
                    >
                      <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Select staff or driver..." /></SelectTrigger>
                      <SelectContent>
                        {allPersonnel.map((e) => (
                          <SelectItem key={e.id} value={e.employee_id}>
                            {e.full_name} ({e.employee_id}){e.is_driver ? " · Driver" : " · Staff"}
                            {e.employment_type === "probation" || e.status === "probation" ? " [Probation]" : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
                <div>
                  <Label className="text-[11px]">Employee Full Name *</Label>
                  <Input
                    value={probationForm.employee_name}
                    onChange={(e) => setProbationForm({ ...probationForm, employee_name: e.target.value })}
                    placeholder="Full name of employee"
                    className="h-8 text-xs"
                    required
                  />
                </div>
                <div>
                  <Label className="text-[11px]">Job Title</Label>
                  <Input value={probationForm.job_title} onChange={(e) => setProbationForm({ ...probationForm, job_title: e.target.value })} className="h-8 text-xs" />
                </div>
                <div>
                  <Label className="text-[11px]">Department</Label>
                  <Select
                    value={probationForm.department}
                    onValueChange={(v) => setProbationForm({ ...probationForm, department: v })}
                  >
                    <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {DEPARTMENTS.map((d) => (
                        <SelectItem key={d} value={d}>{d}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label className="text-[11px]">Probation Start Date</Label>
                  <Input
                    type="date"
                    value={probationForm.probation_start_date}
                    onChange={(e) => setProbationForm({ ...probationForm, probation_start_date: e.target.value })}
                    className="h-8 text-xs"
                  />
                </div>
                <div>
                  <Label className="text-[11px]">Probation End Date</Label>
                  <Input
                    type="date"
                    value={probationForm.probation_end_date}
                    onChange={(e) => setProbationForm({ ...probationForm, probation_end_date: e.target.value })}
                    className="h-8 text-xs"
                  />
                </div>
              </div>
            </div>

            {/* Section 2 */}
            <div className="p-3 bg-muted/30 rounded-lg space-y-2 border">
              <span className="font-bold text-foreground uppercase">Section 2: Employee's Self-Assessment</span>
              <div className="space-y-2">
                <div>
                  <Label className="text-[11px]">Key Achievements During Probation</Label>
                  <Input
                    value={probationForm.key_achievements}
                    onChange={(e) => setProbationForm({ ...probationForm, key_achievements: e.target.value })}
                    placeholder="e.g. Mastered workshop diagnostic tooling and fulfilled fleet turnaround goals"
                    className="h-8 text-xs"
                  />
                </div>
                <div>
                  <Label className="text-[11px]">Challenges Encountered</Label>
                  <Input
                    value={probationForm.challenges_encountered}
                    onChange={(e) => setProbationForm({ ...probationForm, challenges_encountered: e.target.value })}
                    placeholder="e.g. Required familiarization with specialized cross-border paperwork"
                    className="h-8 text-xs"
                  />
                </div>
              </div>
            </div>

            {/* Section 3 */}
            <div className="p-3 bg-muted/30 rounded-lg space-y-2 border">
              <span className="font-bold text-foreground uppercase">Section 3: Supervisor Ratings &amp; Recommendation</span>
              <div className="grid gap-2 sm:grid-cols-2">
                <div>
                  <Label className="text-[11px]">Job Knowledge &amp; Skills</Label>
                  <Select value={probationForm.job_knowledge_rating} onValueChange={(v: any) => setProbationForm({ ...probationForm, job_knowledge_rating: v })}>
                    <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Excellent">Excellent</SelectItem>
                      <SelectItem value="Satisfactory">Satisfactory</SelectItem>
                      <SelectItem value="Needs Improvement">Needs Improvement</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label className="text-[11px]">Quality of Work</Label>
                  <Select value={probationForm.quality_of_work_rating} onValueChange={(v: any) => setProbationForm({ ...probationForm, quality_of_work_rating: v })}>
                    <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Excellent">Excellent</SelectItem>
                      <SelectItem value="Satisfactory">Satisfactory</SelectItem>
                      <SelectItem value="Needs Improvement">Needs Improvement</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label className="text-[11px]">Attendance &amp; Punctuality</Label>
                  <Select value={probationForm.attendance_rating} onValueChange={(v: any) => setProbationForm({ ...probationForm, attendance_rating: v })}>
                    <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Excellent">Excellent</SelectItem>
                      <SelectItem value="Satisfactory">Satisfactory</SelectItem>
                      <SelectItem value="Needs Improvement">Needs Improvement</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label className="text-[11px]">Teamwork &amp; Safety Compliance</Label>
                  <Select value={probationForm.teamwork_rating} onValueChange={(v: any) => setProbationForm({ ...probationForm, teamwork_rating: v })}>
                    <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Excellent">Excellent</SelectItem>
                      <SelectItem value="Satisfactory">Satisfactory</SelectItem>
                      <SelectItem value="Needs Improvement">Needs Improvement</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="grid gap-2 sm:grid-cols-2">
                <div>
                  <Label className="text-[11px]">Recommendation</Label>
                  <Select value={probationForm.recommendation} onValueChange={(v: any) => setProbationForm({ ...probationForm, recommendation: v })}>
                    <SelectTrigger className="h-8 text-xs font-bold text-primary"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Confirm Appointment (Permanent)">Confirm Appointment (Permanent)</SelectItem>
                      <SelectItem value="Extend Probation Period">Extend Probation Period</SelectItem>
                      <SelectItem value="Terminate Contract">Terminate Contract</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {probationForm.recommendation === "Extend Probation Period" ? (
                  <div>
                    <Label className="text-[11px]">Extension Duration (Months)</Label>
                    <Input
                      type="number"
                      min={1}
                      max={6}
                      value={probationForm.extension_duration_months}
                      onChange={(e) => setProbationForm({ ...probationForm, extension_duration_months: Number(e.target.value) })}
                      className="h-8 text-xs"
                    />
                  </div>
                ) : (
                  <div>
                    <Label className="text-[11px]">Supervisor Name</Label>
                    <Input
                      value={probationForm.supervisor_name}
                      onChange={(e) => setProbationForm({ ...probationForm, supervisor_name: e.target.value })}
                      className="h-8 text-xs"
                    />
                  </div>
                )}
              </div>

              <div>
                <Label className="text-[11px]">Supervisor Comments</Label>
                <Input
                  value={probationForm.supervisor_comments}
                  onChange={(e) => setProbationForm({ ...probationForm, supervisor_comments: e.target.value })}
                  placeholder="e.g. Fully met technical performance indicators. Recommended for permanent role."
                  className="h-8 text-xs"
                />
              </div>
            </div>

            {/* Operations Manager Comments */}
            <div className="p-3 bg-muted/30 rounded-lg space-y-2 border">
              <span className="font-bold text-foreground uppercase">Operations Manager&apos;s Evaluation &amp; Comments</span>
              <div className="grid gap-2 sm:grid-cols-3">
                <div>
                  <Label className="text-[11px]">Operations Manager</Label>
                  <Input
                    value={probationForm.operations_manager_name}
                    onChange={(e) => setProbationForm({ ...probationForm, operations_manager_name: e.target.value })}
                    placeholder="Operations Manager name"
                    className="h-8 text-xs"
                  />
                </div>
                <div className="sm:col-span-2">
                  <Label className="text-[11px]">Operations Manager Comments</Label>
                  <Input
                    value={probationForm.operations_manager_comments}
                    onChange={(e) => setProbationForm({ ...probationForm, operations_manager_comments: e.target.value })}
                    placeholder="Operational performance remarks, safety & field readiness notes..."
                    className="h-8 text-xs"
                  />
                </div>
              </div>
            </div>

            {/* Section 4: HR Review */}
            <div className="p-3 bg-muted/30 rounded-lg space-y-2 border">
              <span className="font-bold text-foreground uppercase">Section 4: HR Compliance Review</span>
              <div className="grid gap-2 sm:grid-cols-3">
                <div>
                  <Label className="text-[11px]">HR Officer</Label>
                  <Input
                    value={probationForm.hr_officer_name}
                    onChange={(e) => setProbationForm({ ...probationForm, hr_officer_name: e.target.value })}
                    className="h-8 text-xs"
                  />
                </div>
                <div className="sm:col-span-2">
                  <Label className="text-[11px]">Compliance Notes</Label>
                  <Input
                    value={probationForm.hr_compliance_comments}
                    onChange={(e) => setProbationForm({ ...probationForm, hr_compliance_comments: e.target.value })}
                    className="h-8 text-xs"
                  />
                </div>
              </div>
            </div>

            {/* Section 5: CEO Approval */}
            <div className="p-3 bg-muted/30 rounded-lg space-y-2 border">
              <span className="font-bold text-foreground uppercase">Section 5: CEO's Final Decision</span>
              <div className="flex items-center gap-4">
                <Select value={probationForm.ceo_decision} onValueChange={(v: any) => setProbationForm({ ...probationForm, ceo_decision: v })}>
                  <SelectTrigger className="h-8 text-xs font-bold w-[160px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Pending">Pending Management Review</SelectItem>
                    <SelectItem value="Approved">Approved</SelectItem>
                    <SelectItem value="Disapproved">Disapproved</SelectItem>
                  </SelectContent>
                </Select>
                <Input
                  value={probationForm.ceo_comments}
                  onChange={(e) => setProbationForm({ ...probationForm, ceo_comments: e.target.value })}
                  placeholder="CEO Directive / Permanent letter authorization"
                  className="h-8 text-xs flex-1"
                />
              </div>
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setProbationModalOpen(false)}>Cancel</Button>
              <Button type="submit">Submit Official Evaluation</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* ------------------------------------------------------------- */}
      {/* MODAL 5: STAFF LOAN APPLICATION                               */}
      {/* ------------------------------------------------------------- */}
      <Dialog open={loanModalOpen} onOpenChange={setLoanModalOpen}>
        <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <DollarSign className="h-5 w-5 text-purple-600" />
              Staff Loan &amp; Salary Advance Application
            </DialogTitle>
            <DialogDescription>
              Disbursement with automatic monthly payroll deduction.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmitLoan} className="space-y-4 pt-2">
            <div className="grid gap-3 sm:grid-cols-2">
              {allPersonnel.length > 0 && (
                <div className="space-y-1 sm:col-span-2">
                  <Label className="text-xs">Quick Select Staff or Driver ({allPersonnel.length})</Label>
                  <Select
                    value={loanForm.employee_id}
                    onValueChange={(val) => {
                      const emp = allPersonnel.find((e) => e.employee_id === val);
                      if (emp) {
                        setLoanForm((prev) => ({
                          ...prev,
                          employee_id: emp.employee_id,
                          employee_name: emp.full_name,
                          department: emp.department,
                          designation: emp.designation,
                          basic_salary_tzs: emp.base_salary_tzs || prev.basic_salary_tzs,
                          payment_disbursement_channel: emp.payment_method === "airtel_money" ? "airtel_money" : emp.payment_method === "bank" ? "bank" : emp.payment_method === "cash" ? "cash" : "mpesa",
                          bank_or_mobile_account: emp.bank_account_no || emp.mobile_money_no || emp.phone,
                        }));
                      }
                    }}
                  >
                    <SelectTrigger className="h-9 text-xs"><SelectValue placeholder="Select staff or driver..." /></SelectTrigger>
                    <SelectContent>
                      {allPersonnel.map((e) => (
                        <SelectItem key={e.id} value={e.employee_id}>
                          {e.full_name} ({e.employee_id}){e.is_driver ? " · Driver" : " · Staff"}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}

              <div className="space-y-1">
                <Label className="text-xs">Employee Full Name *</Label>
                <Input
                  value={loanForm.employee_name}
                  onChange={(e) => setLoanForm({ ...loanForm, employee_name: e.target.value })}
                  placeholder="Full name of employee"
                  className="h-9 text-xs"
                  required
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Basic Salary (TZS)</Label>
                <Input
                  type="number"
                  min={0}
                  value={loanForm.basic_salary_tzs}
                  onChange={(e) => setLoanForm({ ...loanForm, basic_salary_tzs: Number(e.target.value) })}
                  className="h-9 text-xs font-mono"
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Loan Amount (TZS) *</Label>
                <Input
                  type="number"
                  min={1000}
                  value={loanForm.loan_amount_tzs}
                  onChange={(e) => setLoanForm({ ...loanForm, loan_amount_tzs: Number(e.target.value) })}
                  className="h-9 text-xs font-mono font-bold"
                  required
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Repayment Term (Months)</Label>
                <Select
                  value={String(loanForm.repayment_period_months)}
                  onValueChange={(v) => setLoanForm({ ...loanForm, repayment_period_months: Number(v) })}
                >
                  <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="1">1 Month (Next Payroll)</SelectItem>
                    <SelectItem value="2">2 Months</SelectItem>
                    <SelectItem value="3">3 Months</SelectItem>
                    <SelectItem value="6">6 Months</SelectItem>
                    <SelectItem value="12">12 Months</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Disbursement Channel</Label>
                <Select
                  value={loanForm.payment_disbursement_channel}
                  onValueChange={(v: any) => setLoanForm({ ...loanForm, payment_disbursement_channel: v })}
                >
                  <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="mpesa">M-Pesa</SelectItem>
                    <SelectItem value="airtel_money">Airtel Money</SelectItem>
                    <SelectItem value="bank">Bank Transfer</SelectItem>
                    <SelectItem value="cash">Petty Cash</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Account / Mobile Number</Label>
                <Input
                  value={loanForm.bank_or_mobile_account}
                  onChange={(e) => setLoanForm({ ...loanForm, bank_or_mobile_account: e.target.value })}
                  placeholder="+255 7XX... or Bank Account"
                  className="h-9 text-xs font-mono"
                />
              </div>

              <div className="space-y-1 sm:col-span-2">
                <Label className="text-xs">Purpose of Loan *</Label>
                <Input
                  value={loanForm.purpose_of_loan}
                  onChange={(e) => setLoanForm({ ...loanForm, purpose_of_loan: e.target.value })}
                  placeholder="e.g. School fees advance / Family medical emergency"
                  className="h-9 text-xs"
                  required
                />
              </div>
            </div>

            {(() => {
              const monthly = Math.round(loanForm.loan_amount_tzs / (loanForm.repayment_period_months || 1));
              const ratioPct = loanForm.basic_salary_tzs > 0 ? Math.round((monthly / loanForm.basic_salary_tzs) * 100) : 0;
              return (
                <div className="p-3 bg-muted/40 rounded-lg text-xs space-y-1.5 border">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Monthly Salary Deduction:</span>
                    <strong className="text-primary font-mono">{formatMoney(monthly)} / mo</strong>
                  </div>
                  {loanForm.basic_salary_tzs > 0 && (
                    <div className="flex justify-between items-center">
                      <span className="text-muted-foreground">Deduction-to-Salary Ratio:</span>
                      <span className={ratioPct > 33 ? "font-bold text-amber-600 dark:text-amber-400" : "font-semibold text-foreground"}>
                        {ratioPct}% of basic salary {ratioPct > 33 ? "(Exceeds 33% guideline)" : ""}
                      </span>
                    </div>
                  )}
                </div>
              );
            })()}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setLoanModalOpen(false)}>Cancel</Button>
              <Button type="submit">Activate Loan &amp; Deduction</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* ------------------------------------------------------------- */}
      {/* MODAL 6: VIEW EMPLOYEE PROFILE                                */}
      {/* ------------------------------------------------------------- */}
      {viewEmployee && (
        <Dialog open={Boolean(viewEmployee)} onOpenChange={() => setViewEmployee(null)}>
          <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <div className="flex items-center gap-3">
                <div className="h-11 w-11 rounded-full bg-primary/10 text-primary font-bold text-sm flex items-center justify-center shrink-0 border border-primary/20">
                  {initials(viewEmployee.full_name)}
                </div>
                <div className="min-w-0 flex-1">
                  <DialogTitle className="flex items-center gap-2 flex-wrap">
                    <span>{viewEmployee.full_name}</span>
                    <Badge variant="outline" className="capitalize text-[10px]">
                      {String(viewEmployee?.status || "active").replace(/_/g, " ")}
                    </Badge>
                  </DialogTitle>
                  <DialogDescription>
                    {viewEmployee.employee_id} • {viewEmployee.department} • Joined {formatDate(viewEmployee.date_of_joining)}
                  </DialogDescription>
                </div>
              </div>
            </DialogHeader>

            <div className="space-y-3.5 pt-2 text-xs">
              <div className="grid grid-cols-2 gap-2.5 bg-muted/30 p-3.5 rounded-xl border">
                <div>
                  <span className="text-muted-foreground text-[11px] block">Job Title:</span>
                  <div className="font-bold text-foreground text-sm">{viewEmployee.designation}</div>
                </div>
                <div>
                  <span className="text-muted-foreground text-[11px] block">Primary Phone:</span>
                  <a href={`tel:${viewEmployee.phone}`} className="font-bold text-primary text-sm flex items-center gap-1 hover:underline">
                    <Phone className="h-3 w-3" />
                    {viewEmployee.phone}
                  </a>
                </div>
                {viewEmployee.email && (
                  <div>
                    <span className="text-muted-foreground text-[11px] block">Email Address:</span>
                    <div className="font-medium text-foreground truncate">{viewEmployee.email}</div>
                  </div>
                )}
                {viewEmployee.nida_number && (
                  <div>
                    <span className="text-muted-foreground text-[11px] block">National ID / NIDA:</span>
                    <div className="font-mono font-medium text-foreground">{viewEmployee.nida_number}</div>
                  </div>
                )}
                <div>
                  <span className="text-muted-foreground text-[11px] block">Contract Type:</span>
                  <div className="font-medium">{formatEmploymentType(viewEmployee.employment_type)}</div>
                </div>
                <div>
                  <span className="text-muted-foreground text-[11px] block">Base Salary:</span>
                  <div className="font-bold text-foreground">{formatMoney(viewEmployee.base_salary_tzs)}</div>
                </div>
                {viewEmployee.payment_method && (
                  <div className="col-span-2 grid grid-cols-2 gap-2 pt-2 border-t">
                    <div>
                      <span className="text-muted-foreground text-[11px] block">Payment Method:</span>
                      <div className="font-medium capitalize">{String(viewEmployee?.payment_method || "bank").replace(/_/g, " ")}</div>
                    </div>
                    <div>
                      <span className="text-muted-foreground text-[11px] block">Account / Number:</span>
                      <div className="font-mono text-foreground">
                        {viewEmployee.bank_account_no || viewEmployee.mobile_money_no || "—"}
                        {viewEmployee.bank_name && viewEmployee.payment_method === "bank" ? ` (${viewEmployee.bank_name})` : ""}
                      </div>
                    </div>
                  </div>
                )}
                <div className="col-span-2 pt-2 border-t">
                  <span className="text-muted-foreground text-[11px] block">Permanent Residence &amp; Location:</span>
                  <div className="font-medium text-foreground flex items-start gap-1.5 mt-0.5">
                    <MapPin className="h-3.5 w-3.5 text-muted-foreground shrink-0 mt-0.5" />
                    <span>{viewEmployee.residential_address || viewEmployee.location || "Not specified"}</span>
                  </div>
                </div>
              </div>

              {/* Next of Kin 1 */}
              <div className="p-3.5 rounded-xl border border-border bg-card space-y-2">
                <div className="flex items-start gap-3">
                  <div className="h-14 w-14 shrink-0 rounded-lg overflow-hidden border bg-muted">
                    {viewEmployee.next_of_kin_1?.photo_url ? (
                      <CoverImage
                        value={viewEmployee.next_of_kin_1.photo_url}
                        alt={viewEmployee.next_of_kin_1.name}
                        className="h-full w-full object-cover"
                        fallback={
                          <div className="h-full w-full flex items-center justify-center text-muted-foreground">
                            <User className="h-6 w-6" />
                          </div>
                        }
                      />
                    ) : (
                      <div className="h-full w-full flex items-center justify-center text-muted-foreground">
                        <User className="h-6 w-6" />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <span className="font-bold text-foreground text-xs uppercase block">Next of Kin 1 (Primary)</span>
                    <div className="font-semibold text-foreground text-sm">{viewEmployee.next_of_kin_1?.name} ({viewEmployee.next_of_kin_1?.relation})</div>
                    <div className="text-muted-foreground text-[11px] mt-0.5">
                      Phone:{" "}
                      {viewEmployee.next_of_kin_1?.phone ? (
                        <a href={`tel:${viewEmployee.next_of_kin_1.phone}`} className="text-primary hover:underline font-medium">
                          {viewEmployee.next_of_kin_1.phone}
                        </a>
                      ) : "—"}
                    </div>
                    <div className="text-muted-foreground text-[11px]">Address: {viewEmployee.next_of_kin_1?.address || "—"}</div>
                  </div>
                </div>
              </div>

              {/* Next of Kin 2 */}
              {viewEmployee.next_of_kin_2?.name && (
                <div className="p-3.5 rounded-xl border border-border bg-card space-y-2">
                  <div className="flex items-start gap-3">
                    <div className="h-14 w-14 shrink-0 rounded-lg overflow-hidden border bg-muted">
                      {viewEmployee.next_of_kin_2?.photo_url ? (
                        <CoverImage
                          value={viewEmployee.next_of_kin_2.photo_url}
                          alt={viewEmployee.next_of_kin_2.name}
                          className="h-full w-full object-cover"
                          fallback={
                            <div className="h-full w-full flex items-center justify-center text-muted-foreground">
                              <User className="h-6 w-6" />
                            </div>
                          }
                        />
                      ) : (
                        <div className="h-full w-full flex items-center justify-center text-muted-foreground">
                          <User className="h-6 w-6" />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <span className="font-bold text-muted-foreground text-xs uppercase block">Next of Kin 2 (Secondary)</span>
                      <div className="font-semibold text-foreground text-sm">{viewEmployee.next_of_kin_2.name} ({viewEmployee.next_of_kin_2.relation})</div>
                      <div className="text-muted-foreground text-[11px] mt-0.5">
                        Phone:{" "}
                        {viewEmployee.next_of_kin_2.phone ? (
                          <a href={`tel:${viewEmployee.next_of_kin_2.phone}`} className="text-primary hover:underline font-medium">
                            {viewEmployee.next_of_kin_2.phone}
                          </a>
                        ) : "—"}
                      </div>
                      <div className="text-muted-foreground text-[11px]">Address: {viewEmployee.next_of_kin_2.address || "—"}</div>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <DialogFooter className="flex items-center justify-between sm:justify-between w-full">
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    const emp = viewEmployee;
                    setViewEmployee(null);
                    openEditEmployee(emp);
                  }}
                  className="gap-1.5"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  Edit Staff Record
                </Button>
                <Button variant="outline" size="sm" asChild className="gap-1.5">
                  <Link to={`/hr/employees/${viewEmployee.id}/print`}>
                    <Printer className="h-3.5 w-3.5" />
                    Print Employee Profile
                  </Link>
                </Button>
              </div>
              <Button onClick={() => setViewEmployee(null)}>Close</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {/* Record Loan Repayment Dialog */}
      <Dialog open={Boolean(repayLoanTarget)} onOpenChange={(v) => !v && setRepayLoanTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CreditCard className="h-5 w-5 text-primary" />
              Record Loan Repayment
            </DialogTitle>
            <DialogDescription>
              {repayLoanTarget?.loan_reference} • {repayLoanTarget?.employee_name} (Remaining:{" "}
              {formatMoney(repayLoanTarget?.remaining_balance_tzs)})
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleRecordLoanRepayment} className="space-y-4 pt-2">
            <div className="space-y-1.5">
              <Label className="text-xs">Repayment Amount (TZS)</Label>
              <Input
                type="number"
                min={1000}
                max={repayLoanTarget?.remaining_balance_tzs || undefined}
                value={repayAmount}
                onChange={(e) => setRepayAmount(Number(e.target.value))}
                className="h-9 text-xs font-mono font-bold"
                required
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setRepayLoanTarget(null)}>
                Cancel
              </Button>
              <Button type="submit">Apply Repayment</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Employee Confirmation Dialog */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(v) => !v && setDeleteTarget(null)}
        title={`Remove ${deleteTarget?.full_name || "Employee"}?`}
        description="This removes the employee from the HR Staff Register and clears their statutory leave balance row."
        confirmLabel="Remove Employee"
        onConfirm={async () => {
          if (!deleteTarget) return;
          deleteHrEmployee(orgId, deleteTarget.id);
          loadData();
          toast.success("Employee removed from HR directory");
        }}
      />
    </div>
  );
}
