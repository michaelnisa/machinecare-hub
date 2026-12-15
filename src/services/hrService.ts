import { supabase } from "@/integrations/supabase/client";

/**
 * Human Resources (HR) & Personnel Management Service
 * Supports:
 * - Employee & Driver Master Registration (Dual NOK + Residential Addresses)
 * - Statutory Leave Tracking Matrix (Annual 28 days, Compassionate 7 days, Sick Leave 126 days, Paternity/Maternity)
 * - Staff Leave Application Workflow & Approvals
 * - 5-Section Probationary Period Evaluation
 * - Staff Loan & Salary Advance Repayment Tracking
 * - Cloud synchronization via public.hr_records so GM, HR, and all org members see identical data
 */

export interface NextOfKinInfo {
  name: string;
  relation: string;
  phone: string;
  address: string;
  nida?: string;
  photo_url?: string;
}

export type EmploymentType = "permanent" | "probation" | "three_year_contract" | "renew_contract" | "casual";

export const EMPLOYMENT_TYPE_LABELS: Record<EmploymentType, string> = {
  permanent: "Permanent Appointment",
  probation: "Probation (3 Months)",
  three_year_contract: "3 Year Contract",
  renew_contract: "Renew Contract",
  casual: "Casual / Daily",
};

export function normalizeEmploymentType(type?: string | null): EmploymentType {
  const key = String(type || "permanent").toLowerCase().trim();
  if (key === "contract" || key === "fixed_contract" || key === "3_year_contract" || key === "three_year_contract") {
    return "three_year_contract";
  }
  if (key in EMPLOYMENT_TYPE_LABELS) return key as EmploymentType;
  return "permanent";
}

export function formatEmploymentType(type?: string | null): string {
  const normalized = normalizeEmploymentType(type);
  return EMPLOYMENT_TYPE_LABELS[normalized];
}

export interface HrEmployee {
  id: string;
  organisation_id?: string;
  employee_id: string;
  full_name: string;
  department: string;
  designation: string;
  employment_type: EmploymentType;
  location: string;
  phone: string;
  email?: string;
  nida_number?: string;
  residential_address: string;
  date_of_joining: string;
  probation_end_date?: string;
  base_salary_tzs: number;
  payment_method: "bank" | "mpesa" | "airtel_money" | "cash";
  bank_name?: string;
  bank_account_no?: string;
  mobile_money_no?: string;
  status: "active" | "on_leave" | "probation" | "suspended" | "terminated";
  next_of_kin_1: NextOfKinInfo;
  next_of_kin_2?: NextOfKinInfo;
  is_driver?: boolean;
  driver_id?: string;
  notes?: string;
  created_at: string;
}

export interface LeaveBalanceRecord {
  id: string;
  employee_id: string;
  employee_name: string;
  job_name: string;
  location_name: string;
  vacpack_name: string; // e.g. "Tanzania Standard Holiday"
  
  // Annual Leave (Standard: 28 Days)
  annual_due: number;
  annual_taken: number;
  annual_balance: number;

  // Compassionate Leave (Standard: 7 Days)
  compassionate_due: number;
  compassionate_taken: number;
  compassionate_balance: number;

  // Sick Leave (Statutory ELRA Tanzania: 126 Days: 63 Full Pay, 63 Half Pay)
  sick_due: number;
  sick_taken: number;
  sick_balance: number;

  // Paternity Leave (Standard: 7 Days)
  paternity_due: number;
  paternity_taken: number;
  paternity_balance: number;

  // Maternity Leave (Standard: 84 Days)
  maternity_due: number;
  maternity_taken: number;
  maternity_balance: number;

  updated_at?: string;
}

export interface LeaveApplication {
  id: string;
  application_number: string;
  employee_id: string;
  employee_name: string;
  department: string;
  designation: string;
  leave_type: "Annual leave" | "Sick leave" | "Maternity leave" | "Paternity leave" | "Compassionate leave";
  start_date: string;
  end_date: string;
  number_of_days: number;
  reason_for_leave: string;
  phone_number: string;
  email_address: string;
  emergency_contact_name: string;
  emergency_contact_phone: string;
  supervisor_approval: {
    supervisor_name: string;
    signature?: string;
    date?: string;
    status: "pending" | "approved" | "rejected";
    comments?: string;
  };
  hr_approval: {
    hr_name: string;
    signature?: string;
    date?: string;
    status: "pending" | "approved" | "rejected";
    comments?: string;
  };
  status: "pending_supervisor" | "pending_hr" | "approved" | "rejected";
  created_at: string;
}

export interface ProbationEvaluation {
  id: string;
  evaluation_number: string;
  employee_id: string;
  employee_name: string;
  job_title: string;
  department: string;
  probation_start_date: string;
  probation_end_date: string;
  section_2_self_assessment: {
    key_achievements: string;
    challenges_encountered: string;
    employee_signature?: string;
    date?: string;
  };
  section_3_supervisor_evaluation: {
    job_knowledge_rating: "Excellent" | "Satisfactory" | "Needs Improvement";
    quality_of_work_rating: "Excellent" | "Satisfactory" | "Needs Improvement";
    attendance_rating: "Excellent" | "Satisfactory" | "Needs Improvement";
    teamwork_rating: "Excellent" | "Satisfactory" | "Needs Improvement";
    recommendation: "Confirm Appointment (Permanent)" | "Extend Probation Period" | "Terminate Contract";
    extension_duration_months?: number;
    supervisor_comments: string;
    supervisor_name: string;
    supervisor_signature?: string;
    date?: string;
  };
  section_4_hr_review: {
    hr_officer_name: string;
    compliance_comments: string;
    hr_signature?: string;
    date?: string;
  };
  operations_manager_review?: {
    manager_name: string;
    comments: string;
    signature?: string;
    date?: string;
  };
  section_5_ceo_approval: {
    ceo_name: string;
    final_decision: "Approved" | "Disapproved" | "Pending";
    ceo_comments: string;
    ceo_signature?: string;
    date?: string;
  };
  status: "draft" | "under_review" | "confirmed_permanent" | "probation_extended" | "contract_terminated";
  created_at: string;
}

