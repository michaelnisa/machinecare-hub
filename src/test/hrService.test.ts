import { describe, it, expect, beforeEach } from "vitest";
import {
  hrService,
  EMPLOYMENT_TYPE_LABELS,
  HrEmployee,
  LeaveBalanceRecord,
  LeaveApplication,
  ProbationEvaluation,
  StaffLoanRecord,
} from "@/services/hrService";
import { parseDriver, serializeDriverPayload } from "@/lib/fleet-metadata";

describe("HR Department Service & Driver Registration Tests", () => {
  const orgId = "org_test_123";

  beforeEach(() => {
    localStorage.clear();
  });

  describe("hrService.getEmployees & saveEmployee", () => {
    it("returns seeded employees initially", () => {
      const employees = hrService.getEmployees(orgId);
      expect(employees.length).toBeGreaterThan(0);
      expect(employees[0].employee_id).toBeDefined();
      expect(employees[0].full_name).toBeDefined();
      expect(employees[0].status).toBeDefined();
    });

    it("saves and persists a new employee with residential and dual next of kin details", () => {
      const newEmp: HrEmployee = {
        id: "emp-test-1",
        employee_id: "EMP-2026-999",
        full_name: "Amina Bakari",
        email: "amina.bakari@logistixware.co.tz",
        phone: "+255 754 112 233",
        department: "Fleet Operations",
        designation: "Heavy Goods Vehicle Driver",
        employment_type: "permanent",
        location: "Dar es Salaam Depot",
        residential_address: "Plot 88, Kurasini Port Area, Dar es Salaam",
        date_of_joining: "2026-02-01",
        base_salary_tzs: 1200000,
        payment_method: "bank",
        bank_name: "CRDB Bank",
        bank_account_no: "01509988776600",
        status: "active",
        next_of_kin_1: {
          name: "Juma Bakari",
          relation: "Spouse",
          phone: "+255 754 998 877",
          address: "Plot 88, Kurasini Port Area, Dar es Salaam",
        },
        next_of_kin_2: {
          name: "Fatma Bakari",
          relation: "Sister",
          phone: "+255 713 554 433",
          address: "Majengo Ward, Morogoro Urban",
        },
        is_driver: true,
        created_at: new Date().toISOString(),
      };

      hrService.saveEmployee(orgId, newEmp);

      const list = hrService.getEmployees(orgId);
      const found = list.find((e) => e.id === "emp-test-1");
      expect(found).toBeDefined();
      expect(found?.full_name).toBe("Amina Bakari");
      expect(found?.residential_address).toBe("Plot 88, Kurasini Port Area, Dar es Salaam");
      expect(found?.next_of_kin_1.name).toBe("Juma Bakari");
      expect(found?.next_of_kin_2?.name).toBe("Fatma Bakari");
      expect(found?.next_of_kin_2?.address).toBe("Majengo Ward, Morogoro Urban");
    });
  });

  describe("Leave Balances & Statutory Tracking (ELRA 2004)", () => {
    it("returns statutory leave balances with correct defaults", () => {
      const balances = hrService.getLeaveBalances(orgId);
      expect(balances.length).toBeGreaterThan(0);
      const record = balances[0];
      expect(record.annual_due).toBe(28); // 28 days statutory annual leave
      expect(record.compassionate_due).toBe(7); // 7 days compassionate leave
      expect(record.sick_due).toBe(126); // 126 days statutory sick leave under Tanzania ELRA
      expect(record.annual_balance).toBe(record.annual_due - record.annual_taken);
    });

    it("correctly saves and recalculates closing balance", () => {
      const balances = hrService.getLeaveBalances(orgId);
      const first = { ...balances[0] };
      first.annual_taken += 5;
      first.annual_balance = first.annual_due - first.annual_taken;

      hrService.saveLeaveBalance(orgId, first);

      const updatedBalances = hrService.getLeaveBalances(orgId);
      const updatedFirst = updatedBalances.find((b) => b.id === first.id);
      expect(updatedFirst?.annual_taken).toBe(first.annual_taken);
      expect(updatedFirst?.annual_balance).toBe(first.annual_balance);
    });
  });

  describe("Leave Applications Workflow", () => {
    it("submits leave application and deducts balance upon approval", () => {
      const app: LeaveApplication = {
        id: "app-test-101",
        application_number: "LA-2026-101",
        employee_id: "EMP-001",
        employee_name: "Juma Hamisi Mwinyi",
        department: "Fleet Operations",
        designation: "Heavy Commercial Truck Driver",
        leave_type: "Annual leave",
        start_date: "2026-06-01",
        end_date: "2026-06-14",
        number_of_days: 14,
        reason_for_leave: "Scheduled annual rest leave",
        phone_number: "+255 754 112 233",
        email_address: "juma.mwinyi@logistixware.co.tz",
        emergency_contact_name: "Fatuma Mwinyi",
        emergency_contact_phone: "+255 754 998 877",
        supervisor_approval: {
          supervisor_name: "James Mwamba",
          status: "approved",
          signature: "J. Mwamba",
          date: "2026-05-25",
        },
        hr_approval: {
          hr_name: "Patricia Tarimo",
          status: "approved",
          signature: "P. Tarimo",
          date: "2026-05-26",
        },
        status: "approved",
        created_at: new Date().toISOString(),
      };

      const initialBalances = hrService.getLeaveBalances(orgId);
      const targetEmp = initialBalances.find((b) => b.employee_id === "EMP-001");
      const initialTaken = targetEmp?.annual_taken || 0;

      hrService.saveLeaveApplication(orgId, app);

      const apps = hrService.getLeaveApplications(orgId);
      const savedApp = apps.find((a) => a.id === "app-test-101");
      expect(savedApp).toBeDefined();
      expect(savedApp?.status).toBe("approved");

      // Verify that approved leave deducted from balance
      const newBalances = hrService.getLeaveBalances(orgId);
      const updatedEmp = newBalances.find((b) => b.employee_id === "EMP-001");
      expect(updatedEmp?.annual_taken).toBe(initialTaken + 14);
    });
  });

  describe("Probation Evaluations (5-Section Structure)", () => {
    it("saves and retrieves complete probation evaluation with CEO signoff", () => {
      const evaluation: ProbationEvaluation = {
        id: "prob-test-201",
        evaluation_number: "PE-2026-001",
        employee_id: "EMP-005",
        employee_name: "David Kiprono",
        job_title: "Junior Auto Electrician",
        department: "Workshop Department",
        probation_start_date: "2026-01-01",
        probation_end_date: "2026-07-01",
        section_2_self_assessment: {
          key_achievements: "Overhauled 12 alternator systems with zero comeback defects.",
          challenges_encountered: "Diagnostics scanner software update required.",
          employee_signature: "D. Kiprono",
          date: "2026-06-15",
        },
        section_3_supervisor_evaluation: {
          job_knowledge_rating: "Excellent",
          quality_of_work_rating: "Excellent",
          attendance_rating: "Satisfactory",
          teamwork_rating: "Excellent",
          recommendation: "Confirm Appointment (Permanent)",
          supervisor_comments: "Demonstrated exceptional technical diligence.",
          supervisor_name: "Hamza Bakari",
          supervisor_signature: "H. Bakari",
          date: "2026-06-18",
        },
        section_4_hr_review: {
          hr_officer_name: "Patricia Tarimo",
          compliance_comments: "6 months probation completed satisfactorily.",
          hr_signature: "P. Tarimo",
          date: "2026-06-20",
        },
        section_5_ceo_approval: {
          ceo_name: "Dr. Alistair Finch",
          final_decision: "Approved",
          ceo_comments: "Permanent appointment confirmed. Issue revised contract.",
          ceo_signature: "A. Finch",
          date: "2026-06-22",
        },
        status: "confirmed_permanent",
        created_at: new Date().toISOString(),
      };

      hrService.saveProbationEvaluation(orgId, evaluation);

      const evaluations = hrService.getProbationEvaluations(orgId);
      const found = evaluations.find((e) => e.id === "prob-test-201");
      expect(found).toBeDefined();
      expect(found?.section_3_supervisor_evaluation.recommendation).toBe("Confirm Appointment (Permanent)");
      expect(found?.section_5_ceo_approval.final_decision).toBe("Approved");
    });
  });

  describe("Staff Loans & Salary Advances", () => {
    it("saves loan, checks balance and approvals", () => {
      const loan: StaffLoanRecord = {
        id: "loan-test-301",
        loan_reference: "LN-2026-050",
        employee_id: "EMP-001",
        employee_name: "Juma Hamisi Mwinyi",
        department: "Fleet Operations",
        designation: "Heavy Commercial Truck Driver",
        basic_salary_tzs: 1450000,
        loan_type: "salary_advance",
        amount_requested_tzs: 500000,
        repayment_period_months: 2,
        monthly_deduction_tzs: 250000,
        purpose_of_loan: "Urgent family medical fees",
        status: "approved",
        total_repaid_tzs: 0,
        balance_remaining_tzs: 500000,
        requested_date: "2026-05-10",
        repayment_start_month: "2026-06",
        supervisor_recommendation: {
          status: "recommended",
          name: "James Mwamba",
          date: "2026-05-10",
        },
        hr_recommendation: {
          status: "recommended",
          name: "Patricia Tarimo",
          date: "2026-05-11",
        },
        finance_approval: {
          status: "approved",
          name: "Amina Swai",
          date: "2026-05-12",
        },
        created_at: new Date().toISOString(),
      };

      hrService.saveStaffLoan(orgId, loan);

      const loans = hrService.getStaffLoans(orgId);
      const savedLoan = loans.find((l) => l.id === "loan-test-301");
      expect(savedLoan).toBeDefined();
      expect(savedLoan?.amount_requested_tzs).toBe(500000);
      expect(savedLoan?.monthly_deduction_tzs).toBe(250000);
      expect(savedLoan?.finance_approval.status).toBe("approved");
    });
  });

  describe("Driver Dual Next of Kin & Residential Address Metadata", () => {
    it("serializes and parses residential address and 2 next of kin correctly", () => {
      const rawDbRow = {
        id: "drv-999",
        organisation_id: orgId,
        full_name: "Hassan Rashid Mwita",
        phone: "+255 714 555 444",
        license_number: "TZ-DL-98231",
        license_class: "E",
        license_expiry: "2028-12-31",
        status: "active",
        assigned_vehicle_id: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        notes: JSON.stringify({
          residential_address: "Plot 12B, Tabata Relini, Dar es Salaam",
          next_of_kin_name: "Zainab Mwita",
          next_of_kin_relation: "Spouse",
          next_of_kin_phone: "+255 715 001 002",
          next_of_kin_address: "Plot 12B, Tabata Relini, Dar es Salaam",
          next_of_kin_2_name: "Salim Mwita",
          next_of_kin_2_relation: "Brother",
          next_of_kin_2_phone: "+255 768 221 334",
          next_of_kin_2_address: "Mbagala Rangi Tatu, Dar es Salaam",
        }),
      };

      const parsed = parseDriver(rawDbRow);
      expect(parsed.residential_address).toBe("Plot 12B, Tabata Relini, Dar es Salaam");
      expect(parsed.next_of_kin_name).toBe("Zainab Mwita");
      expect(parsed.next_of_kin_address).toBe("Plot 12B, Tabata Relini, Dar es Salaam");
      expect(parsed.next_of_kin_2_name).toBe("Salim Mwita");
      expect(parsed.next_of_kin_2_relation).toBe("Brother");
      expect(parsed.next_of_kin_2_phone).toBe("+255 768 221 334");
      expect(parsed.next_of_kin_2_address).toBe("Mbagala Rangi Tatu, Dar es Salaam");

      // Verify serialization backwards compatibility in notes JSON
      const serialized = serializeDriverPayload({
        full_name: parsed.full_name,
        phone: parsed.phone,
        license_number: parsed.license_number,
        license_class: parsed.license_class,
        license_expiry: parsed.license_expiry,
        status: parsed.status,
        residential_address: parsed.residential_address,
        next_of_kin_name: parsed.next_of_kin_name,
        next_of_kin_relation: parsed.next_of_kin_relation,
        next_of_kin_phone: parsed.next_of_kin_phone,
        next_of_kin_address: parsed.next_of_kin_address,
        next_of_kin_2_name: parsed.next_of_kin_2_name,
        next_of_kin_2_relation: parsed.next_of_kin_2_relation,
        next_of_kin_2_phone: parsed.next_of_kin_2_phone,
        next_of_kin_2_address: parsed.next_of_kin_2_address,
      });

      const parsedNotes = JSON.parse(serialized.notes || "{}");
      expect(parsedNotes.residential_address).toBe("Plot 12B, Tabata Relini, Dar es Salaam");
      expect(parsedNotes.next_of_kin_2_name).toBe("Salim Mwita");
      expect(parsedNotes.next_of_kin_2_address).toBe("Mbagala Rangi Tatu, Dar es Salaam");
    });
  });

  describe("Logistixware Clean Slate & Mock Removal", () => {
    const logistixOrgId = "df6b0c4b-e56b-4694-838a-0381eb480043";

    it("identifies Logistixware organization correctly", () => {
      expect(hrService.isLogistixwareOrg(logistixOrgId)).toBe(true);
      expect(hrService.isLogistixwareOrg("org_logistixware_fleet")).toBe(true);
      expect(hrService.isLogistixwareOrg("org_other")).toBe(false);
    });

    it("never seeds mock employees or mock loans for Logistixware", () => {
      const employees = hrService.getEmployees(logistixOrgId);
      expect(employees).toEqual([]);

      const balances = hrService.getLeaveBalances(logistixOrgId);
      expect(balances).toEqual([]);

      const apps = hrService.getLeaveApplications(logistixOrgId);
      expect(apps).toEqual([]);

      const probations = hrService.getProbationEvaluations(logistixOrgId);
      expect(probations).toEqual([]);

      const loans = hrService.getStaffLoans(logistixOrgId);
      expect(loans).toEqual([]);
    });

    it("purges any existing cached mock records from localStorage for Logistixware", () => {
      // Seed mock records directly into localStorage
      localStorage.setItem(
        `mc_hr_employees_${logistixOrgId}`,
        JSON.stringify([
          { id: "emp-001", employee_id: "EMP-001", full_name: "Mock Farida" },
          { id: "emp-real-101", employee_id: "EMP-REAL", full_name: "Real Driver" },
        ])
      );

      const employees = hrService.getEmployees(logistixOrgId);
      expect(employees.length).toBe(1);
      expect(employees[0].full_name).toBe("Real Driver");
    });

    it("successfully persists and retrieves user-submitted leave applications, loans, and probations for Logistixware", () => {
      // 1. Submit leave application
      const userApp: LeaveApplication = {
        id: `lapp-${Date.now()}`,
        application_number: "LAPP-2026-001",
        employee_id: "EMP-001",
        employee_name: "Baraka Mwita",
        department: "Fleet Operations",
        designation: "Heavy Commercial Driver",
        leave_type: "Annual leave",
        start_date: "2026-12-01",
        end_date: "2026-12-14",
        number_of_days: 14,
        reason_for_leave: "Annual leave with family",
        phone_number: "+255 754 111 222",
        email_address: "baraka@logistixware.co.tz",
        emergency_contact_name: "Maria Mwita",
        emergency_contact_phone: "+255 754 333 444",
        supervisor_approval: { supervisor_name: "Supervisor", status: "pending" },
        hr_approval: { hr_name: "HR Officer", status: "pending" },
        status: "pending_supervisor",
        created_at: new Date().toISOString(),
      };

      hrService.saveLeaveApplication(logistixOrgId, userApp);
      const apps = hrService.getLeaveApplications(logistixOrgId);
      expect(apps.length).toBe(1);
      expect(apps[0].application_number).toBe("LAPP-2026-001");
      expect(apps[0].employee_name).toBe("Baraka Mwita");

      // 2. Submit staff loan
      const userLoan: StaffLoanRecord = {
        id: `loan-${Date.now()}`,
        loan_reference: "LN-2026-001",
        employee_id: "EMP-001",
        employee_name: "Baraka Mwita",
        department: "Fleet Operations",
        designation: "Heavy Commercial Driver",
        basic_salary_tzs: 850000,
        loan_amount_tzs: 500000,
        purpose_of_loan: "School fees advance",
        repayment_period_months: 3,
        monthly_deduction_tzs: 166667,
        amount_repaid_tzs: 0,
        remaining_balance_tzs: 500000,
        payment_disbursement_channel: "mpesa",
        bank_or_mobile_account: "+255 754 111 222",
        status: "approved_active",
        created_at: new Date().toISOString(),
      };

      hrService.saveStaffLoan(logistixOrgId, userLoan);
      const loans = hrService.getStaffLoans(logistixOrgId);
      expect(loans.length).toBe(1);
      expect(loans[0].loan_reference).toBe("LN-2026-001");
      expect(loans[0].employee_name).toBe("Baraka Mwita");

      // 3. Submit probation evaluation
      const userPrb: ProbationEvaluation = {
        id: `prb-${Date.now()}`,
        evaluation_number: "PRB-2026-001",
        employee_id: "EMP-001",
        employee_name: "Baraka Mwita",
        job_title: "Heavy Commercial Driver",
        department: "Fleet Operations",
        probation_start_date: "2026-09-01",
        probation_end_date: "2026-12-01",
        section_2_self_assessment: {
          key_achievements: "Completed all corridors safely.",
          challenges_encountered: "None",
        },
        section_3_supervisor_evaluation: {
          job_knowledge_rating: "Excellent",
          quality_of_work_rating: "Excellent",
          attendance_rating: "Excellent",
          teamwork_rating: "Excellent",
          recommendation: "Confirm Appointment (Permanent)",
          supervisor_comments: "Excellent driver.",
          supervisor_name: "Fleet Manager",
          date: "2026-11-30",
        },
        section_4_hr_review: {
          hr_officer_name: "HR Officer",
          compliance_comments: "Passed probation.",
          date: "2026-11-30",
        },
        section_5_ceo_approval: {
          ceo_name: "CEO",
          final_decision: "Approved",
          ceo_comments: "Confirmed.",
          date: "2026-11-30",
        },
        status: "confirmed_permanent",
        created_at: new Date().toISOString(),
      };

      hrService.saveProbationEvaluation(logistixOrgId, userPrb);
      const probations = hrService.getProbationEvaluations(logistixOrgId);
      expect(probations.length).toBe(1);
      expect(probations[0].evaluation_number).toBe("PRB-2026-001");
    });

    it("deducts paternity leave once without double-deducting and syncs/cleans up leave balances on employee edit/delete", () => {
      const emp: HrEmployee = {
        id: "emp-sync-1",
        employee_id: "EMP-777",
        full_name: "Neema Lucas",
        department: "Fleet Operations",
        designation: "Fleet Coordinator",
        employment_type: "permanent",
        location: "Dar-es-salaam",
        phone: "+255 755 000 111",
        residential_address: "Kinondoni, Dar es Salaam",
        date_of_joining: "2026-01-01",
        base_salary_tzs: 1100000,
        payment_method: "bank",
        status: "active",
        next_of_kin_1: {
          name: "Lucas John",
          relation: "Spouse",
          phone: "+255 755 000 222",
          address: "Kinondoni",
        },
        created_at: new Date().toISOString(),
      };
      hrService.saveEmployee(logistixOrgId, emp);

      const leaveApp: LeaveApplication = {
        id: "lapp-pat-1",
        application_number: "LAPP-2026-777",
        employee_id: "EMP-777",
        employee_name: "Neema Lucas",
        department: "Fleet Operations",
        designation: "Fleet Coordinator",
        leave_type: "Paternity leave",
        start_date: "2026-08-01",
        end_date: "2026-08-03",
        number_of_days: 3,
        reason_for_leave: "Paternity leave",
        phone_number: "+255 755 000 111",
        email_address: "",
        emergency_contact_name: "Lucas John",
        emergency_contact_phone: "+255 755 000 222",
        supervisor_approval: { supervisor_name: "Mgr", status: "approved" },
        hr_approval: { hr_name: "HR", status: "approved" },
        status: "approved",
        created_at: new Date().toISOString(),
      };
      hrService.saveLeaveApplication(logistixOrgId, leaveApp);
      // Saving the already-approved application again should NOT double deduct
      hrService.saveLeaveApplication(logistixOrgId, leaveApp);

      let balances = hrService.getLeaveBalances(logistixOrgId);
      const row = balances.find((b) => b.employee_id === "EMP-777");
      expect(row?.paternity_taken).toBe(3);
      expect(row?.paternity_balance).toBe(4);

      // Editing employee updates leave matrix metadata
      hrService.saveEmployee(logistixOrgId, { ...emp, designation: "Senior Fleet Coordinator", location: "Tunduma" });
      balances = hrService.getLeaveBalances(logistixOrgId);
      const updatedRow = balances.find((b) => b.employee_id === "EMP-777");
      expect(updatedRow?.job_name).toBe("Senior Fleet Coordinator");
      expect(updatedRow?.location_name).toBe("Tunduma");

      // Deleting employee removes leave balance row
      hrService.deleteEmployee(logistixOrgId, "emp-sync-1");
      balances = hrService.getLeaveBalances(logistixOrgId);
      expect(balances.find((b) => b.employee_id === "EMP-777")).toBeUndefined();
    });

    it("auto-creates and deducts LeaveBalanceRecord case-insensitively on leave approval even if missing from matrix", () => {
      const pendingApp: LeaveApplication = {
        id: "lapp-auto-create-1",
        application_number: "LAPP-2026-888",
        employee_id: "EMP-888",
        employee_name: "  Amina Hassan ",
        department: "Fleet Operations",
        designation: "Driver",
        leave_type: "ANNUAL",
        start_date: "2026-10-01",
        end_date: "2026-10-05",
        number_of_days: 5,
        reason_for_leave: "Annual family rest",
        phone_number: "+255 712 111 222",
        email_address: "",
        emergency_contact_name: "Hassan Ali",
        emergency_contact_phone: "+255 712 333 444",
        supervisor_approval: { supervisor_name: "Ops Manager", status: "pending" },
        hr_approval: { hr_name: "HR Officer", status: "pending" },
        status: "pending_supervisor",
        created_at: new Date().toISOString(),
      };

      hrService.saveLeaveApplication(logistixOrgId, pendingApp);
      expect(hrService.getLeaveBalances(logistixOrgId).find((b) => b.employee_id === "EMP-888")).toBeUndefined();

      hrService.saveLeaveApplication(logistixOrgId, {
        ...pendingApp,
        supervisor_approval: { supervisor_name: "Ops Manager", status: "approved", date: "2026-09-25" },
        hr_approval: { hr_name: "HR Officer", status: "approved", date: "2026-09-25" },
        status: "approved",
      });

      const balances = hrService.getLeaveBalances(logistixOrgId);
      const created = balances.find((b) => b.employee_id === "EMP-888");
      expect(created).toBeDefined();
      expect(created?.annual_taken).toBe(5);
      expect(created?.annual_balance).toBe(23);
    });

    it("persists Operations Manager evaluation comments and sign-off on ProbationEvaluation", () => {
      const prbWithOps: ProbationEvaluation = {
        id: "prb-ops-1",
        evaluation_number: "PRB-2026-901",
        employee_id: "EMP-901",
        employee_name: "Juma Bakari",
        job_title: "Long-Haul Driver",
        department: "Fleet Operations",
        probation_start_date: "2026-06-01",
        probation_end_date: "2026-09-01",
        section_2_self_assessment: {
          key_achievements: "Zero incidents on Dar-Tunduma corridor.",
          challenges_encountered: "None",
        },
        section_3_supervisor_evaluation: {
          job_knowledge_rating: "Excellent",
          quality_of_work_rating: "Excellent",
          attendance_rating: "Satisfactory",
          teamwork_rating: "Excellent",
          recommendation: "Confirm Appointment (Permanent)",
          supervisor_comments: "Reliable driver.",
          supervisor_name: "Fleet Supervisor",
          date: "2026-09-01",
        },
        operations_manager_review: {
          manager_name: "Juma Kibwana",
          comments: "Strong safety compliance and zero border delays.",
          signature: "J. Kibwana",
          date: "2026-09-02",
        },
        section_4_hr_review: {
          hr_officer_name: "HR Officer",
          compliance_comments: "ELRA compliant.",
          date: "2026-09-02",
        },
        section_5_ceo_approval: {
          ceo_name: "CEO",
          final_decision: "Pending",
          ceo_comments: "Awaiting decision.",
        },
        status: "under_review",
        created_at: new Date().toISOString(),
      };

      hrService.saveProbationEvaluation(logistixOrgId, prbWithOps);
      const stored = hrService.getProbationEvaluations(logistixOrgId).find((p) => p.id === "prb-ops-1");
      expect(stored?.operations_manager_review?.manager_name).toBe("Juma Kibwana");
      expect(stored?.operations_manager_review?.comments).toBe("Strong safety compliance and zero border delays.");
      expect(stored?.operations_manager_review?.signature).toBe("J. Kibwana");
    });

    it("supports three_year_contract and renew_contract employment types and removes Fixed Contract", () => {
      expect(hrService.formatEmploymentType("three_year_contract")).toBe("3 Year Contract");
      expect(hrService.formatEmploymentType("contract")).toBe("3 Year Contract");
      expect(hrService.formatEmploymentType("renew_contract")).toBe("Renew Contract");
      expect(hrService.formatEmploymentType("permanent")).toBe("Permanent Appointment");
      expect(Object.values(EMPLOYMENT_TYPE_LABELS)).not.toContain("Fixed Contract");
      expect(Object.values(EMPLOYMENT_TYPE_LABELS)).toContain("3 Year Contract");

      const renewedEmp: HrEmployee = {
        id: "emp-renew-1",
        organisation_id: logistixOrgId,
        employee_id: "EMP-901",
        full_name: "Amina Hassan",
        department: "Administration & Management",
        designation: "Logistics Coordinator",
        employment_type: "renew_contract",
        location: "Dar-es-salaam",
        phone: "+255754111222",
        residential_address: "Kinondoni, Dar es Salaam",
        date_of_joining: "2025-01-10",
        base_salary_tzs: 1200000,
        payment_method: "bank",
        status: "active",
        next_of_kin_1: {
          name: "Salim Hassan",
          relation: "Spouse",
          phone: "+255754111223",
          address: "Kinondoni",
        },
        created_at: new Date().toISOString(),
      };

      const threeYearEmp: HrEmployee = {
        ...renewedEmp,
        id: "emp-3yr-1",
        employee_id: "EMP-902",
        full_name: "Neema Joseph",
        employment_type: "three_year_contract",
      };

      hrService.saveEmployee(logistixOrgId, renewedEmp);
      hrService.saveEmployee(logistixOrgId, threeYearEmp);
      const list = hrService.getEmployees(logistixOrgId);
      expect(list.find((e) => e.id === "emp-renew-1")?.employment_type).toBe("renew_contract");
      expect(list.find((e) => e.id === "emp-3yr-1")?.employment_type).toBe("three_year_contract");
    });
  });
});

