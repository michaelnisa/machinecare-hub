/**
 * Read-time helpers for official printable HR forms.
 *
 * Ensures printed Leave Application, Staff Loan, and Probation Evaluation forms
 * keep unnecessary placeholder names, canned filler text, and auto-generated
 * signatures cleanly EMPTY so real staff, supervisors, HR, and management can
 * fill in their details and sign physically by hand — WITHOUT altering live data.
 */

import type {
  LeaveApplication,
  ProbationEvaluation,
  StaffLoanRecord,
} from "@/services/hrService";

const AUTO_PLACEHOLDER_NAMES = new Set([
  "immediate supervisor",
  "supervisor",
  "department head",
  "hr officer",
  "hr dept",
  "hr representative",
  "human resources",
  "operations manager",
  "ops manager",
  "finance manager",
  "finance dept",
  "management / finance",
  "finance / md",
  "managing director",
  "management",
  "ceo",
  "approved",
  "rejected",
  "pending",
  "recommended",
  "verified",
  "disbursed / active",
  "staff",
  "—",
  "-",
  "--",
  "n/a",
]);

const AUTO_PLACEHOLDER_COMMENTS = [
  "accomplished assigned duties with consistency and technical competence.",
  "none reported.",
  "consistently showed strong work ethic and adherence to safety protocols.",
  "evaluated in accordance with tanzania employment and labour relations act (elra) 2004.",
  "awaiting management / ceo final decision.",
  "decision recorded.",
  "approved by management. permanent appointment confirmed.",
  "probation confirmation deferred / extended for further review.",
  "leave application declined.",
];

export function isAutoPlaceholderName(value?: string | null): boolean {
  const cleaned = String(value || "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
  if (!cleaned) return true;
  if (AUTO_PLACEHOLDER_NAMES.has(cleaned)) return true;
  // Detect auto-generated initial signatures like "J. Doe" or "H. Officer"
  if (/^[a-z]\.\s+[a-z-]+$/i.test(cleaned)) return true;
  return false;
}

export function isAutoPlaceholderComment(value?: string | null): boolean {
  const cleaned = String(value || "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
  if (!cleaned) return true;
  if (AUTO_PLACEHOLDER_COMMENTS.includes(cleaned)) return true;
  if (cleaned.startsWith("awaiting management")) return true;
  if (cleaned.startsWith("statutory entitlement verified.")) return true;
  return false;
}

/**
 * Returns a clean printed name for HR approval blocks, or empty string `""` when the
 * stored field is missing, a generic role placeholder, or still pending approval.
 */
export function cleanHrPrintName(
  value?: string | null,
  options?: { status?: string | null; onlyWhenDecided?: boolean }
): string {
  if (options?.onlyWhenDecided) {
    const st = String(options.status || "").toLowerCase().trim();
    if (!st || st === "pending" || st === "pending_supervisor" || st === "pending_hr" || st === "pending_approval") {
      return "";
    }
  }
  const trimmed = String(value || "").trim();
  if (!trimmed || isAutoPlaceholderName(trimmed)) return "";
  return trimmed;
}

/**
 * Returns a clean printed comment/text block, suppressing legacy auto-filled boilerplate
 * sentences so the printed box remains cleanly blank for handwritten entry.
 */
export function cleanHrPrintText(value?: string | null): string {
  const trimmed = String(value || "").trim();
  if (!trimmed || isAutoPlaceholderComment(trimmed)) return "";
  return trimmed;
}

/**
 * Formats an optional date for printed HR forms, returning empty string when unset
 * so the printed date line stays clean and blank.
 */
export function formatHrPrintDate(value?: string | null): string {
  if (!value || !String(value).trim()) return "";
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return "";
  return dt.toLocaleDateString("en-GB");
}

export function createBlankLeaveApplication(): LeaveApplication {
  return {
    id: "blank",
    application_number: "",
    employee_id: "",
    employee_name: "",
    department: "",
    designation: "",
    leave_type: "Annual leave",
    start_date: "",
    end_date: "",
    number_of_days: 0,
    reason_for_leave: "",
    phone_number: "",
    email_address: "",
    emergency_contact_name: "",
    emergency_contact_phone: "",
    supervisor_approval: {
      supervisor_name: "",
      status: "pending",
    },
    hr_approval: {
      hr_name: "",
      status: "pending",
    },
    status: "pending_supervisor",
    created_at: "",
  };
}

export function createBlankStaffLoan(): StaffLoanRecord {
  return {
    id: "blank",
    loan_reference: "",
    employee_id: "",
    employee_name: "",
    department: "",
    designation: "",
    basic_salary_tzs: 0,
    loan_amount_tzs: 0,
    purpose_of_loan: "",
    repayment_period_months: 0,
    monthly_deduction_tzs: 0,
    amount_repaid_tzs: 0,
    remaining_balance_tzs: 0,
    payment_disbursement_channel: "bank",
    bank_or_mobile_account: "",
    applicant_signature: "",
    applicant_date: "",
    supervisor_name: "",
    supervisor_status: "pending",
    hr_name: "",
    hr_status: "pending",
    finance_approver: "",
    finance_status: "pending",
    status: "pending_approval",
    created_at: "",
  };
}

export function createBlankProbationEvaluation(): ProbationEvaluation {
  return {
    id: "blank",
    evaluation_number: "",
    employee_id: "",
    employee_name: "",
    job_title: "",
    department: "",
    probation_start_date: "",
    probation_end_date: "",
    section_2_self_assessment: {
      key_achievements: "",
      challenges_encountered: "",
      employee_signature: "",
      date: "",
    },
    section_3_supervisor_evaluation: {
      job_knowledge_rating: "" as any,
      quality_of_work_rating: "" as any,
      attendance_rating: "" as any,
      teamwork_rating: "" as any,
      recommendation: "" as any,
      supervisor_comments: "",
      supervisor_name: "",
      supervisor_signature: "",
      date: "",
    },
    operations_manager_review: {
      manager_name: "",
      comments: "",
      signature: "",
      date: "",
    },
    section_4_hr_review: {
      hr_officer_name: "",
      compliance_comments: "",
      hr_signature: "",
      date: "",
    },
    section_5_ceo_approval: {
      ceo_name: "",
      final_decision: "Pending",
      ceo_comments: "",
      ceo_signature: "",
      date: "",
    },
    status: "draft",
    created_at: "",
  };
}