export interface StaffLoanRecord {
  id: string;
  loan_reference: string;
  employee_id: string;
  employee_name: string;
  department: string;
  designation: string;
  basic_salary_tzs: number;
  loan_amount_tzs: number;
  purpose_of_loan: string;
  repayment_period_months: number;
  monthly_deduction_tzs: number;
  amount_repaid_tzs: number;
  remaining_balance_tzs: number;
  payment_disbursement_channel: "bank" | "mpesa" | "airtel_money" | "cash";
  bank_or_mobile_account: string;
  applicant_signature?: string;
  applicant_date?: string;
  supervisor_name?: string;
  supervisor_status?: "pending" | "approved" | "rejected";
  hr_name?: string;
  hr_status?: "pending" | "approved" | "rejected";
  finance_approver?: string;
  finance_status?: "pending" | "approved" | "rejected";
  status: "pending_approval" | "approved_active" | "rejected" | "fully_repaid";
  created_at: string;
}

// -------------------------------------------------------------
// Sample Initial Data (Matching User's Uploaded Operational Sheets)
// -------------------------------------------------------------

export const DEFAULT_HR_EMPLOYEES: HrEmployee[] = [
  {
    id: "emp-001",
    employee_id: "EMP-001",
    full_name: "Farida A. Mwaimu",
    department: "Administration & HR",
    designation: "HR Officer",
    employment_type: "permanent",
    location: "Dar-es-salaam",
    phone: "+255 754 889 011",
    email: "farida.mwaimu@logistixware.co.tz",
    nida_number: "19890412-14110-00001-20",
    residential_address: "Mikocheni B, Mwinyijuma Road, Plot 14, Dar es Salaam",
    date_of_joining: "2023-01-15",
    base_salary_tzs: 1450000,
    payment_method: "bank",
    bank_name: "CRDB Bank",
    bank_account_no: "0152499182300",
    status: "active",
    next_of_kin_1: {
      name: "Ahmed K. Mwaimu",
      relation: "Spouse",
      phone: "+255 784 112 334",
      address: "Mikocheni B, Plot 14, Dar es Salaam",
      nida: "19850611-14110-00003-18",
    },
    next_of_kin_2: {
      name: "Salma A. Mwaimu",
      relation: "Sibling",
      phone: "+255 713 556 778",
      address: "Sinza Mori, Dar es Salaam",
    },
    created_at: "2023-01-15T08:00:00Z",
  },
  {
    id: "emp-002",
    employee_id: "EMP-002",
    full_name: "Gilseeda George Mkwama",
    department: "Finance & Accounts",
    designation: "Finance Manager",
    employment_type: "permanent",
    location: "Dar-es-salaam",
    phone: "+255 767 990 221",
    email: "gilseeda.mkwama@logistixware.co.tz",
    nida_number: "19841103-21110-00002-14",
    residential_address: "Mbezi Beach Africana, Plot 45, Dar es Salaam",
    date_of_joining: "2022-06-01",
    base_salary_tzs: 2800000,
    payment_method: "bank",
    bank_name: "NMB Bank",
    bank_account_no: "20810055291",
    status: "active",
    next_of_kin_1: {
      name: "Neema G. Mkwama",
      relation: "Spouse",
      phone: "+255 754 443 219",
      address: "Mbezi Beach Africana, Plot 45, Dar es Salaam",
      nida: "19870814-21110-00004-22",
    },
    next_of_kin_2: {
      name: "George E. Mkwama",
      relation: "Parent",
      phone: "+255 784 667 889",
      address: "Iringa Town, Gangilonga",
    },
    created_at: "2022-06-01T08:00:00Z",
  },
  {
    id: "emp-003",
    employee_id: "EMP-003",
    full_name: "Mwajuma Seif",
    department: "Fleet Operations",
    designation: "Assistant Operation",
    employment_type: "permanent",
    location: "Dar-es-salaam",
    phone: "+255 718 223 344",
    email: "mwajuma.seif@logistixware.co.tz",
    residential_address: "Kigamboni, Ferry Area, Dar es Salaam",
    date_of_joining: "2023-09-01",
    base_salary_tzs: 1100000,
    payment_method: "mpesa",
    mobile_money_no: "+255 718 223 344",
    status: "active",
    next_of_kin_1: {
      name: "Seif Rashid",
      relation: "Parent",
      phone: "+255 754 990 011",
      address: "Kigamboni, Dar es Salaam",
    },
    created_at: "2023-09-01T08:00:00Z",
  },
  {
    id: "emp-004",
    employee_id: "EMP-004",
    full_name: "Godson Nyiti",
    department: "Fleet Operations",
    designation: "Operation Officer",
    employment_type: "permanent",
    location: "Dar-es-salaam",
    phone: "+255 755 334 455",
    residential_address: "Tabata Segerea, Dar es Salaam",
    date_of_joining: "2023-03-10",
    base_salary_tzs: 1300000,
    payment_method: "bank",
    bank_name: "CRDB Bank",
    bank_account_no: "0152498711200",
    status: "active",
    next_of_kin_1: {
      name: "Grace Nyiti",
      relation: "Spouse",
      phone: "+255 784 556 123",
      address: "Tabata Segerea, Dar es Salaam",
    },
    created_at: "2023-03-10T08:00:00Z",
  },
  {
    id: "emp-005",
    employee_id: "EMP-005",
    full_name: "Ernest Mkongo",
    department: "Procurement & Stores",
    designation: "Assistant Procure",
    employment_type: "permanent",
    location: "Dar-es-salaam",
    phone: "+255 769 112 889",
    residential_address: "Kimara Mwisho, Morogoro Road, Dar es Salaam",
    date_of_joining: "2023-11-01",
    base_salary_tzs: 950000,
    payment_method: "mpesa",
    mobile_money_no: "+255 769 112 889",
    status: "active",
    next_of_kin_1: {
      name: "Beatrice Mkongo",
      relation: "Sibling",
      phone: "+255 754 223 990",
      address: "Kimara Mwisho, Dar es Salaam",
    },
    created_at: "2023-11-01T08:00:00Z",
  },
  {
    id: "emp-006",
    employee_id: "EMP-006",
    full_name: "Christopher Mtwoye",
    department: "Fleet Operations",
    designation: "Yard Supervisor",
    employment_type: "permanent",
    location: "Dar-es-salaam",
    phone: "+255 782 445 678",
    residential_address: "Kurasini, Shimo la Udongo, Dar es Salaam",
    date_of_joining: "2022-01-20",
    base_salary_tzs: 1250000,
    payment_method: "bank",
    bank_name: "CRDB Bank",
    bank_account_no: "0152488390112",
    status: "active",
    next_of_kin_1: {
      name: "Joyce Mtwoye",
      relation: "Spouse",
      phone: "+255 754 667 890",
      address: "Kurasini, Dar es Salaam",
    },
    created_at: "2022-01-20T08:00:00Z",
  },
  {
    id: "emp-007",
    employee_id: "DRV-001",
    full_name: "Ally Uledi",
    department: "Fleet Operations",
    designation: "Driver",
    employment_type: "permanent",
    location: "Dar-es-salaam",
    phone: "+255 754 332 110",
    nida_number: "19880214-11110-00002-19",
    residential_address: "Mbagala Kuu, Plot 12, Dar es Salaam",
    date_of_joining: "2021-04-10",
    base_salary_tzs: 850000,
    payment_method: "mpesa",
    mobile_money_no: "+255 754 332 110",
    status: "active",
    is_driver: true,
    next_of_kin_1: {
      name: "Fatuma Ally",
      relation: "Spouse",
      phone: "+255 713 998 776",
      address: "Mbagala Kuu, Plot 12, Dar es Salaam",
      nida: "19910520-11110-00004-21",
    },
    next_of_kin_2: {
      name: "Uledi Ramadhan",
      relation: "Parent",
      phone: "+255 784 112 009",
      address: "Morogoro Town, Msamvu",
    },
    created_at: "2021-04-10T08:00:00Z",
  },
  {
    id: "emp-008",
    employee_id: "DRV-002",
    full_name: "Bornphace Mwakorobo",
    department: "Fleet Operations",
    designation: "Driver",
    employment_type: "permanent",
    location: "Dar-es-salaam",
    phone: "+255 768 554 433",
    residential_address: "Gongo la Mboto, Ulongoni, Dar es Salaam",
    date_of_joining: "2021-08-15",
    base_salary_tzs: 850000,
    payment_method: "bank",
    bank_name: "NMB Bank",
    bank_account_no: "20810044910",
    status: "active",
    is_driver: true,
    next_of_kin_1: {
      name: "Hilda Mwakorobo",
      relation: "Spouse",
      phone: "+255 755 221 345",
      address: "Gongo la Mboto, Dar es Salaam",
    },
    created_at: "2021-08-15T08:00:00Z",
  },
  {
    id: "emp-009",
    employee_id: "EMP-009",
    full_name: "Jeremiah Mwakibete",
    department: "Workshop & Engineering",
    designation: "Mechanic",
    employment_type: "permanent",
    location: "Dar-es-salaam",
    phone: "+255 784 667 112",
    residential_address: "Vingunguti Industrial Area, Dar es Salaam",
    date_of_joining: "2022-03-01",
    base_salary_tzs: 1150000,
    payment_method: "bank",
    bank_name: "CRDB Bank",
    bank_account_no: "0152488910023",
    status: "active",
    next_of_kin_1: {
      name: "Rehema Mwakibete",
      relation: "Spouse",
      phone: "+255 754 119 887",
      address: "Vingunguti, Dar es Salaam",
    },
    created_at: "2022-03-01T08:00:00Z",
  },
  {
    id: "emp-010",
    employee_id: "EMP-010",
    full_name: "Kelvin M. Mwita",
    department: "Workshop & Engineering",
    designation: "Junior Auto Electrician",
    employment_type: "probation",
    location: "Dar-es-salaam",
    phone: "+255 756 778 990",
    residential_address: "Yombo Vituka, Temeke, Dar es Salaam",
    date_of_joining: "2026-09-01",
    probation_end_date: "2026-12-01",
    base_salary_tzs: 750000,
    payment_method: "mpesa",
    mobile_money_no: "+255 756 778 990",
    status: "probation",
    next_of_kin_1: {
      name: "Mwita Marwa",
      relation: "Parent",
      phone: "+255 784 332 119",
      address: "Tarime / Dar es Salaam",
    },
    next_of_kin_2: {
      name: "Chacha Mwita",
      relation: "Sibling",
      phone: "+255 712 445 667",
      address: "Yombo Vituka, Dar es Salaam",
    },
    created_at: "2026-09-01T08:00:00Z",
  },
];

