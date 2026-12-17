import { useEffect, useMemo, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { DataPaginationBar, usePagination } from "@/components/ui/data-pagination";
import {
  CheckCircle2,
  XCircle,
  Ban,
  Search,
  FileDown,
  Printer,
  ShieldCheck,
  Coins,
  Truck,
  RotateCcw,
  Send,
  CheckSquare,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  BUDGET_REJECTION_REASON_PRESETS,
  computeBudgetApprovalSummary,
  normalizeBudgetApprovalStatus,
  suggestExpenseCode,
  type DailyBudgetApprovalBatch,
  type DailyBudgetApprovalStatus,
} from "@/lib/dailyBudgetUtils";
import {
  submitBulkBudgetDecisions,
  type BudgetApprovalActor,
  type ManagedBudgetEntry,
} from "@/services/dailyBudgetApprovalService";
import {
  exportStructuredLongListPdfWithLogo,
  printStructuredLongListHtml,
  type StructuredLongListPdfOptions,
} from "@/lib/longListPdf";
import { resolveCompanyLogoUrl } from "@/components/CompanyBrandLogo";

export type BudgetReviewInitialAction = "none" | "accept_all" | "reject_all";

interface BudgetApprovalReviewDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  batch: DailyBudgetApprovalBatch<ManagedBudgetEntry> | null;
  orgId: string;
  organisationName: string;
  logoUrl?: string | null;
  canApprove: boolean;
  actor: BudgetApprovalActor;
  onUpdated: () => Promise<void> | void;
  initialPresetAction?: BudgetReviewInitialAction;
}

type StagedDecision = "approved" | "rejected" | "pending_approval";

