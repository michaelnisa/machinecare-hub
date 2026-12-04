import { useState } from "react";
import { Button } from "@/components/ui/button";
import { FinanceNavHeader } from "./FinanceNavHeader";
import { DailyBudgetLedger } from "@/components/finance/DailyBudgetLedger";
import { DailyBudgetSummaryReportDialog } from "@/components/finance/DailyBudgetSummaryReportDialog";
import { BarChart3, Calendar } from "lucide-react";
import type { DailyBudgetReportPeriod } from "@/lib/dailyBudgetUtils";

export default function FinanceBudgeting() {
  const [selectedDate, setSelectedDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [reportOpen, setReportOpen] = useState(false);
  const [reportPeriod, setReportPeriod] = useState<DailyBudgetReportPeriod>("monthly");

  const openReport = (period: DailyBudgetReportPeriod) => {
    setReportPeriod(period);
    setReportOpen(true);
  };

  return (
    <div className="space-y-5 p-6 animate-fade-in">
      <FinanceNavHeader
        title="Daily Budget & Disbursements"
        subtitle="Manage daily operating budgets in Tsh and USD, and compile Monthly & Yearly total reports directly from your daily budget entries."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => openReport("monthly")}
              className="gap-1.5 border-primary/40 text-primary hover:bg-primary/5 font-semibold"
            >
              <Calendar className="h-4 w-4" />
              Monthly Total Report (PDF)
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => openReport("yearly")}
              className="gap-1.5 border-emerald-500/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10 font-semibold"
            >
              <BarChart3 className="h-4 w-4" />
              Yearly Total Report (PDF)
            </Button>
          </div>
        }
      />

      <DailyBudgetLedger
        selectedDate={selectedDate}
        onDateChange={setSelectedDate}
      />

      <DailyBudgetSummaryReportDialog
        open={reportOpen}
        onOpenChange={setReportOpen}
        defaultPeriod={reportPeriod}
      />
    </div>
  );
}