export const DEFAULT_LEAVE_BALANCES: LeaveBalanceRecord[] = [
  {
    id: "lb-001",
    employee_id: "EMP-001",
    employee_name: "Farida A. Mwaimu",
    job_name: "HR Officer",
    location_name: "Dar-es-salaam",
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
    paternity_due: 0,
    paternity_taken: 0,
    paternity_balance: 0,
    maternity_due: 84,
    maternity_taken: 0,
    maternity_balance: 84,
  },
  {
    id: "lb-002",
    employee_id: "EMP-002",
    employee_name: "Gilseeda George Mkwama",
    job_name: "Finance Manager",
    location_name: "Dar-es-salaam",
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
    maternity_due: 0,
    maternity_taken: 0,
    maternity_balance: 0,
  },
  {
    id: "lb-003",
    employee_id: "EMP-003",
    employee_name: "Mwajuma Seif",
    job_name: "Assistant Operation",
    location_name: "Dar-es-salaam",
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
    paternity_due: 0,
    paternity_taken: 0,
    paternity_balance: 0,
    maternity_due: 84,
    maternity_taken: 0,
    maternity_balance: 84,
  },
  {
    id: "lb-004",
    employee_id: "EMP-004",
    employee_name: "Godson Nyiti",
    job_name: "Operation Officer",
    location_name: "Dar-es-salaam",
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
    maternity_due: 0,
    maternity_taken: 0,
    maternity_balance: 0,
  },
  {
    id: "lb-005",
    employee_id: "EMP-005",
    employee_name: "Ernest Mkongo",
    job_name: "Assistant Procure",
    location_name: "Dar-es-salaam",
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
    maternity_due: 0,
    maternity_taken: 0,
    maternity_balance: 0,
  },
  {
    id: "lb-006",
    employee_id: "EMP-006",
    employee_name: "Christopher Mtwoye",
    job_name: "Yard Supervisor",
    location_name: "Dar-es-salaam",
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
    maternity_due: 0,
    maternity_taken: 0,
    maternity_balance: 0,
  },
  {
    id: "lb-007",
    employee_id: "DRV-001",
    employee_name: "Ally Uledi",
    job_name: "Driver",
    location_name: "Dar-es-salaam",
    vacpack_name: "Tanzania Standard Holiday",
    annual_due: 28,
    annual_taken: 14,
    annual_balance: 14,
    compassionate_due: 7,
    compassionate_taken: 0,
    compassionate_balance: 7,
    sick_due: 126,
    sick_taken: 0,
    sick_balance: 126,
    paternity_due: 7,
    paternity_taken: 0,
    paternity_balance: 7,
    maternity_due: 0,
    maternity_taken: 0,
    maternity_balance: 0,
  },
  {
    id: "lb-008",
    employee_id: "DRV-002",
    employee_name: "Bornphace Mwakorobo",
    job_name: "Driver",
    location_name: "Dar-es-salaam",
    vacpack_name: "Tanzania Standard Holiday",
    annual_due: 28,
    annual_taken: 28,
    annual_balance: 0,
    compassionate_due: 7,
    compassionate_taken: 0,
    compassionate_balance: 7,
    sick_due: 126,
    sick_taken: 0,
    sick_balance: 126,
    paternity_due: 7,
    paternity_taken: 0,
    paternity_balance: 7,
    maternity_due: 0,
    maternity_taken: 0,
    maternity_balance: 0,
  },
  {
    id: "lb-009",
    employee_id: "EMP-009",
    employee_name: "Jeremiah Mwakibete",
    job_name: "Mechanic",
    location_name: "Dar-es-salaam",
    vacpack_name: "Tanzania Standard Holiday",
    annual_due: 28,
    annual_taken: 0,
    annual_balance: 28,
    compassionate_due: 7,
    compassionate_taken: 7,
    compassionate_balance: 0,
    sick_due: 126,
    sick_taken: 0,
    sick_balance: 126,
    paternity_due: 7,
    paternity_taken: 0,
    paternity_balance: 7,
    maternity_due: 0,
    maternity_taken: 0,
    maternity_balance: 0,
  },
];