export function BudgetApprovalReviewDialog({
  open,
  onOpenChange,
  batch,
  orgId,
  organisationName,
  logoUrl,
  canApprove,
  actor,
  onUpdated,
  initialPresetAction = "none",
}: BudgetApprovalReviewDialogProps) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "pending_approval" | "approved" | "rejected">("all");
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);

  // Staged decisions map (id -> "approved" | "rejected" | "pending_approval")
  const [stagedDecisions, setStagedDecisions] = useState<Record<string, StagedDecision>>({});
  // One shared reason applied to all rejected items (unless overridden per row)
  const [sharedRejectReason, setSharedRejectReason] = useState("");
  const [applySharedReasonToAllRejected, setApplySharedReasonToAllRejected] = useState(true);
  const [customRowReasons, setCustomRowReasons] = useState<Record<string, string>>({});

  const entries = batch?.entries || [];

  const initializeFromEntries = (
    sourceEntries: readonly ManagedBudgetEntry[],
    preset: BudgetReviewInitialAction
  ) => {
    const nextDecisions: Record<string, StagedDecision> = {};
    const nextRowReasons: Record<string, string> = {};

    for (const item of sourceEntries) {
      const normalized = normalizeBudgetApprovalStatus(item.approval_status);
      const baseDecision: StagedDecision =
        normalized === "approved"
          ? "approved"
          : normalized === "rejected"
          ? "rejected"
          : "pending_approval";

      if (preset === "accept_all") {
        nextDecisions[item.id] = "approved";
      } else if (preset === "reject_all") {
        nextDecisions[item.id] = "rejected";
      } else {
        nextDecisions[item.id] = baseDecision;
      }

      if (item.rejection_reason) {
        nextRowReasons[item.id] = item.rejection_reason;
      }
    }

    setStagedDecisions(nextDecisions);
    setCustomRowReasons(nextRowReasons);
    setSharedRejectReason("");
    setApplySharedReasonToAllRejected(true);
    setSelectedIds({});
  };

  useEffect(() => {
    if (!open || !batch) return;
    initializeFromEntries(batch.entries, initialPresetAction);
  }, [open, batch?.budgetDate, batch?.entries.length, initialPresetAction]);

  const getEffectiveStatus = (row: ManagedBudgetEntry): StagedDecision => {
    const staged = stagedDecisions[row.id];
    if (staged) return staged;
    const norm = normalizeBudgetApprovalStatus(row.approval_status);
    return norm === "approved" ? "approved" : norm === "rejected" ? "rejected" : "pending_approval";
  };

  const getEffectiveReason = (row: ManagedBudgetEntry): string => {
    if (applySharedReasonToAllRejected && sharedRejectReason.trim()) {
      return sharedRejectReason.trim();
    }
    const rowCustom = (customRowReasons[row.id] || "").trim();
    if (rowCustom) return rowCustom;
    return sharedRejectReason.trim() || (row.rejection_reason || "").trim();
  };

  // Live summary reflecting current staged decisions!
  const stagedEntriesView = useMemo(
    () =>
      entries.map((e) => ({
        ...e,
        approval_status: getEffectiveStatus(e) as DailyBudgetApprovalStatus,
        rejection_reason:
          getEffectiveStatus(e) === "rejected" ? getEffectiveReason(e) || e.rejection_reason : null,
      })),
    [entries, stagedDecisions, sharedRejectReason, applySharedReasonToAllRejected, customRowReasons]
  );

  const summary = useMemo(
    () => computeBudgetApprovalSummary(stagedEntriesView),
    [stagedEntriesView]
  );

  const originalPendingCount = useMemo(
    () =>
      entries.filter((e) => normalizeBudgetApprovalStatus(e.approval_status) === "pending_approval")
        .length,
    [entries]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((item) => {
      const st = getEffectiveStatus(item);
      if (statusFilter !== "all" && st !== statusFilter) return false;
      if (!q) return true;
      const reason = getEffectiveReason(item);
      return (
        item.description.toLowerCase().includes(q) ||
        (item.expenses_for || "").toLowerCase().includes(q) ||
        (item.expenses_code || "").toLowerCase().includes(q) ||
        (item.truck_no || "").toLowerCase().includes(q) ||
        (item.requested_by || "").toLowerCase().includes(q) ||
        (item.received_by || "").toLowerCase().includes(q) ||
        reason.toLowerCase().includes(q)
      );
    });
  }, [entries, search, statusFilter, stagedDecisions, sharedRejectReason, customRowReasons]);

  const pagination = usePagination(filtered, 25);

  const selectedItems = useMemo(
    () => entries.filter((e) => selectedIds[e.id]),
    [entries, selectedIds]
  );

  const allFilteredSelected =
    filtered.length > 0 && filtered.every((r) => Boolean(selectedIds[r.id]));
  const allOnPageSelected =
    pagination.pageItems.length > 0 &&
    pagination.pageItems.every((r) => Boolean(selectedIds[r.id]));

  // Compute exactly which items will be submitted (changed items, or all decided items)
  const submissionPlan = useMemo(() => {
    const toApprove: ManagedBudgetEntry[] = [];
    const toReject: Array<{ entry: ManagedBudgetEntry; reason: string }> = [];
    let missingReasonCount = 0;

    for (const row of entries) {
      const origStatus = normalizeBudgetApprovalStatus(row.approval_status);
      const nextStatus = getEffectiveStatus(row);
      const nextReason = getEffectiveReason(row);
      const origReason = (row.rejection_reason || "").trim();

      if (nextStatus === "approved") {
        if (origStatus !== "approved") {
          toApprove.push(row);
        }
      } else if (nextStatus === "rejected") {
        if (origStatus !== "rejected" || (nextReason && nextReason !== origReason)) {
          toReject.push({ entry: row, reason: nextReason });
          if (nextReason.trim().length < 3) {
            missingReasonCount++;
          }
        }
      }
    }

    const allStagedRejected = entries.filter((r) => getEffectiveStatus(r) === "rejected");

    return {
      toApprove,
      toReject,
      totalChanges: toApprove.length + toReject.length,
      missingReasonCount,
      allStagedRejectedCount: allStagedRejected.length,
    };
  }, [entries, stagedDecisions, sharedRejectReason, applySharedReasonToAllRejected, customRowReasons]);

  const stageRows = (targets: readonly ManagedBudgetEntry[], decision: StagedDecision) => {
    if (!targets.length) return;
    setStagedDecisions((prev) => {
      const next = { ...prev };
      for (const t of targets) {
        next[t.id] = decision;
      }
      return next;
    });
  };

  const handleMarkAll = (decision: "approved" | "rejected", onlyPending = false) => {
    const targets = onlyPending
      ? entries.filter((e) => normalizeBudgetApprovalStatus(e.approval_status) === "pending_approval")
      : entries;
    stageRows(targets, decision);
    setSelectedIds({});
  };

  const handleMarkSelected = (decision: "approved" | "rejected") => {
    if (selectedItems.length === 0) return;
    stageRows(selectedItems, decision);
    setSelectedIds({});
  };

  const handleSelectAllFiltered = () => {
    if (allFilteredSelected) {
      setSelectedIds({});
      return;
    }
    const next: Record<string, boolean> = { ...selectedIds };
    for (const item of filtered) {
      next[item.id] = true;
    }
    setSelectedIds(next);
  };

  const handleSubmitAllDecisions = async () => {
    if (!canApprove) return;
    if (submissionPlan.totalChanges === 0) {
      toast.info("Mark at least one item as Accept or Reject before submitting.");
      return;
    }
    if (submissionPlan.missingReasonCount > 0) {
      toast.error(
        `Please enter a reason (at least 3 characters) for the ${submissionPlan.missingReasonCount} rejected item(s) before submitting.`
      );
      return;
    }

    setBusy(true);
    try {
      const res = await submitBulkBudgetDecisions(
        orgId,
        {
          toApprove: submissionPlan.toApprove,
          toReject: submissionPlan.toReject,
          sharedRejectReason,
        },
        actor
      );
      const parts: string[] = [];
      if (res.approvedCount > 0) parts.push(`${res.approvedCount} approved to pay`);
      if (res.rejectedCount > 0) parts.push(`${res.rejectedCount} rejected (do not pay)`);
      toast.success(`Submitted budget decisions: ${parts.join(", ")}!`);
      setSelectedIds({});
      await onUpdated();
      onOpenChange(false);
    } catch (err: any) {
      toast.error(err?.message || "Failed to submit budget decisions");
    } finally {
      setBusy(false);
    }
  };

  const buildPdfSpec = (): StructuredLongListPdfOptions => {
    const budgetDate = batch?.budgetDate || new Date().toISOString().slice(0, 10);
    return {
      fileName: `Management_Budget_Payment_Decision_${budgetDate}.pdf`,
      orientation: "landscape",
      organisationName: organisationName || "MachineCare Fleet Operations",
      logoUrl: logoUrl || resolveCompanyLogoUrl({ id: orgId, name: organisationName }, organisationName),
      title: `MANAGEMENT BUDGET PAYMENT AUTHORIZATION — ${budgetDate}`,
      subtitle: `Submitted by ${batch?.submittedByName || "Accountant"} · Selective Pay / Do Not Pay authorization with rejection reasons.`,
      metaLines: [
        { label: "Budget Date", value: budgetDate },
        { label: "Submitted By", value: batch?.submittedByName || "Accountant" },
        { label: "Total Items", value: String(entries.length) },
      ],
      kpis: [
        {
          label: "Approved to Pay",
          value: `${summary.approvedCount} item(s)`,
          sublabel: `Tsh ${summary.approvedTzs.toLocaleString()} | $${summary.approvedUsd.toFixed(2)}`,
          tone: "emerald",
        },
        {
          label: "Rejected (Do Not Pay)",
          value: `${summary.rejectedCount} item(s)`,
          sublabel: `Tsh ${summary.rejectedTzs.toLocaleString()} | $${summary.rejectedUsd.toFixed(2)}`,
          tone: summary.rejectedCount > 0 ? "rose" : "default",
        },
        {
          label: "Pending Decision",
          value: `${summary.pendingCount} item(s)`,
          sublabel: `Tsh ${summary.pendingTzs.toLocaleString()} | $${summary.pendingUsd.toFixed(2)}`,
          tone: summary.pendingCount > 0 ? "amber" : "default",
        },
        {
          label: "Total Budget Requested",
          value: `Tsh ${(batch?.totalTzs || 0).toLocaleString()}`,
          sublabel: `USD: $${(batch?.totalUsd || 0).toFixed(2)}`,
          tone: "blue",
        },
      ],
      columns: [
        { key: "idx", label: "#", weight: 0.45, align: "center" },
        { key: "description", label: "Description", weight: 2.3, bold: true },
        { key: "expenses_for", label: "Expenses For", weight: 1.5 },
        { key: "code", label: "Code", weight: 0.9 },
        { key: "truck", label: "Truck", weight: 0.9 },
        { key: "requested_by", label: "Requested By", weight: 1.1 },
        { key: "tzs", label: "Amount (Tsh)", weight: 1.2, align: "right", bold: true },
        { key: "usd", label: "Amount (USD)", weight: 1.0, align: "right", bold: true },
        { key: "decision", label: "Management Decision", weight: 1.35, align: "center", bold: true },
        { key: "reason", label: "Reason Not to Pay / Reviewer", weight: 2.2 },
      ],
      rows: filtered.map((row, idx) => {
        const st = getEffectiveStatus(row);
        const effReason = getEffectiveReason(row);
        return {
          tone:
            st === "approved" ? "approved" : st === "rejected" ? "rejected" : "pending",
          cells: {
            idx: idx + 1,
            description: row.description,
            expenses_for: row.expenses_for || "--",
            code: row.expenses_code || suggestExpenseCode(row.category),
            truck: row.truck_no || "--",
            requested_by: row.requested_by || "--",
            tzs: row.amount_tzs > 0 ? Math.round(row.amount_tzs).toLocaleString("en-US") : "-",
            usd: row.amount_usd > 0 ? `$${row.amount_usd.toFixed(2)}` : "-",
            decision:
              st === "approved"
                ? "APPROVE TO PAY"
                : st === "rejected"
                ? "DO NOT PAY"
                : "PENDING",
            reason:
              st === "rejected"
                ? effReason || "Rejected by Management"
                : row.reviewed_by_name
                ? `Reviewed by ${row.reviewed_by_name}`
                : "Awaiting Management decision",
          },
        };
      }),
      totalsRow: {
        description: `APPROVED TO PAY: ${summary.approvedCount} | DO NOT PAY: ${summary.rejectedCount} | PENDING: ${summary.pendingCount}`,
        tzs: `Tsh ${summary.approvedTzs.toLocaleString()} (Pay)`,
        usd: `$${summary.approvedUsd.toFixed(2)} (Pay)`,
      },
      signatures: [
        "Submitted By (Accountant)",
        "Reviewed By (Finance / Operations)",
        "Authorized By (Management / GM)",
      ],
      footerNote: `${organisationName || "MachineCare Hub"} · Management Budget Payment Authorization (${budgetDate})`,
    };
  };

  if (!batch) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-6xl max-h-[94vh] overflow-y-auto p-4 sm:p-6 space-y-3">
        <DialogHeader>
          <div className="flex flex-wrap items-start justify-between gap-2 pr-6">
            <div>
              <DialogTitle className="flex items-center gap-2 text-base sm:text-lg">
                <Coins className="h-5 w-5 text-primary" />
                Budget Payment Review · {batch.budgetDate}
              </DialogTitle>
              <DialogDescription className="text-xs mt-0.5">
                Submitted by <strong className="text-foreground">{batch.submittedByName}</strong> · Mark all items you want to <strong>Accept</strong> or <strong>Reject</strong>, enter <strong>one shared reason</strong> for rejected items, and click <strong>Submit Decisions</strong> once.
              </DialogDescription>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => printStructuredLongListHtml(buildPdfSpec())}
                className="h-8 text-xs gap-1.5"
              >
                <Printer className="h-3.5 w-3.5" /> Print Sheet
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={async () => {
                  const res = await exportStructuredLongListPdfWithLogo(buildPdfSpec());
                  toast.success(`Downloaded ${res.fileName} (${res.pageCount} page${res.pageCount === 1 ? "" : "s"})`);
                }}
                className="h-8 text-xs gap-1.5 border-primary/40 text-primary hover:bg-primary/10 font-semibold"
              >
                <FileDown className="h-3.5 w-3.5" /> Download PDF
              </Button>
            </div>
          </div>
        </DialogHeader>

        {/* Live Staged KPI Summary Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
          <div className="rounded-lg border border-blue-500/25 bg-blue-500/5 p-2.5">
            <div className="text-[10px] font-bold uppercase text-blue-700 dark:text-blue-300">
              Total Requested ({entries.length})
            </div>
            <div className="font-mono font-black text-sm mt-0.5">
              Tsh {batch.totalTzs.toLocaleString()}
            </div>
            <div className="font-mono text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold">
              USD ${batch.totalUsd.toFixed(2)}
            </div>
          </div>

          <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-2.5">
            <div className="text-[10px] font-bold uppercase text-amber-800 dark:text-amber-300">
              Still Undecided ({summary.pendingCount})
            </div>
            <div className="font-mono font-black text-sm mt-0.5 text-amber-800 dark:text-amber-300">
              Tsh {summary.pendingTzs.toLocaleString()}
            </div>
            <div className="font-mono text-[11px] text-muted-foreground">
              USD ${summary.pendingUsd.toFixed(2)}
            </div>
          </div>

          <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-2.5">
            <div className="text-[10px] font-bold uppercase text-emerald-800 dark:text-emerald-300">
              Marked Accept / Pay ({summary.approvedCount})
            </div>
            <div className="font-mono font-black text-sm mt-0.5 text-emerald-700 dark:text-emerald-300">
              Tsh {summary.approvedTzs.toLocaleString()}
            </div>
            <div className="font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
              USD ${summary.approvedUsd.toFixed(2)}
            </div>
          </div>

          <div className="rounded-lg border border-rose-500/30 bg-rose-500/5 p-2.5">
            <div className="text-[10px] font-bold uppercase text-rose-800 dark:text-rose-300">
              Marked Reject / Do Not Pay ({summary.rejectedCount})
            </div>
            <div className="font-mono font-black text-sm mt-0.5 text-rose-700 dark:text-rose-300">
              Tsh {summary.rejectedTzs.toLocaleString()}
            </div>
            <div className="font-mono text-[11px] text-rose-600 dark:text-rose-400">
              USD ${summary.rejectedUsd.toFixed(2)}
            </div>
          </div>
        </div>

        {/* Whole-Budget & Multi-Select Bulk Decision Bar */}
        <div className="rounded-xl border border-border bg-muted/20 p-2.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-56">
                <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search item, truck, code, reason..."
                  className="pl-8 h-8 text-xs bg-background"
                />
              </div>

              <div className="flex flex-wrap items-center gap-1">
                {[
                  { id: "all", label: `All (${entries.length})` },
                  { id: "pending_approval", label: `Undecided (${summary.pendingCount})` },
                  { id: "approved", label: `Accept (${summary.approvedCount})` },
                  { id: "rejected", label: `Reject (${summary.rejectedCount})` },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setStatusFilter(f.id as any)}
                    className={cn(
                      "px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors cursor-pointer",
                      statusFilter === f.id
                        ? "bg-primary text-primary-foreground border-primary"
                        : "bg-background text-muted-foreground border-border hover:text-foreground"
                    )}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Bulk Mark Buttons */}
            {canApprove && (
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy || filtered.length === 0}
                  onClick={handleSelectAllFiltered}
                  className="h-8 text-xs font-semibold gap-1"
                >
                  <CheckSquare className="h-3.5 w-3.5" />
                  {allFilteredSelected
                    ? "Unselect All"
                    : `Select All (${filtered.length})`}
                </Button>

                {selectedItems.length > 0 ? (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      disabled={busy}
                      onClick={() => handleMarkSelected("approved")}
                      className="h-8 text-xs font-semibold gap-1 bg-emerald-600 hover:bg-emerald-700 text-white"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Mark Selected ({selectedItems.length}) Accept
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => handleMarkSelected("rejected")}
                      className="h-8 text-xs font-semibold gap-1 border-rose-500/50 text-rose-700 dark:text-rose-300 hover:bg-rose-500/10"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      Mark Selected ({selectedItems.length}) Reject
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      disabled={busy}
                      onClick={() => handleMarkAll("approved", false)}
                      className="h-8 text-xs font-semibold gap-1 bg-emerald-600 hover:bg-emerald-700 text-white"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      Accept All ({entries.length})
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => handleMarkAll("rejected", false)}
                      className="h-8 text-xs font-semibold gap-1 border-rose-500/50 text-rose-700 dark:text-rose-300 hover:bg-rose-500/10"
                    >
                      <Ban className="h-3.5 w-3.5" />
                      Reject All ({entries.length})
                    </Button>
                    {originalPendingCount > 0 && originalPendingCount < entries.length && (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => handleMarkAll("approved", true)}
                          className="h-8 text-xs font-semibold gap-1 border-emerald-500/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10"
                        >
                          Accept Pending ({originalPendingCount})
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => handleMarkAll("rejected", true)}
                          className="h-8 text-xs font-semibold gap-1 border-rose-500/40 text-rose-700 dark:text-rose-300 hover:bg-rose-500/10"
                        >
                          Reject Pending ({originalPendingCount})
                        </Button>
                      </>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Budget Items Table — Fast Instant Toggle (No One-by-One Submit Popups!) */}
        <div className="rounded-xl border border-border overflow-hidden bg-card">
          <div className="overflow-auto max-h-[42vh]">
            <table className="w-full text-xs text-left border-collapse">
              <thead className="sticky top-0 z-10 bg-muted border-b border-border text-[10px] uppercase font-bold text-muted-foreground">
                <tr>
                  <th className="py-2.5 px-2.5 w-8 text-center">
                    <input
                      type="checkbox"
                      checked={allOnPageSelected}
                      onChange={(e) => {
                        const next = { ...selectedIds };
                        pagination.pageItems.forEach((r) => {
                          if (e.target.checked) next[r.id] = true;
                          else delete next[r.id];
                        });
                        setSelectedIds(next);
                      }}
                      className="h-3.5 w-3.5 rounded cursor-pointer"
                      aria-label="Select all on page"
                    />
                  </th>
                  <th className="py-2.5 px-3 min-w-[200px]">Description &amp; Expenses For</th>
                  <th className="py-2.5 px-2.5">Code / Truck</th>
                  <th className="py-2.5 px-2.5">Requested By</th>
                  <th className="py-2.5 px-3 text-right">Amount (Tsh)</th>
                  <th className="py-2.5 px-3 text-right">Amount (USD)</th>
                  <th className="py-2.5 px-3 min-w-[180px]">Decision &amp; Reason</th>
                  {canApprove && <th className="py-2.5 px-3 text-right min-w-[165px]">Mark Decision</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {pagination.pageItems.length === 0 ? (
                  <tr>
                    <td colSpan={canApprove ? 8 : 7} className="py-10 text-center text-muted-foreground">
                      No budget items match your current filter.
                    </td>
                  </tr>
                ) : (
                  pagination.pageItems.map((row, idx) => {
                    const st = getEffectiveStatus(row);
                    const origSt = normalizeBudgetApprovalStatus(row.approval_status);
                    const isDirty = st !== origSt;
                    const effReason = getEffectiveReason(row);
                    const num = pagination.startIndex + idx;
                    return (
                      <tr
                        key={row.id}
                        className={cn(
                          "hover:bg-muted/25 transition-colors",
                          st === "approved" && "bg-emerald-500/[0.04]",
                          st === "rejected" && "bg-rose-500/[0.06]",
                          st === "pending_approval" && "bg-amber-500/[0.03]"
                        )}
                      >
                        <td className="py-2.5 px-2.5 text-center">
                          <div className="flex flex-col items-center gap-0.5">
                            <input
                              type="checkbox"
                              checked={Boolean(selectedIds[row.id])}
                              onChange={(e) =>
                                setSelectedIds((prev) => ({
                                  ...prev,
                                  [row.id]: e.target.checked,
                                }))
                              }
                              className="h-3.5 w-3.5 rounded cursor-pointer"
                              aria-label={`Select item ${num}`}
                            />
                            <span className="font-mono text-[9px] text-muted-foreground">{num}</span>
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-foreground">{row.description}</div>
                          {row.expenses_for && (
                            <div className="text-[10.5px] text-muted-foreground">
                              For: <span className="text-foreground/80 font-medium">{row.expenses_for}</span>
                            </div>
                          )}
                          {row.received_by && row.received_by !== "--" && (
                            <div className="text-[10px] text-muted-foreground">
                              Payee: {row.received_by}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-2.5">
                          <Badge variant="outline" className="text-[10px] font-mono font-bold">
                            {row.expenses_code || suggestExpenseCode(row.category)}
                          </Badge>
                          {row.truck_no && row.truck_no !== "--" && (
                            <div className="text-[10px] font-mono text-muted-foreground mt-0.5 flex items-center gap-0.5">
                              <Truck className="h-2.5 w-2.5" /> {row.truck_no}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-2.5 text-foreground">{row.requested_by || "--"}</td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold whitespace-nowrap">
                          {row.amount_tzs > 0 ? Math.round(row.amount_tzs).toLocaleString("en-US") : "-"}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                          {row.amount_usd > 0 ? `$${row.amount_usd.toFixed(2)}` : "-"}
                        </td>
                        <td className="py-2.5 px-3">
                          {st === "approved" ? (
                            <div>
                              <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 text-[10px] font-bold">
                                {isDirty ? "Staged: Accept (Pay)" : "Approved to Pay"}
                              </Badge>
                              {!isDirty && row.reviewed_by_name && (
                                <div className="text-[10px] text-muted-foreground mt-0.5">
                                  By {row.reviewed_by_name}
                                </div>
                              )}
                            </div>
                          ) : st === "rejected" ? (
                            <div className="space-y-1">
                              <Badge className="bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30 text-[10px] font-bold gap-1">
                                <Ban className="h-2.5 w-2.5" />
                                {isDirty ? "Staged: Reject (Do Not Pay)" : "Do Not Pay"}
                              </Badge>
                              <div className="text-[10.5px] text-rose-700 dark:text-rose-300 font-medium leading-snug">
                                {effReason ? (
                                  effReason
                                ) : (
                                  <span className="italic opacity-80">Enter shared reason below…</span>
                                )}
                              </div>
                            </div>
                          ) : (
                            <Badge className="bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30 text-[10px] font-bold">
                              Undecided
                            </Badge>
                          )}
                        </td>
                        {canApprove && (
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center rounded-lg border border-border bg-background p-0.5 gap-0.5">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => stageRows([row], "approved")}
                                className={cn(
                                  "px-2.5 py-1 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer",
                                  st === "approved"
                                    ? "bg-emerald-600 text-white shadow-xs"
                                    : "text-muted-foreground hover:text-emerald-700 hover:bg-emerald-500/10"
                                )}
                              >
                                <CheckCircle2 className="h-3 w-3" /> Accept
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => stageRows([row], "rejected")}
                                className={cn(
                                  "px-2.5 py-1 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer",
                                  st === "rejected"
                                    ? "bg-rose-600 text-white shadow-xs"
                                    : "text-muted-foreground hover:text-rose-700 hover:bg-rose-500/10"
                                )}
                              >
                                <XCircle className="h-3 w-3" /> Reject
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        <DataPaginationBar
          compact
          page={pagination.page}
          totalPages={pagination.totalPages}
          pageSize={pagination.pageSize}
          totalItems={pagination.totalItems}
          startIndex={pagination.startIndex}
          endIndex={pagination.endIndex}
          onPageChange={pagination.setPage}
          onPageSizeChange={pagination.setPageSize}
          itemLabel="budget items"
        />

        {/* Shared Reason for ALL Rejected Items — Write Once, Submit Once! */}
        {canApprove && summary.rejectedCount > 0 && (
          <div className="rounded-xl border border-rose-500/35 bg-rose-500/[0.05] p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label className="text-xs font-bold text-rose-700 dark:text-rose-300 flex items-center gap-1.5">
                <Ban className="h-3.5 w-3.5" />
                Reason Not to Pay (Applies to All {summary.rejectedCount} Rejected Item
                {summary.rejectedCount === 1 ? "" : "s"}) *
              </Label>
              <label className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground cursor-pointer">
                <input
                  type="checkbox"
                  checked={applySharedReasonToAllRejected}
                  onChange={(e) => setApplySharedReasonToAllRejected(e.target.checked)}
                  className="h-3.5 w-3.5 rounded"
                />
                <span>Use this reason for every rejected item</span>
              </label>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {BUDGET_REJECTION_REASON_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setSharedRejectReason(preset)}
                  className={cn(
                    "text-[10.5px] px-2.5 py-1 rounded-md border transition-colors cursor-pointer",
                    sharedRejectReason === preset
                      ? "bg-rose-600 text-white border-rose-600 font-semibold"
                      : "bg-background text-foreground border-border hover:bg-muted"
                  )}
                >
                  {preset}
                </button>
              ))}
            </div>

            <Textarea
              rows={2}
              value={sharedRejectReason}
              onChange={(e) => setSharedRejectReason(e.target.value)}
              placeholder="Write one clear reason for all rejected items (e.g. Deferred to next week's cash flow / Missing supporting invoice)..."
              className="text-xs bg-background"
            />
          </div>
        )}

        {/* Single Batch Submit Footer */}
        <DialogFooter className="pt-2 border-t border-border flex flex-wrap items-center justify-between gap-2 sm:justify-between">
          <div className="text-xs text-muted-foreground flex flex-wrap items-center gap-2">
            {canApprove ? (
              submissionPlan.totalChanges > 0 ? (
                <span>
                  Ready to submit:{" "}
                  <strong className="text-emerald-700 dark:text-emerald-400">
                    {submissionPlan.toApprove.length} Accept
                  </strong>{" "}
                  ·{" "}
                  <strong className="text-rose-700 dark:text-rose-400">
                    {submissionPlan.toReject.length} Reject
                  </strong>
                </span>
              ) : (
                <span>
                  Click <strong>Accept All</strong>, <strong>Reject All</strong>, or mark individual items above, then click <strong>Submit Decisions</strong>.
                </span>
              )
            ) : (
              <span>Read-only budget payment review</span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canApprove && submissionPlan.totalChanges > 0 && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => initializeFromEntries(entries, "none")}
                className="h-9 text-xs gap-1"
              >
                <RotateCcw className="h-3.5 w-3.5" /> Reset Changes
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => onOpenChange(false)}
              className="h-9 text-xs"
            >
              Close
            </Button>
            {canApprove && (
              <Button
                type="button"
                size="sm"
                disabled={busy || submissionPlan.totalChanges === 0}
                onClick={() => void handleSubmitAllDecisions()}
                className="h-9 px-4 text-xs font-bold gap-1.5 bg-primary text-primary-foreground shadow-sm"
              >
                <Send className="h-3.5 w-3.5" />
                {busy
                  ? "Submitting..."
                  : `Submit Decisions${
                      submissionPlan.totalChanges > 0 ? ` (${submissionPlan.totalChanges})` : ""
                    }`}
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
