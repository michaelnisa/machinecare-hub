import React, { useState, useEffect, useMemo } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { useUserRole } from "@/hooks/useUserRole";
import { isLogistixwareAccount, purgeLogistixwareMockData } from "@/services/customerService";
import {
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
  type HrEmployee,
  type LeaveBalanceRecord,
  type LeaveApplication,
  type ProbationEvaluation,
  type StaffLoanRecord,
} from "@/services/hrService";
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
import { formatMoney, initials } from "@/lib/format";
import { supabase } from "@/integrations/supabase/client";
import { CoverImage } from "@/components/CoverImage";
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
} from "lucide-react";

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
  const rawTab = searchParams.get("tab") || "employees";
  const currentTab = rawTab === "leave-matrix" ? "leave" : rawTab;

  const { organisation, profile, user } = useAuth();
  const { isManager } = useUserRole();
  const orgId = organisation?.id || profile?.organisation_id || "";

  // Data states
  const [employees, setEmployees] = useState<HrEmployee[]>([]);
  const [leaveBalances, setLeaveBalances] = useState<LeaveBalanceRecord[]>([]);
  const [leaveApplications, setLeaveApplications] = useState<LeaveApplication[]>([]);
  const [probations, setProbations] = useState<ProbationEvaluation[]>([]);
  const [loans, setLoans] = useState<StaffLoanRecord[]>([]);

  // Search and filter states
  const [search, setSearch] = useState("");
  const [deptFilter, setDeptFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");

  // Modals
  const [employeeModalOpen, setEmployeeModalOpen] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState<HrEmployee | null>(null);
  const [viewEmployee, setViewEmployee] = useState<HrEmployee | null>(null);

  const [leaveAppModalOpen, setLeaveAppModalOpen] = useState(false);
  const [leaveLogModalOpen, setLeaveLogModalOpen] = useState(false);
  const [selectedBalanceForLog, setSelectedBalanceForLog] = useState<LeaveBalanceRecord | null>(null);

  const [probationModalOpen, setProbationModalOpen] = useState(false);
  const [loanModalOpen, setLoanModalOpen] = useState(false);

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
    department: "Fleet Operations",
    designation: "Heavy Commercial Driver",
    employment_type: "permanent" as "permanent" | "probation" | "contract" | "casual",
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
    hr_compliance_comments: "Evaluated in accordance with Tanzania Employment and Labour Relations Act (ELRA) 2004.",
    hr_officer_name: profile?.full_name || "HR Officer",
    ceo_decision: "Approved" as "Approved" | "Disapproved",
    ceo_comments: "Approved. Formal permanent appointment confirmed.",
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

  // Load all HR data
  const loadData = () => {
    setEmployees(getHrEmployees(orgId));
    setLeaveBalances(getLeaveBalances(orgId));
    setLeaveApplications(getLeaveApplications(orgId));
    setProbations(getProbationEvaluations(orgId));
    setLoans(getStaffLoans(orgId));
  };

  useEffect(() => {
    if (isLogistixwareAccount(organisation) || (orgId && orgId.toLowerCase().includes("logistix"))) {
      purgeLogistixwareMockData(orgId);
    }
    loadData();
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
    const count = employees.length + 1;
    setEmployeeForm({
      employee_id: `EMP-${String(count).padStart(3, "0")}`,
      full_name: "",
      department: "Fleet Operations",
      designation: "Heavy Commercial Driver",
      employment_type: "permanent",
      location: "Dar-es-salaam",
      phone: "+255 ",
      email: "",
      nida_number: "",
      residential_address: "",
      date_of_joining: new Date().toISOString().slice(0, 10),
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
      employment_type: emp.employment_type,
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
      is_driver: employeeForm.department === "Fleet Operations" && employeeForm.designation.toLowerCase().includes("driver"),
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

    const appNumber = `LAPP-2026-${String(leaveApplications.length + 1).padStart(3, "0")}`;
    const newApp: LeaveApplication = {
      id: `lapp-${Date.now()}`,
      application_number: appNumber,
      employee_id: leaveAppForm.employee_id || `EMP-${Math.floor(100 + Math.random() * 900)}`,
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
    saveLeaveBalance(orgId, b);
    loadData();
    setLeaveLogModalOpen(false);
    toast.success(`Recorded ${days} days ${leaveLogForm.leave_type} leave for ${b.employee_name}`);
  };

  // Submit Probation Evaluation
  const handleSubmitProbation = (e: React.FormEvent) => {
    e.preventDefault();
    if (!probationForm.employee_name.trim()) return toast.error("Employee name is required");

    const evalNum = `PRB-2026-${String(probations.length + 1).padStart(3, "0")}`;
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
      section_4_hr_review: {
        hr_officer_name: probationForm.hr_officer_name,
        compliance_comments: probationForm.hr_compliance_comments,
        hr_signature: probationForm.hr_officer_name ? `${probationForm.hr_officer_name.slice(0, 1)}. ${probationForm.hr_officer_name.split(" ").slice(-1)[0]}` : "HR Dept",
        date: new Date().toISOString().slice(0, 10),
      },
      section_5_ceo_approval: {
        ceo_name: probationForm.ceo_name,
        final_decision: probationForm.ceo_decision,
        ceo_comments: probationForm.ceo_comments,
        ceo_signature: "Approved",
        date: new Date().toISOString().slice(0, 10),
      },
      status: probationForm.recommendation === "Confirm Appointment (Permanent)" && probationForm.ceo_decision === "Approved"
        ? "confirmed_permanent"
        : probationForm.recommendation === "Extend Probation Period"
        ? "probation_extended"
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

    const loanRef = `LN-2026-${String(loans.length + 1).padStart(3, "0")}`;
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
      finance_approver: "Finance Manager",
      finance_status: "approved",
      status: "approved_active",
      created_at: new Date().toISOString(),
    };

    saveStaffLoan(orgId, newLoan);
    loadData();
    setLoanModalOpen(false);
    toast.success(`Staff loan application ${loanRef} created and activated for monthly payroll deduction.`);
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

  // Filtered employees
  const filteredEmployees = useMemo(() => {
    return employees.filter((e) => {
      const matchSearch =
        search === "" ||
        e.full_name.toLowerCase().includes(search.toLowerCase()) ||
        e.employee_id.toLowerCase().includes(search.toLowerCase()) ||
        e.designation.toLowerCase().includes(search.toLowerCase()) ||
        e.phone.includes(search);
      const matchDept = deptFilter === "all" || e.department === deptFilter;
      const matchStatus = statusFilter === "all" || e.status === statusFilter;
      return matchSearch && matchDept && matchStatus;
    });
  }, [employees, search, deptFilter, statusFilter]);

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

    const rows = leaveBalances.map((b, idx) => [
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
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Users className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-foreground">
                Human Resources (HR) & Personnel Department
              </h1>
              <p className="text-xs text-muted-foreground">
                Workforce directory, statutory leave tracking, performance evaluations, and employee records.
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={openNewEmployee} className="gap-2 cursor-pointer shadow-sm">
            <UserPlus className="h-4 w-4" /> Register Employee
          </Button>
        </div>
      </div>

      {/* Top Level Metric Cards */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-xl border bg-card p-4 shadow-sm hover:border-border/80 hover:shadow-xs transition-all">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-medium">Total Staff Register</span>
            <Users className="h-4 w-4 text-muted-foreground" />
          </div>
          <div className="mt-2 text-2xl font-bold text-foreground">{employees.length}</div>
          <p className="text-[11px] text-muted-foreground mt-0.5">Permanent & active contracts</p>
        </div>

        <div className="rounded-xl border bg-card p-4 shadow-sm hover:border-border/80 hover:shadow-xs transition-all">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-medium">Permanent Staff</span>
            <UserCheck className="h-4 w-4 text-muted-foreground" />
          </div>
          <div className="mt-2 text-2xl font-bold text-foreground">
            {employees.filter((e) => e.employment_type === "permanent" || e.status === "active").length}
          </div>
          <p className="text-[11px] text-muted-foreground mt-0.5">Confirmed appointments</p>
        </div>

        <div className="rounded-xl border bg-card p-4 shadow-sm hover:border-border/80 hover:shadow-xs transition-all">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-medium">On Leave Today</span>
            <Calendar className="h-4 w-4 text-muted-foreground" />
          </div>
          <div className="mt-2 text-2xl font-bold text-foreground">
            {leaveApplications.filter((a) => a.status === "approved").length}
          </div>
          <p className="text-[11px] text-muted-foreground mt-0.5">Statutory leave approved</p>
        </div>

        <div className="rounded-xl border bg-card p-4 shadow-sm hover:border-border/80 hover:shadow-xs transition-all">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-medium">Under Probation</span>
            <Clock className="h-4 w-4 text-muted-foreground" />
          </div>
          <div className="mt-2 text-2xl font-bold text-foreground">
            {employees.filter((e) => e.employment_type === "probation" || e.status === "probation").length}
          </div>
          <p className="text-[11px] text-muted-foreground mt-0.5">3-Month evaluation window</p>
        </div>

        <div className="rounded-xl border bg-card p-4 shadow-sm hover:border-border/80 hover:shadow-xs transition-all">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-xs font-medium">Active Staff Loans</span>
            <DollarSign className="h-4 w-4 text-muted-foreground" />
          </div>
          <div className="mt-2 text-2xl font-bold text-foreground">
            {loans.filter((l) => l.status === "approved_active").length}
          </div>
          <p className="text-[11px] text-muted-foreground mt-0.5">Monthly payroll deduction</p>
        </div>
      </div>

      {/* Main Tabs */}
      <Tabs value={currentTab} onValueChange={handleTabChange} className="space-y-4">
        <TabsList className="bg-muted/60 p-1 flex-wrap h-auto">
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
            <DollarSign className="h-4 w-4" /> Staff Loans & Advances ({loans.length})
          </TabsTrigger>
        </TabsList>

        {/* ------------------------------------------------------------- */}
        {/* TAB 1: EMPLOYEES & STAFF MASTER REGISTER                      */}
        {/* ------------------------------------------------------------- */}
        <TabsContent value="employees" className="space-y-4">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-card p-3 rounded-xl border">
            <div className="relative w-full sm:w-72">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search staff by name or ID..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-9 h-9 text-xs"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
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
                    <th className="py-3.5 px-4">Full Name</th>
                    <th className="py-3.5 px-4">Department & Job Title</th>
                    <th className="py-3.5 px-4">Status</th>
                    <th className="py-3.5 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredEmployees.map((emp) => (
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
                          <div className="h-8 w-8 rounded-full bg-primary/10 text-primary font-bold text-xs flex items-center justify-center shrink-0 border border-primary/20">
                            {initials(emp.full_name)}
                          </div>
                          <div>
                            <span className="group-hover:text-primary transition-colors block">
                              {emp.full_name}
                            </span>
                            {emp.is_driver && (
                              <span className="inline-flex items-center text-[10px] font-semibold text-emerald-600 bg-emerald-500/10 px-1.5 py-0.2 rounded mt-0.5">
                                Fleet Driver
                              </span>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-foreground">{emp.designation}</div>
                        <div className="text-[11px] text-muted-foreground">{emp.department}</div>
                      </td>
                      <td className="py-3.5 px-4">
                        <Badge
                          variant="outline"
                          className={
                            emp.status === "active"
                              ? "bg-primary/10 text-primary border-primary/20 capitalize font-medium"
                              : emp.status === "probation"
                              ? "bg-amber-50 text-amber-700 border-amber-300 capitalize font-medium"
                              : emp.status === "on_leave"
                              ? "bg-blue-50 text-blue-700 border-blue-300 capitalize font-medium"
                              : "bg-rose-50 text-rose-700 border-rose-300 capitalize font-medium"
                          }
                        >
                          {emp.status.replace("_", " ")}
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
                            onClick={() => {
                              if (window.confirm(`Delete ${emp.full_name} from staff directory?`)) {
                                deleteHrEmployee(orgId, emp.id);
                                loadData();
                                toast.success("Employee removed");
                              }
                            }}
                            title="Delete"
                            className="h-8 w-8 p-0 text-destructive hover:bg-destructive/10"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </TabsContent>

        {/* ------------------------------------------------------------- */}
        {/* TAB 2: LEAVE TRACKING MATRIX (REPLICA OF SPREADSHEET IMAGES)  */}
        {/* ------------------------------------------------------------- */}
        <TabsContent value="leave" className="space-y-4">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-card p-3 rounded-xl border">
            <div>
              <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                <FileSpreadsheet className="h-4 w-4 text-muted-foreground" /> Annual & Statutory Leave Matrix
              </h3>
              <p className="text-xs text-muted-foreground">
                Annual (28 Days) • Compassionate (7 Days) • Sick Leave (126 Days) • Paternity (7 Days)
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={handleExportLeaveMatrixCsv} className="gap-2">
                <Download className="h-4 w-4" /> Export CSV
              </Button>
              <Button size="sm" onClick={() => window.print()} className="gap-2">
                <Printer className="h-4 w-4" /> Print Roster
              </Button>
            </div>
          </div>

          <div className="rounded-xl border bg-card overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead className="text-[11px] font-bold uppercase tracking-wider text-slate-800">
                  <tr className="border-b bg-slate-100">
                    <th className="py-2.5 px-3 border-r">S/N</th>
                    <th className="py-2.5 px-3 border-r min-w-[150px]">Employee Name</th>
                    <th className="py-2.5 px-3 border-r">Job Name</th>
                    <th className="py-2.5 px-3 border-r">Location</th>
                    <th className="py-2.5 px-3 border-r">Vacpack</th>
                    
                    {/* Annual Leave Header */}
                    <th className="py-2.5 px-3 bg-blue-100/70 text-blue-900 border-r text-center" colSpan={3}>
                      Annual Leave (28 Days)
                    </th>

                    {/* Compassionate Leave Header */}
                    <th className="py-2.5 px-3 bg-amber-100/70 text-amber-900 border-r text-center" colSpan={3}>
                      Compassionate (7 Days)
                    </th>

                    {/* Sick Leave Header */}
                    <th className="py-2.5 px-3 bg-rose-100/70 text-rose-900 border-r text-center" colSpan={3}>
                      Sick Leave (126 Days)
                    </th>

                    <th className="py-2.5 px-3 text-right">Action</th>
                  </tr>
                  <tr className="border-b bg-slate-50 text-[10px] text-muted-foreground">
                    <th className="py-1 px-3 border-r">#</th>
                    <th className="py-1 px-3 border-r">NAME</th>
                    <th className="py-1 px-3 border-r">TITLE</th>
                    <th className="py-1 px-3 border-r">STATION</th>
                    <th className="py-1 px-3 border-r">SCHEME</th>
                    
                    {/* Annual Columns */}
                    <th className="py-1 px-2 text-center border-r bg-blue-50/50">DUE</th>
                    <th className="py-1 px-2 text-center border-r bg-blue-50/50 font-bold text-rose-600">TAKEN</th>
                    <th className="py-1 px-2 text-center border-r bg-blue-50/50 font-bold text-foreground">BAL</th>

                    {/* Compassionate Columns */}
                    <th className="py-1 px-2 text-center border-r bg-amber-50/50">DUE</th>
                    <th className="py-1 px-2 text-center border-r bg-amber-50/50 font-bold text-rose-600">TAKEN</th>
                    <th className="py-1 px-2 text-center border-r bg-amber-50/50 font-bold text-foreground">BAL</th>

                    {/* Sick Leave Columns */}
                    <th className="py-1 px-2 text-center border-r bg-rose-50/50">DUE</th>
                    <th className="py-1 px-2 text-center border-r bg-rose-50/50 font-bold text-rose-600">TAKEN</th>
                    <th className="py-1 px-2 text-center border-r bg-rose-50/50 font-bold text-foreground">BAL</th>

                    <th className="py-1 px-3 text-right">LOG</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {leaveBalances.length === 0 ? (
                    <tr>
                      <td colSpan={15} className="py-8 text-center text-muted-foreground font-sans">
                        No registered staff records found. Add employees in the Staff Register to automatically track statutory leave balances.
                      </td>
                    </tr>
                  ) : (
                    leaveBalances.map((b, idx) => (
                    <tr key={b.id} className="hover:bg-muted/30 font-mono">
                      <td className="py-2.5 px-3 border-r text-muted-foreground font-sans">{idx + 1}</td>
                      <td className="py-2.5 px-3 border-r font-sans font-bold text-foreground">
                        {b.employee_name}
                      </td>
                      <td className="py-2.5 px-3 border-r font-sans text-muted-foreground">{b.job_name}</td>
                      <td className="py-2.5 px-3 border-r font-sans text-muted-foreground">{b.location_name}</td>
                      <td className="py-2.5 px-3 border-r font-sans text-[11px] text-muted-foreground">{b.vacpack_name}</td>

                      {/* Annual */}
                      <td className="py-2.5 px-2 text-center border-r">{b.annual_due}</td>
                      <td className="py-2.5 px-2 text-center border-r text-rose-600 font-bold">
                        {b.annual_taken > 0 ? b.annual_taken : "—"}
                      </td>
                      <td className="py-2.5 px-2 text-center border-r font-bold text-foreground">
                        {b.annual_balance}
                      </td>

                      {/* Compassionate */}
                      <td className="py-2.5 px-2 text-center border-r">{b.compassionate_due}</td>
                      <td className="py-2.5 px-2 text-center border-r text-rose-600 font-bold">
                        {b.compassionate_taken > 0 ? b.compassionate_taken : "—"}
                      </td>
                      <td className="py-2.5 px-2 text-center border-r font-bold text-foreground">
                        {b.compassionate_balance}
                      </td>

                      {/* Sick Leave */}
                      <td className="py-2.5 px-2 text-center border-r">{b.sick_due}</td>
                      <td className="py-2.5 px-2 text-center border-r text-rose-600 font-bold">
                        {b.sick_taken > 0 ? b.sick_taken : "—"}
                      </td>
                      <td className="py-2.5 px-2 text-center border-r font-bold text-foreground">
                        {b.sick_balance}
                      </td>

                      <td className="py-2.5 px-3 text-right">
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
                const first = employees[0];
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

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {leaveApplications.map((app) => (
              <div key={app.id} className="rounded-xl border bg-card p-4 space-y-3 shadow-sm hover:border-border/80 hover:shadow-xs transition-all">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-bold text-foreground">{app.application_number}</span>
                  <Badge
                    variant="outline"
                    className={
                      app.status === "approved"
                        ? "bg-primary/10 text-primary border-primary/20"
                        : app.status === "rejected"
                        ? "bg-rose-50 text-rose-700 border-rose-300"
                        : "bg-amber-50 text-amber-700 border-amber-300"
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
                    <span>{new Date(app.start_date).toLocaleDateString("en-GB")} to {new Date(app.end_date).toLocaleDateString("en-GB")}</span>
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
                        <CheckCircle2 className="h-3.5 w-3.5" /> Approve & Deduct
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleRejectLeave(app)}
                        className="gap-1.5 text-xs text-rose-600 border-rose-300 hover:bg-rose-50"
                      >
                        <X className="h-3.5 w-3.5" /> Reject
                      </Button>
                    </div>
                  ) : app.status === "approved" ? (
                    <span className="text-xs text-primary font-semibold flex items-center gap-1">
                      <CheckCircle2 className="h-3.5 w-3.5" /> Authorized
                    </span>
                  ) : (
                    <span className="text-xs text-rose-600 font-semibold flex items-center gap-1">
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
        </TabsContent>

        {/* ------------------------------------------------------------- */}
        {/* TAB 4: PROBATION EVALUATIONS (REPLICA OF IMAGE 4 FORM)        */}
        {/* ------------------------------------------------------------- */}
        <TabsContent value="probation" className="space-y-4">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-card p-3 rounded-xl border">
            <div>
              <h3 className="text-sm font-bold text-foreground">Probationary Period Evaluation Forms</h3>
              <p className="text-xs text-muted-foreground">
                5-Section statutory assessment under Tanzania Employment and Labour Relations Act 2004
              </p>
            </div>
            <Button
              onClick={() => {
                const probationer = employees.find((e) => e.employment_type === "probation") || employees[0];
                if (probationer) {
                  setProbationForm((prev) => ({
                    ...prev,
                    employee_id: probationer.employee_id,
                    employee_name: probationer.full_name,
                    job_title: probationer.designation,
                    department: probationer.department,
                  }));
                }
                setProbationModalOpen(true);
              }}
              className="gap-2 cursor-pointer"
            >
              <Plus className="h-4 w-4" /> Complete Evaluation Form
            </Button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {probations.map((prb) => (
              <div key={prb.id} className="rounded-xl border bg-card p-4 space-y-3 shadow-sm hover:border-border/80 hover:shadow-xs transition-all">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-bold text-foreground">{prb.evaluation_number}</span>
                  <Badge
                    variant="outline"
                    className={
                      prb.status === "confirmed_permanent"
                        ? "bg-primary/10 text-primary border-primary/20"
                        : prb.status === "probation_extended"
                        ? "bg-amber-50 text-amber-700 border-amber-300"
                        : "bg-blue-50 text-blue-700 border-blue-300"
                    }
                  >
                    {prb.status === "confirmed_permanent"
                      ? "Appointment Confirmed (Permanent)"
                      : prb.status === "probation_extended"
                      ? "Probation Extended"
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
                    <strong>{new Date(prb.probation_start_date).toLocaleDateString("en-GB")}</strong>
                  </div>
                  <div>
                    <span className="text-muted-foreground">End:</span>{" "}
                    <strong>{new Date(prb.probation_end_date).toLocaleDateString("en-GB")}</strong>
                  </div>
                  <div className="col-span-2 pt-1 border-t">
                    <span className="text-muted-foreground">Supervisor Rec:</span>{" "}
                    <strong className="text-primary">{prb.section_3_supervisor_evaluation.recommendation}</strong>
                  </div>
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
        </TabsContent>

        {/* ------------------------------------------------------------- */}
        {/* TAB 5: STAFF LOANS & SALARY ADVANCES                          */}
        {/* ------------------------------------------------------------- */}
        <TabsContent value="loans" className="space-y-4">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-card p-3 rounded-xl border">
            <div>
              <h3 className="text-sm font-bold text-foreground">Staff Loan & Salary Advance Applications</h3>
              <p className="text-xs text-muted-foreground">
                Formal company salary advances with irrevocable monthly payroll deduction authorization
              </p>
            </div>
            <Button
              onClick={() => {
                const first = employees[0];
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
                }
                setLoanModalOpen(true);
              }}
              className="gap-2 cursor-pointer"
            >
              <Plus className="h-4 w-4" /> New Loan Application
            </Button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {loans.map((ln) => (
              <div key={ln.id} className="rounded-xl border bg-card p-4 space-y-3 shadow-sm hover:border-border/80 hover:shadow-xs transition-all">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-bold text-foreground">{ln.loan_reference}</span>
                  <Badge
                    variant="outline"
                    className={
                      ln.status === "approved_active"
                        ? "bg-primary/10 text-primary border-primary/20"
                        : ln.status === "fully_repaid"
                        ? "bg-blue-50 text-blue-700 border-blue-300"
                        : ln.status === "rejected"
                        ? "bg-rose-50 text-rose-700 border-rose-300"
                        : "bg-amber-50 text-amber-700 border-amber-300"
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
                    <strong className="text-foreground">TZS {formatMoney(ln.loan_amount_tzs)}</strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Monthly Deduction:</span>
                    <strong className="text-primary">TZS {formatMoney(ln.monthly_deduction_tzs)} / mo</strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Remaining Balance:</span>
                    <strong className="text-rose-600">TZS {formatMoney(ln.remaining_balance_tzs)}</strong>
                  </div>
                  <div className="pt-1 text-[11px] text-muted-foreground truncate">
                    <strong>Purpose:</strong> {ln.purpose_of_loan}
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2 border-t">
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
                        className="gap-1 text-xs text-rose-600 border-rose-300 hover:bg-rose-50"
                      >
                        <X className="h-3.5 w-3.5" /> Reject
                      </Button>
                    </div>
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
            ))}
          </div>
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
                <Label className="text-xs">Employee ID *</Label>
                <Input
                  value={employeeForm.employee_id}
                  onChange={(e) => setEmployeeForm({ ...employeeForm, employee_id: e.target.value.toUpperCase() })}
                  placeholder="e.g. EMP-025 or DRV-014"
                  className="h-9 text-xs font-mono font-bold"
                  required
                />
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
                    <SelectItem value="contract">Fixed Contract</SelectItem>
                    <SelectItem value="casual">Casual / Daily</SelectItem>
                  </SelectContent>
                </Select>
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
                        url={editingEmployee.next_of_kin_1.photo_url}
                        alt="NOK 1"
                        className="h-full w-full object-cover"
                        fallbackIcon={<User className="h-5 w-5 text-muted-foreground" />}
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
                        url={editingEmployee.next_of_kin_2.photo_url}
                        alt="NOK 2"
                        className="h-full w-full object-cover"
                        fallbackIcon={<User className="h-5 w-5 text-muted-foreground" />}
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
              {employees.length > 0 && (
                <div className="space-y-1">
                  <Label className="text-xs">Quick Select Registered Employee</Label>
                  <Select
                    value={leaveAppForm.employee_id}
                    onValueChange={(val) => {
                      const emp = employees.find((e) => e.employee_id === val);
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
                    <SelectTrigger className="h-9 text-xs"><SelectValue placeholder="Select staff member..." /></SelectTrigger>
                    <SelectContent>
                      {employees.map((e) => (
                        <SelectItem key={e.id} value={e.employee_id}>
                          {e.full_name} ({e.employee_id})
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
                  onChange={(e) => setLeaveAppForm({ ...leaveAppForm, start_date: e.target.value })}
                  className="h-9 text-xs"
                  required
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs">End Date *</Label>
                <Input
                  type="date"
                  value={leaveAppForm.end_date}
                  onChange={(e) => setLeaveAppForm({ ...leaveAppForm, end_date: e.target.value })}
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
                {employees.length > 0 && (
                  <div>
                    <Label className="text-[11px]">Quick Select Registered Employee</Label>
                    <Select
                      value={probationForm.employee_id}
                      onValueChange={(val) => {
                        const emp = employees.find((e) => e.employee_id === val);
                        if (emp) {
                          setProbationForm((prev) => ({
                            ...prev,
                            employee_id: emp.employee_id,
                            employee_name: emp.full_name,
                            job_title: emp.designation,
                            department: emp.department,
                          }));
                        }
                      }}
                    >
                      <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Select staff..." /></SelectTrigger>
                      <SelectContent>
                        {employees.map((e) => (
                          <SelectItem key={e.id} value={e.employee_id}>
                            {e.full_name} ({e.employee_id})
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
              <span className="font-bold text-foreground uppercase">Section 3: Supervisor Ratings & Recommendation</span>
              <div className="grid gap-2 sm:grid-cols-2">
                <div>
                  <Label className="text-[11px]">Job Knowledge & Skills</Label>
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
              </div>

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

            {/* Section 5: CEO Approval */}
            <div className="p-3 bg-muted/30 rounded-lg space-y-2 border">
              <span className="font-bold text-foreground uppercase">Section 5: CEO's Final Decision</span>
              <div className="flex items-center gap-4">
                <Select value={probationForm.ceo_decision} onValueChange={(v: any) => setProbationForm({ ...probationForm, ceo_decision: v })}>
                  <SelectTrigger className="h-8 text-xs font-bold w-[160px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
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
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <DollarSign className="h-5 w-5 text-purple-600" />
              Staff Loan & Salary Advance Application
            </DialogTitle>
            <DialogDescription>
              Disbursement with automatic monthly payroll deduction.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmitLoan} className="space-y-4 pt-2">
            {employees.length > 0 && (
              <div className="space-y-1">
                <Label className="text-xs">Quick Select Registered Employee</Label>
                <Select
                  value={loanForm.employee_id}
                  onValueChange={(val) => {
                    const emp = employees.find((e) => e.employee_id === val);
                    if (emp) {
                      setLoanForm((prev) => ({
                        ...prev,
                        employee_id: emp.employee_id,
                        employee_name: emp.full_name,
                        department: emp.department,
                        designation: emp.designation,
                        basic_salary_tzs: emp.base_salary_tzs,
                        bank_or_mobile_account: emp.mobile_money_no || emp.phone,
                      }));
                    }
                  }}
                >
                  <SelectTrigger className="h-9 text-xs"><SelectValue placeholder="Select staff..." /></SelectTrigger>
                  <SelectContent>
                    {employees.map((e) => (
                      <SelectItem key={e.id} value={e.employee_id}>
                        {e.full_name} ({e.employee_id})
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

            <div className="space-y-2">
              <Label className="text-xs">Loan Amount (TZS)</Label>
              <Input
                type="number"
                value={loanForm.loan_amount_tzs}
                onChange={(e) => setLoanForm({ ...loanForm, loan_amount_tzs: Number(e.target.value) })}
                className="h-9 text-xs font-mono font-bold"
                required
              />
            </div>

            <div className="space-y-2">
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

            <div className="space-y-2">
              <Label className="text-xs">Purpose of Loan</Label>
              <Input
                value={loanForm.purpose_of_loan}
                onChange={(e) => setLoanForm({ ...loanForm, purpose_of_loan: e.target.value })}
                placeholder="e.g. School fees advance / Family medical emergency"
                className="h-9 text-xs"
                required
              />
            </div>

            <div className="p-3 bg-muted/40 rounded-lg text-xs space-y-1">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Monthly Salary Deduction:</span>
                <strong className="text-primary font-mono">
                  TZS {formatMoney(Math.round(loanForm.loan_amount_tzs / (loanForm.repayment_period_months || 1)))} / mo
                </strong>
              </div>
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setLoanModalOpen(false)}>Cancel</Button>
              <Button type="submit">Activate Loan & Deduction</Button>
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
              <DialogTitle className="flex items-center gap-2">
                <UserCheck className="h-5 w-5 text-primary" />
                Staff Dossier: {viewEmployee.full_name}
              </DialogTitle>
              <DialogDescription>
                Employee ID: {viewEmployee.employee_id} • {viewEmployee.department}
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-3.5 pt-2 text-xs">
              <div className="grid grid-cols-2 gap-2.5 bg-muted/30 p-3.5 rounded-xl border">
                <div>
                  <span className="text-muted-foreground text-[11px] block">Job Title:</span>
                  <div className="font-bold text-foreground text-sm">{viewEmployee.designation}</div>
                </div>
                <div>
                  <span className="text-muted-foreground text-[11px] block">Primary Phone:</span>
                  <div className="font-bold text-primary text-sm flex items-center gap-1">
                    <Phone className="h-3 w-3" />
                    {viewEmployee.phone}
                  </div>
                </div>
                {viewEmployee.email && (
                  <div>
                    <span className="text-muted-foreground text-[11px] block">Email Address:</span>
                    <div className="font-medium text-foreground">{viewEmployee.email}</div>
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
                  <div className="font-medium uppercase">{viewEmployee.employment_type}</div>
                </div>
                <div>
                  <span className="text-muted-foreground text-[11px] block">Base Salary:</span>
                  <div className="font-bold text-foreground">{formatMoney(viewEmployee.base_salary_tzs)}</div>
                </div>
                {viewEmployee.payment_method && (
                  <div className="col-span-2 grid grid-cols-2 gap-2 pt-2 border-t">
                    <div>
                      <span className="text-muted-foreground text-[11px] block">Payment Method:</span>
                      <div className="font-medium capitalize">{viewEmployee.payment_method.replace("_", " ")}</div>
                    </div>
                    <div>
                      <span className="text-muted-foreground text-[11px] block">Account / Number:</span>
                      <div className="font-mono text-foreground">
                        {viewEmployee.bank_account_no || viewEmployee.mobile_money_no || "—"}
                        {viewEmployee.bank_name ? ` (${viewEmployee.bank_name})` : ""}
                      </div>
                    </div>
                  </div>
                )}
                <div className="col-span-2 pt-2 border-t">
                  <span className="text-muted-foreground text-[11px] block">Permanent Residence & Location:</span>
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
                        url={viewEmployee.next_of_kin_1.photo_url}
                        alt={viewEmployee.next_of_kin_1.name}
                        className="h-full w-full object-cover"
                        fallbackIcon={<User className="h-6 w-6 text-muted-foreground" />}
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
                    <div className="text-muted-foreground text-[11px] mt-0.5">Phone: {viewEmployee.next_of_kin_1?.phone || "—"}</div>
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
                          url={viewEmployee.next_of_kin_2.photo_url}
                          alt={viewEmployee.next_of_kin_2.name}
                          className="h-full w-full object-cover"
                          fallbackIcon={<User className="h-6 w-6 text-muted-foreground" />}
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
                      <div className="text-muted-foreground text-[11px] mt-0.5">Phone: {viewEmployee.next_of_kin_2.phone || "—"}</div>
                      <div className="text-muted-foreground text-[11px]">Address: {viewEmployee.next_of_kin_2.address || "—"}</div>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <DialogFooter className="flex items-center justify-between sm:justify-between w-full">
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
              <Button onClick={() => setViewEmployee(null)}>Close</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