export const DEFAULT_LEAVE_APPLICATIONS: LeaveApplication[] = [
  {
    id: "lapp-001",
    application_number: "LAPP-2026-001",
    employee_id: "DRV-001",
    employee_name: "Ally Uledi",
    department: "Fleet Operations",
    designation: "Heavy Commercial Driver",
    leave_type: "Annual leave",
    start_date: "2026-12-05",
    end_date: "2026-12-19",
    number_of_days: 14,
    reason_for_leave: "Family annual holiday and farm harvesting in Morogoro",
    phone_number: "+255 754 332 110",
    email_address: "ally.uledi@logistixware.co.tz",
    emergency_contact_name: "Fatuma Ally",
    emergency_contact_phone: "+255 713 998 776",
    supervisor_approval: {
      supervisor_name: "Christopher Mtwoye",
      signature: "C. Mtwoye",
      date: "2026-11-28",
      status: "approved",
      comments: "Recommended. Relief driver assigned to T 915 DBM.",
    },
    hr_approval: {
      hr_name: "Farida A. Mwaimu",
      signature: "F. Mwaimu",
      date: "2026-11-29",
      status: "approved",
      comments: "Leave balance verified: 14 days deducted from 28 statutory entitlement.",
    },
    status: "approved",
    created_at: "2026-11-27T10:15:00Z",
  },
  {
    id: "lapp-002",
    application_number: "LAPP-2026-002",
    employee_id: "EMP-003",
    employee_name: "Mwajuma Seif",
    department: "Fleet Operations",
    designation: "Assistant Operation",
    leave_type: "Compassionate leave",
    start_date: "2026-12-01",
    end_date: "2026-12-04",
    number_of_days: 4,
    reason_for_leave: "Bereavement in immediate family",
    phone_number: "+255 718 223 344",
    email_address: "mwajuma.seif@logistixware.co.tz",
    emergency_contact_name: "Seif Rashid",
    emergency_contact_phone: "+255 754 990 011",
    supervisor_approval: {
      supervisor_name: "Godson Nyiti",
      signature: "G. Nyiti",
      date: "2026-11-30",
      status: "approved",
      comments: "Approved with sympathy. Urgent release.",
    },
    hr_approval: {
      hr_name: "Farida A. Mwaimu",
      status: "pending",
    },
    status: "pending_hr",
    created_at: "2026-11-30T09:00:00Z",
  },
];

export const DEFAULT_PROBATION_EVALUATIONS: ProbationEvaluation[] = [
  {
    id: "prb-001",
    evaluation_number: "PRB-2026-001",
    employee_id: "EMP-010",
    employee_name: "Kelvin M. Mwita",
    job_title: "Junior Auto Electrician",
    department: "Workshop & Engineering",
    probation_start_date: "2026-09-01",
    probation_end_date: "2026-12-01",
    section_2_self_assessment: {
      key_achievements: "Overhauled wiring harnesses on 4 Howo prime movers, diagnosed ECU telematics drops on 6 fleet assets, and maintained 100% attendance during shift rosters.",
      challenges_encountered: "Required additional technical guidance on CAN-bus diagnostic scanners for Euro 4/5 Mercedes Actros.",
      employee_signature: "K. Mwita",
      date: "2026-11-25",
    },
    section_3_supervisor_evaluation: {
      job_knowledge_rating: "Excellent",
      quality_of_work_rating: "Satisfactory",
      attendance_rating: "Excellent",
      teamwork_rating: "Excellent",
      recommendation: "Confirm Appointment (Permanent)",
      supervisor_comments: "Demonstrated remarkable discipline, rapid technical learning, and strong synergy with senior diesel mechanics. Highly recommended for permanent appointment.",
      supervisor_name: "Jeremiah Mwakibete",
      supervisor_signature: "J. Mwakibete",
      date: "2026-11-27",
    },
    section_4_hr_review: {
      hr_officer_name: "Farida A. Mwaimu",
      compliance_comments: "Evaluation conducted within statutory 3-month probation window under Tanzania Employment and Labour Relations Act (ELRA) 2004. Compliance fully certified.",
      hr_signature: "F. Mwaimu",
      date: "2026-11-28",
    },
    section_5_ceo_approval: {
      ceo_name: "Managing Director",
      final_decision: "Approved",
      ceo_comments: "Approved. Issue formal letter of permanent appointment with standard health insurance enrollment.",
      ceo_signature: "MD / CEO",
      date: "2026-11-29",
    },
    status: "confirmed_permanent",
    created_at: "2026-11-25T14:30:00Z",
  },
];

export const DEFAULT_STAFF_LOANS: StaffLoanRecord[] = [
  {
    id: "loan-001",
    loan_reference: "LN-2026-001",
    employee_id: "DRV-001",
    employee_name: "Ally Uledi",
    department: "Fleet Operations",
    designation: "Heavy Commercial Driver",
    basic_salary_tzs: 850000,
    loan_amount_tzs: 600000,
    purpose_of_loan: "School fees advance for children starting high school term",
    repayment_period_months: 3,
    monthly_deduction_tzs: 200000,
    amount_repaid_tzs: 400000,
    remaining_balance_tzs: 200000,
    payment_disbursement_channel: "mpesa",
    bank_or_mobile_account: "+255 754 332 110",
    applicant_signature: "A. Uledi",
    applicant_date: "2026-09-02",
    supervisor_name: "Christopher Mtwoye",
    supervisor_status: "approved",
    hr_name: "Farida A. Mwaimu",
    hr_status: "approved",
    finance_approver: "Gilseeda George Mkwama",
    finance_status: "approved",
    status: "approved_active",
    created_at: "2026-09-02T11:00:00Z",
  },
];

// -------------------------------------------------------------
// Data Access & Synchronization APIs
// -------------------------------------------------------------

export const MOCK_HR_EMP_IDS = new Set(["emp-001", "emp-002", "emp-003", "emp-004", "emp-005", "emp-006", "emp-007", "emp-008", "emp-009", "emp-010"]);
export const MOCK_HR_EMP_NAMES = new Set([
  "Farida A. Mwaimu",
  "Rashid S. Mwinyi",
  "Mwajuma Seif",
  "Godson Nyiti",
  "Ernest Mkongo",
  "Christopher Mtwoye",
  "Jumanne Khalfan",
  "Beatrice Lema",
  "Jeremiah Mwakibete",
  "Kelvin M. Mwita",
  "Mock Farida",
]);

export const MOCK_LEAVE_APP_IDS = new Set(["lapp-001", "lapp-002", "lv-app-001", "lv-app-002"]);
export const MOCK_PROBATION_IDS = new Set(["prb-001", "prb-002"]);
export const MOCK_LOAN_IDS = new Set(["loan-001", "loan-002"]);
export const MOCK_BAL_IDS = new Set(["lb-001", "lb-002", "lb-003", "lb-004", "lb-005", "lb-006", "lb-007", "lb-008", "lb-009"]);

export function isLogistixwareOrg(orgId?: string | null): boolean {
  if (!orgId) return false;
  if (orgId === "df6b0c4b-e56b-4694-838a-0381eb480043") return true;
  const lower = orgId.toLowerCase();
  return lower.includes("logistix") || lower.includes("logistics ware");
}

type HrEntityType = "employee" | "leave_balance" | "leave_application" | "probation" | "staff_loan";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuidOrg(orgId?: string | null): orgId is string {
  return Boolean(orgId && UUID_RE.test(orgId.trim()));
}

function upsertHrCloudRecord(orgId: string, entityType: HrEntityType, recordId: string, payload: unknown): void {
  if (!isUuidOrg(orgId) || !recordId) return;
  (supabase as any)
    .from("hr_records")
    .upsert(
      {
        organisation_id: orgId,
        entity_type: entityType,
        record_id: recordId,
        payload,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "organisation_id,entity_type,record_id" },
    )
    .then(({ error }: any) => {
      if (error) console.warn(`HR cloud sync (${entityType}) notice:`, error.message);
    })
    .catch((err: any) => {
      console.warn(`HR cloud sync (${entityType}) notice:`, err);
    });
}

function deleteHrCloudRecord(orgId: string, entityType: HrEntityType, recordId: string): void {
  if (!isUuidOrg(orgId) || !recordId) return;
  (supabase as any)
    .from("hr_records")
    .delete()
    .eq("organisation_id", orgId)
    .eq("entity_type", entityType)
    .eq("record_id", recordId)
    .then(({ error }: any) => {
      if (error) console.warn(`HR cloud delete (${entityType}) notice:`, error.message);
    })
    .catch((err: any) => {
      console.warn(`HR cloud delete (${entityType}) notice:`, err);
    });
}

export async function syncHrDataFromCloud(orgId: string): Promise<boolean> {
  if (typeof window === "undefined" || !isUuidOrg(orgId)) return false;
  try {
    const { data, error } = await (supabase as any)
      .from("hr_records")
      .select("entity_type, record_id, payload, updated_at")
      .eq("organisation_id", orgId)
      .order("updated_at", { ascending: false });

    if (error || !Array.isArray(data)) return false;

    const grouped: Record<HrEntityType, any[]> = {
      employee: [],
      leave_balance: [],
      leave_application: [],
      probation: [],
      staff_loan: [],
    };

    for (const row of data) {
      const t = row?.entity_type as HrEntityType;
      if (t && grouped[t] && row?.payload) {
        grouped[t].push(row.payload);
      }
    }

    const probationCleanKey = `mc_hr_probation_clean_v1_${orgId}`;
    const probationAlreadyCleaned = localStorage.getItem(probationCleanKey) === "1";
    if (!probationAlreadyCleaned) {
      grouped.probation = [];
      localStorage.setItem(`mc_hr_probations_${orgId}`, JSON.stringify([]));
      localStorage.setItem(probationCleanKey, "1");
      try {
        await (supabase as any)
          .from("hr_records")
          .delete()
          .eq("organisation_id", orgId)
          .eq("entity_type", "probation");
      } catch {
        // ignore network errors during one-time probation reset
      }
    }

    const storageMap: { type: HrEntityType; key: string; localGetter: () => any[] }[] = [
      { type: "employee", key: `mc_hr_employees_${orgId}`, localGetter: () => getHrEmployees(orgId) },
      { type: "leave_balance", key: `mc_hr_leaves_${orgId}`, localGetter: () => getLeaveBalances(orgId) },
      { type: "leave_application", key: `mc_hr_leave_apps_${orgId}`, localGetter: () => getLeaveApplications(orgId) },
      { type: "probation", key: `mc_hr_probations_${orgId}`, localGetter: () => getProbationEvaluations(orgId) },
      { type: "staff_loan", key: `mc_hr_loans_${orgId}`, localGetter: () => getStaffLoans(orgId) },
    ];

    const seededKey = `mc_hr_cloud_seeded_${orgId}`;
    const alreadySyncedBefore = localStorage.getItem(seededKey) === "1";
    const toMigrate: { organisation_id: string; entity_type: HrEntityType; record_id: string; payload: any; updated_at: string }[] = [];

    for (const entry of storageMap) {
      const cloudList = grouped[entry.type];
      if (cloudList.length > 0) {
        localStorage.setItem(entry.key, JSON.stringify(cloudList));
      } else if (alreadySyncedBefore) {
        // Cloud is authoritative after initial migration so deletions propagate live across GM & HR
        localStorage.setItem(entry.key, JSON.stringify([]));
      } else {
        // First-time sync on a browser that may have legacy local records (e.g. GM's browser) — backfill once to cloud
        const localList = entry.localGetter();
        const isLogistix = isLogistixwareOrg(orgId);
        const nonMockLocal = localList.filter((item: any) => {
          if (!item?.id) return false;
          if (!isLogistix) return true;
          return (
            !MOCK_HR_EMP_IDS.has(item.id) &&
            !MOCK_BAL_IDS.has(item.id) &&
            !MOCK_LEAVE_APP_IDS.has(item.id) &&
            !MOCK_PROBATION_IDS.has(item.id) &&
            !MOCK_LOAN_IDS.has(item.id)
          );
        });
        for (const item of nonMockLocal) {
          toMigrate.push({
            organisation_id: orgId,
            entity_type: entry.type,
            record_id: String(item.id),
            payload: item,
            updated_at: new Date().toISOString(),
          });
        }
      }
    }

    if (toMigrate.length > 0) {
      await (supabase as any)
        .from("hr_records")
        .upsert(toMigrate, { onConflict: "organisation_id,entity_type,record_id" });
    }
    localStorage.setItem(seededKey, "1");

    notifyHrUpdated();
    return true;
  } catch (err) {
    console.warn("syncHrDataFromCloud notice:", err);
    return false;
  }
}

export function getHrEmployees(orgId: string): HrEmployee[] {
  const isLogistix = isLogistixwareOrg(orgId);
  if (typeof window === "undefined") return isLogistix ? [] : DEFAULT_HR_EMPLOYEES;
  const key = `mc_hr_employees_${orgId || "default"}`;
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        if (isLogistix) {
          const cleaned = parsed.filter(
            (e: any) => !MOCK_HR_EMP_IDS.has(e.id) && e.full_name !== "Mock Farida"
          );
          if (cleaned.length !== parsed.length) {
            localStorage.setItem(key, JSON.stringify(cleaned));
          }
          return cleaned;
        }
        return parsed;
      }
    }
  } catch {
    // ignore malformed storage entries
  }

  if (isLogistix) {
    localStorage.setItem(key, JSON.stringify([]));
    return [];
  }
  localStorage.setItem(key, JSON.stringify(DEFAULT_HR_EMPLOYEES));
  return DEFAULT_HR_EMPLOYEES;
}

export function saveHrEmployee(orgId: string, emp: HrEmployee): void {
  const current = getHrEmployees(orgId);
  const idx = current.findIndex((e) => e.id === emp.id || e.employee_id === emp.employee_id);
  let updated: HrEmployee[];
  if (idx >= 0) {
    updated = [...current];
    updated[idx] = emp;
  } else {
    updated = [emp, ...current];
  }
  localStorage.setItem(`mc_hr_employees_${orgId || "default"}`, JSON.stringify(updated));
  upsertHrCloudRecord(orgId, "employee", emp.id, emp);

  // Sync with leave balances (create for new employee or update metadata on edit)
  const leaves = getLeaveBalances(orgId);
  const existingIdx = leaves.findIndex((l) => l.employee_id === emp.employee_id);
  if (existingIdx < 0) {
    const safeEmpKey = String(emp?.employee_id || emp?.id || `emp-${Date.now()}`).toLowerCase();
    const newLeave: LeaveBalanceRecord = {
      id: `lb-${safeEmpKey}`,
      employee_id: emp.employee_id || emp.id || safeEmpKey,
      employee_name: emp.full_name,
      job_name: emp.designation,
      location_name: emp.location || "Dar-es-salaam",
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
    };
    saveLeaveBalance(orgId, newLeave);
  } else {
    const existing = leaves[existingIdx];
    if (
      existing.employee_name !== emp.full_name ||
      existing.job_name !== emp.designation ||
      existing.location_name !== (emp.location || "Dar-es-salaam")
    ) {
      saveLeaveBalance(orgId, {
        ...existing,
        employee_name: emp.full_name,
        job_name: emp.designation,
        location_name: emp.location || "Dar-es-salaam",
      });
    }
  }
  notifyHrUpdated();
}

export function deleteHrEmployee(orgId: string, id: string): void {
  const current = getHrEmployees(orgId);
  const target = current.find((e) => e.id === id || e.employee_id === id);
  const filtered = current.filter((e) => e.id !== id && e.employee_id !== id);
  localStorage.setItem(`mc_hr_employees_${orgId || "default"}`, JSON.stringify(filtered));
  deleteHrCloudRecord(orgId, "employee", target?.id || id);

  // Keep leave matrix synchronized when an employee is removed
  if (target) {
    const leaves = getLeaveBalances(orgId);
    const targetLeaveId = `lb-${String(target.employee_id || target.id || "").toLowerCase()}`;
    const removedLeaves = leaves.filter(
      (b) => b.employee_id === target.employee_id || b.id === targetLeaveId
    );
    const updatedLeaves = leaves.filter(
      (b) => b.employee_id !== target.employee_id && b.id !== targetLeaveId
    );
    if (updatedLeaves.length !== leaves.length) {
      localStorage.setItem(`mc_hr_leaves_${orgId || "default"}`, JSON.stringify(updatedLeaves));
      for (const lv of removedLeaves) {
        deleteHrCloudRecord(orgId, "leave_balance", lv.id);
      }
    }
  }
  notifyHrUpdated();
}

export function getLeaveBalances(orgId: string): LeaveBalanceRecord[] {
  const isLogistix = isLogistixwareOrg(orgId);
  if (typeof window === "undefined") return isLogistix ? [] : DEFAULT_LEAVE_BALANCES;
  const key = `mc_hr_leaves_${orgId || "default"}`;
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        if (isLogistix) {
          const cleaned = parsed.filter(
            (b: any) =>
              !MOCK_BAL_IDS.has(b.id) &&
              !String(b.id || "").startsWith("lv-bal-") &&
              b.employee_name !== "Mock Farida"
          );
          // Sync with live registered employees in HR
          const liveEmployees = getHrEmployees(orgId);
          const existingEmpIds = new Set(cleaned.map((b: any) => b.employee_id));
          let addedAny = false;
          for (const emp of liveEmployees) {
            const safeId = String(emp?.employee_id || emp?.id || "");
            if (safeId && !existingEmpIds.has(safeId)) {
              cleaned.push({
                id: `lb-${safeId.toLowerCase()}`,
                employee_id: safeId,
                employee_name: emp.full_name,
                job_name: emp.designation,
                location_name: emp.location || "Dar-es-salaam",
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
              });
              addedAny = true;
            }
          }
          if (addedAny || cleaned.length !== parsed.length) {
            localStorage.setItem(key, JSON.stringify(cleaned));
          }
          return cleaned;
        }
        return parsed;
      }
    }
  } catch {
    // ignore malformed storage entries
  }

  if (isLogistix) {
    const liveEmployees = getHrEmployees(orgId);
    const initialBalances: LeaveBalanceRecord[] = liveEmployees
      .filter((emp) => Boolean(emp && (emp.employee_id || emp.id)))
      .map((emp) => {
        const safeId = String(emp.employee_id || emp.id);
        return {
          id: `lb-${safeId.toLowerCase()}`,
          employee_id: safeId,
          employee_name: emp.full_name || "Staff Member",
          job_name: emp.designation || "Staff",
          location_name: emp.location || "Dar-es-salaam",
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
        };
      });
    localStorage.setItem(key, JSON.stringify(initialBalances));
    return initialBalances;
  }
  localStorage.setItem(key, JSON.stringify(DEFAULT_LEAVE_BALANCES));
  return DEFAULT_LEAVE_BALANCES;
}

function notifyHrUpdated(): void {
  if (typeof window !== "undefined") {
    try {
      window.dispatchEvent(new CustomEvent("mc_hr_updated"));
    } catch {
    // ignore malformed storage entries
  }
  }
}

export function saveLeaveBalance(orgId: string, balance: LeaveBalanceRecord): void {
  const current = getLeaveBalances(orgId);
  const idx = current.findIndex((b) => b.id === balance.id || b.employee_id === balance.employee_id);
  const recordWithTs = { ...balance, updated_at: new Date().toISOString() };
  let updated: LeaveBalanceRecord[];
  if (idx >= 0) {
    updated = [...current];
    updated[idx] = recordWithTs;
  } else {
    updated = [...current, recordWithTs];
  }
  localStorage.setItem(`mc_hr_leaves_${orgId || "default"}`, JSON.stringify(updated));
  upsertHrCloudRecord(orgId, "leave_balance", recordWithTs.id, recordWithTs);
  notifyHrUpdated();
}

export function getLeaveApplications(orgId: string): LeaveApplication[] {
  const isLogistix = isLogistixwareOrg(orgId);
  if (typeof window === "undefined") return isLogistix ? [] : DEFAULT_LEAVE_APPLICATIONS;
  const key = `mc_hr_leave_apps_${orgId || "default"}`;
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        if (isLogistix) {
          const cleaned = parsed.filter(
            (a: any) =>
              !MOCK_LEAVE_APP_IDS.has(a.id) &&
              !String(a.id || "").startsWith("lv-app-") &&
              !(a.id === "lapp-001" && a.employee_name === "Ally Uledi") &&
              !(a.id === "lapp-002" && a.employee_name === "Mwajuma Seif")
          );
          if (cleaned.length !== parsed.length) {
            localStorage.setItem(key, JSON.stringify(cleaned));
          }
          return cleaned;
        }
        return parsed;
      }
    }
  } catch {
    // ignore malformed storage entries
  }

  if (isLogistix) {
    localStorage.setItem(key, JSON.stringify([]));
    return [];
  }
  localStorage.setItem(key, JSON.stringify(DEFAULT_LEAVE_APPLICATIONS));
  return DEFAULT_LEAVE_APPLICATIONS;
}

export function saveLeaveApplication(orgId: string, app: LeaveApplication): void {
  const current = getLeaveApplications(orgId);
  const idx = current.findIndex((a) => a.id === app.id);
  const previousStatus = idx >= 0 ? current[idx].status : null;
  let updated: LeaveApplication[];
  if (idx >= 0) {
    updated = [...current];
    updated[idx] = app;
  } else {
    updated = [app, ...current];
  }
  localStorage.setItem(`mc_hr_leave_apps_${orgId || "default"}`, JSON.stringify(updated));
  upsertHrCloudRecord(orgId, "leave_application", app.id, app);

  // If transitioning to approved, deduct from statutory leave balances once
  if (app.status === "approved" && previousStatus !== "approved") {
    const balances = getLeaveBalances(orgId);
    const normId = (app.employee_id || "").trim().toLowerCase();
    const normName = (app.employee_name || "").trim().toLowerCase();

    const bIdx = balances.findIndex(
      (b) =>
        (normId && (b.employee_id || "").trim().toLowerCase() === normId) ||
        (normName && (b.employee_name || "").trim().toLowerCase() === normName),
    );

    let targetBalance: LeaveBalanceRecord;
    if (bIdx >= 0) {
      targetBalance = { ...balances[bIdx] };
    } else {
      const matchedEmp = getHrEmployees(orgId).find(
        (e) =>
          (normId && (e.employee_id || "").trim().toLowerCase() === normId) ||
          (normName && (e.full_name || "").trim().toLowerCase() === normName),
      );
      const resolvedEmpId = String(matchedEmp?.employee_id || app.employee_id || `EMP-${Date.now()}`);
      targetBalance = {
        id: `lb-${resolvedEmpId.toLowerCase()}`,
        employee_id: resolvedEmpId,
        employee_name: matchedEmp?.full_name || app.employee_name,
        job_name: matchedEmp?.designation || app.designation || "Staff",
        location_name: matchedEmp?.location || "Dar-es-salaam",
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
      };
    }

    const days = Math.max(0, Number(app.number_of_days) || 0);
    const lt = (app.leave_type || "").toLowerCase();
    if (lt.includes("annual")) {
      targetBalance.annual_taken = (targetBalance.annual_taken || 0) + days;
      targetBalance.annual_balance = Math.max(0, (targetBalance.annual_due || 28) - targetBalance.annual_taken);
    } else if (lt.includes("compassionate")) {
      targetBalance.compassionate_taken = (targetBalance.compassionate_taken || 0) + days;
      targetBalance.compassionate_balance = Math.max(0, (targetBalance.compassionate_due || 7) - targetBalance.compassionate_taken);
    } else if (lt.includes("sick")) {
      targetBalance.sick_taken = (targetBalance.sick_taken || 0) + days;
      targetBalance.sick_balance = Math.max(0, (targetBalance.sick_due || 126) - targetBalance.sick_taken);
    } else if (lt.includes("paternity")) {
      targetBalance.paternity_taken = (targetBalance.paternity_taken || 0) + days;
      targetBalance.paternity_balance = Math.max(0, (targetBalance.paternity_due || 7) - targetBalance.paternity_taken);
    } else if (lt.includes("maternity")) {
      targetBalance.maternity_taken = (targetBalance.maternity_taken || 0) + days;
      targetBalance.maternity_balance = Math.max(0, (targetBalance.maternity_due || 84) - targetBalance.maternity_taken);
    }

    saveLeaveBalance(orgId, targetBalance);
  } else {
    notifyHrUpdated();
  }
}

const PROBATION_CLEAN_RESET_PREFIX = "mc_hr_probation_clean_v1_";

function ensureProbationCleanStart(orgId: string): void {
  if (typeof window === "undefined") return;
  const safeOrg = orgId || "default";
  const flagKey = `${PROBATION_CLEAN_RESET_PREFIX}${safeOrg}`;
  if (localStorage.getItem(flagKey) === "1") return;
  localStorage.setItem(`mc_hr_probations_${safeOrg}`, JSON.stringify([]));
  localStorage.setItem(flagKey, "1");
  if (isUuidOrg(orgId)) {
    (supabase as any)
      .from("hr_records")
      .delete()
      .eq("organisation_id", orgId)
      .eq("entity_type", "probation")
      .then(() => {})
      .catch(() => {});
  }
}

export function getProbationEvaluations(orgId: string): ProbationEvaluation[] {
  if (typeof window === "undefined") return [];
  ensureProbationCleanStart(orgId);
  const key = `mc_hr_probations_${orgId || "default"}`;
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const cleaned = parsed.filter(
          (p: any) =>
            p &&
            !MOCK_PROBATION_IDS.has(p.id) &&
            !(p.id === "prb-001" && p.employee_name === "Kelvin M. Mwita")
        );
        if (cleaned.length !== parsed.length) {
          localStorage.setItem(key, JSON.stringify(cleaned));
        }
        return cleaned;
      }
    }
  } catch {
    // ignore malformed storage entries
  }

  localStorage.setItem(key, JSON.stringify([]));
  return [];
}

export function saveProbationEvaluation(orgId: string, evalRecord: ProbationEvaluation): void {
  const safeOrg = orgId || "default";
  if (typeof window !== "undefined") {
    localStorage.setItem(`${PROBATION_CLEAN_RESET_PREFIX}${safeOrg}`, "1");
  }
  const current = getProbationEvaluations(orgId);
  const idx = current.findIndex((e) => e.id === evalRecord.id);
  let updated: ProbationEvaluation[];
  if (idx >= 0) {
    updated = [...current];
    updated[idx] = evalRecord;
  } else {
    updated = [evalRecord, ...current];
  }
  localStorage.setItem(`mc_hr_probations_${safeOrg}`, JSON.stringify(updated));
  upsertHrCloudRecord(orgId, "probation", evalRecord.id, evalRecord);
  notifyHrUpdated();

  // If confirmed permanent, update employee record status
  if (evalRecord.status === "confirmed_permanent") {
    const employees = getHrEmployees(orgId);
    const empIdx = employees.findIndex((e) => e.employee_id === evalRecord.employee_id);
    if (empIdx >= 0) {
      const emp = { ...employees[empIdx], employment_type: "permanent" as const, status: "active" as const };
      saveHrEmployee(orgId, emp);
    }
  }
}

export function deleteProbationEvaluation(orgId: string, evalId: string): void {
  const safeOrg = orgId || "default";
  if (typeof window !== "undefined") {
    localStorage.setItem(`${PROBATION_CLEAN_RESET_PREFIX}${safeOrg}`, "1");
  }
  const updated = getProbationEvaluations(orgId).filter((e) => e.id !== evalId);
  localStorage.setItem(`mc_hr_probations_${safeOrg}`, JSON.stringify(updated));
  deleteHrCloudRecord(orgId, "probation", evalId);
  notifyHrUpdated();
}

export function clearAllProbationEvaluations(orgId: string): void {
  const safeOrg = orgId || "default";
  if (typeof window !== "undefined") {
    localStorage.setItem(`${PROBATION_CLEAN_RESET_PREFIX}${safeOrg}`, "1");
    localStorage.setItem(`mc_hr_probations_${safeOrg}`, JSON.stringify([]));
  }
  if (isUuidOrg(orgId)) {
    (supabase as any)
      .from("hr_records")
      .delete()
      .eq("organisation_id", orgId)
      .eq("entity_type", "probation")
      .then(() => {})
      .catch(() => {});
  }
  notifyHrUpdated();
}

export function getStaffLoans(orgId: string): StaffLoanRecord[] {
  const isLogistix = isLogistixwareOrg(orgId);
  if (typeof window === "undefined") return isLogistix ? [] : DEFAULT_STAFF_LOANS;
  const key = `mc_hr_loans_${orgId || "default"}`;
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        if (isLogistix) {
          const cleaned = parsed.filter(
            (l: any) =>
              !MOCK_LOAN_IDS.has(l.id) &&
              !(l.id === "loan-001" && l.employee_name === "Ally Uledi") &&
              !(l.id === "loan-002" && l.employee_name === "Godson Nyiti")
          );
          if (cleaned.length !== parsed.length) {
            localStorage.setItem(key, JSON.stringify(cleaned));
          }
          return cleaned;
        }
        return parsed;
      }
    }
  } catch {
    // ignore malformed storage entries
  }

  if (isLogistix) {
    localStorage.setItem(key, JSON.stringify([]));
    return [];
  }
  localStorage.setItem(key, JSON.stringify(DEFAULT_STAFF_LOANS));
  return DEFAULT_STAFF_LOANS;
}

export function saveStaffLoan(orgId: string, loan: StaffLoanRecord): void {
  const current = getStaffLoans(orgId);
  const idx = current.findIndex((l) => l.id === loan.id);
  let updated: StaffLoanRecord[];
  if (idx >= 0) {
    updated = [...current];
    updated[idx] = loan;
  } else {
    updated = [loan, ...current];
  }
  localStorage.setItem(`mc_hr_loans_${orgId || "default"}`, JSON.stringify(updated));
  upsertHrCloudRecord(orgId, "staff_loan", loan.id, loan);
  notifyHrUpdated();
}

export const hrService = {
  isLogistixwareOrg,
  formatEmploymentType,
  syncFromCloud: syncHrDataFromCloud,
  getEmployees: getHrEmployees,
  saveEmployee: saveHrEmployee,
  deleteEmployee: deleteHrEmployee,
  getLeaveBalances,
  saveLeaveBalance,
  getLeaveApplications,
  saveLeaveApplication,
  getProbationEvaluations,
  saveProbationEvaluation,
  deleteProbationEvaluation,
  clearAllProbationEvaluations,
  getStaffLoans,
  saveStaffLoan,
};

export default hrService;

