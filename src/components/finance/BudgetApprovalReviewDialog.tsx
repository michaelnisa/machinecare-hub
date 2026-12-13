import { useMemo, useState } from "react";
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
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  BUDGET_REJECTION_REASON_PRESETS,
  computeBudgetApprovalSummary,
  normalizeBudgetApprovalStatus,
  suggestExpenseCode,
  type DailyBudgetApprovalBatch,
} from "@/lib/dailyBudgetUtils";
import {
  approveBudgetEntriesToPay,
  rejectBudgetEntriesNotToPay,
  type BudgetApprovalActor,
  type ManagedBudgetEntry,
} from "@/services/dailyBudgetApprovalService";
import {
  exportStructuredLongListPdfWithLogo,
  printStructuredLongListHtml,
  type StructuredLongListPdfOptions,
} from "@/lib/longListPdf";
import { resolveCompanyLogoUrl } from "@/components/CompanyBrandLogo";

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
}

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
}: BudgetApprovalReviewDialogProps) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "pending_approval" | "approved" | "rejected">("all");
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);

  // Reason Not to Pay modal state
  const [rejectTargets, setRejectTargets] = useState<ManagedBudgetEntry[]>([]);
  const [rejectReason, setRejectReason] = useState("");

  const entries = batch?.entries || [];

  const summary = useMemo(() => computeBudgetApprovalSummary(entries), [entries]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((item) => {
      const st = normalizeBudgetApprovalStatus(item.approval_status);
      if (statusFilter !== "all" && st !== statusFilter) return false;
      if (!q) return true;
      return (
        item.description.toLowerCase().includes(q) ||
        (item.expenses_for || "").toLowerCase().includes(q) ||
        (item.expenses_code || "").toLowerCase().includes(q) ||
        (item.truck_no || "").toLowerCase().includes(q) ||
        (item.requested_by || "").toLowerCase().includes(q) ||
        (item.received_by || "").toLowerCase().includes(q) ||
        (item.rejection_reason || "").toLowerCase().includes(q)
      );
    });
  }, [entries, search, statusFilter]);

  const pagination = usePagination(filtered, 25);

  const selectedItems = useMemo(
    () => filtered.filter((e) => selectedIds[e.id]),
    [filtered, selectedIds]
  );
  const pendingItems = useMemo(
    () => entries.filter((e) => normalizeBudgetApprovalStatus(e.approval_status) === "pending_approval"),
    [entries]
  );
  const allOnPageSelected =
    pagination.pageItems.length > 0 &&
    pagination.pageItems.every((r) => Boolean(selectedIds[r.id]));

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
        const st = normalizeBudgetApprovalStatus(row.approval_status);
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
                ? row.rejection_reason || "Rejected by Management"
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

  const handleApprove = async (targets: ManagedBudgetEntry[]) => {
    if (!canApprove || !targets.length) return;
    setBusy(true);
    try {
      await approveBudgetEntriesToPay(orgId, targets, actor);
      toast.success(`Approved ${targets.length} budget item(s) to pay!`);
      setSelectedIds({});
      await onUpdated();
    } catch (err: any) {
      toast.error(err?.message || "Failed to approve budget items");
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmReject = async () => {
    if (!canApprove || !rejectTargets.length) return;
    setBusy(true);
    try {
      const res = await rejectBudgetEntriesNotToPay(orgId, rejectTargets, rejectReason, actor);
      toast.info(`Marked ${res.rejectedCount} item(s) as Do Not Pay.`);
      setRejectTargets([]);
      setRejectReason("");
      setSelectedIds({});
      await onUpdated();
    } catch (err: any) {
      toast.error(err?.message || "Please enter a clear reason not to pay.");
    } finally {
      setBusy(false);
    }
  };

  if (!batch) return null;

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-6xl max-h-[92vh] overflow-y-auto p-4 sm:p-6">
          <DialogHeader>
            <div className="flex flex-wrap items-start justify-between gap-2 pr-6">
              <div>
                <DialogTitle className="flex items-center gap-2 text-base sm:text-lg">
                  <Coins className="h-5 w-5 text-primary" />
                  Budget Payment Review · {batch.budgetDate}
                </DialogTitle>
                <DialogDescription className="text-xs mt-0.5">
                  Submitted by <strong className="text-foreground">{batch.submittedByName}</strong> · Accept what to pay and reject what not to pay with a mandatory reason.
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

          {/* KPI Summary Strip */}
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
                Pending Decision ({summary.pendingCount})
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
                Approved to Pay ({summary.approvedCount})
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
                Do Not Pay ({summary.rejectedCount})
              </div>
              <div className="font-mono font-black text-sm mt-0.5 text-rose-700 dark:text-rose-300">
                Tsh {summary.rejectedTzs.toLocaleString()}
              </div>
              <div className="font-mono text-[11px] text-rose-600 dark:text-rose-400">
                USD ${summary.rejectedUsd.toFixed(2)}
              </div>
            </div>
          </div>

          {/* Search, Status Filter & Bulk Decision Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-border bg-muted/20 p-2.5">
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
                  { id: "pending_approval", label: `Pending (${summary.pendingCount})` },
                  { id: "approved", label: `Pay (${summary.approvedCount})` },
                  { id: "rejected", label: `Do Not Pay (${summary.rejectedCount})` },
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

            {canApprove && (
              <div className="flex flex-wrap items-center gap-1.5">
                {selectedItems.length > 0 ? (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      disabled={busy}
                      onClick={() => void handleApprove(selectedItems)}
                      className="h-8 text-xs font-semibold gap-1 bg-emerald-600 hover:bg-emerald-700 text-white"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Approve Selected ({selectedItems.length}) to Pay
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => {
                        setRejectTargets(selectedItems);
                        setRejectReason("");
                      }}
                      className="h-8 text-xs font-semibold gap-1 border-rose-500/40 text-rose-700 dark:text-rose-300 hover:bg-rose-500/10"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      Do Not Pay ({selectedItems.length})
                    </Button>
                  </>
                ) : (
                  pendingItems.length > 0 && (
                    <Button
                      type="button"
                      size="sm"
                      disabled={busy}
                      onClick={() => void handleApprove(pendingItems)}
                      className="h-8 text-xs font-semibold gap-1 bg-emerald-600 hover:bg-emerald-700 text-white"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      Approve All Pending ({pendingItems.length}) to Pay
                    </Button>
                  )
                )}
              </div>
            )}
          </div>

          {/* Line-by-Line Selective Approval Table (Paginated for Long Lists) */}
          <div className="rounded-xl border border-border overflow-hidden bg-card">
            <div className="overflow-auto max-h-[48vh]">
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
                    {canApprove && <th className="py-2.5 px-3 text-right min-w-[155px]">Action</th>}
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
                      const st = normalizeBudgetApprovalStatus(row.approval_status);
                      const num = pagination.startIndex + idx;
                      return (
                        <tr
                          key={row.id}
                          className={cn(
                            "hover:bg-muted/25 transition-colors",
                            st === "approved" && "bg-emerald-500/[0.03]",
                            st === "rejected" && "bg-rose-500/[0.05]",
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
                                  Approved to Pay
                                </Badge>
                                {row.reviewed_by_name && (
                                  <div className="text-[10px] text-muted-foreground mt-0.5">
                                    By {row.reviewed_by_name}
                                  </div>
                                )}
                              </div>
                            ) : st === "rejected" ? (
                              <div className="space-y-0.5">
                                <Badge className="bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30 text-[10px] font-bold gap-1">
                                  <Ban className="h-2.5 w-2.5" /> Do Not Pay
                                </Badge>
                                <div className="text-[10.5px] text-rose-700 dark:text-rose-300 font-medium leading-snug">
                                  {row.rejection_reason || "Rejected by Management"}
                                </div>
                              </div>
                            ) : (
                              <Badge className="bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30 text-[10px] font-bold">
                                Pending Decision
                              </Badge>
                            )}
                          </td>
                          {canApprove && (
                            <td className="py-2.5 px-3 text-right whitespace-nowrap">
                              <div className="flex items-center justify-end gap-1.5">
                                <Button
                                  type="button"
                                  size="sm"
                                  disabled={busy || st === "approved"}
                                  onClick={() => void handleApprove([row])}
                                  className="h-7 px-2.5 text-[11px] font-semibold bg-emerald-600 hover:bg-emerald-700 text-white gap-1"
                                >
                                  <CheckCircle2 className="h-3 w-3" /> Pay
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={busy}
                                  onClick={() => {
                                    setRejectTargets([row]);
                                    setRejectReason(row.rejection_reason || "");
                                  }}
                                  className="h-7 px-2 text-[11px] font-semibold border-rose-500/40 text-rose-700 dark:text-rose-300 hover:bg-rose-500/10 gap-1"
                                >
                                  <XCircle className="h-3 w-3" /> Reject
                                </Button>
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

          <DialogFooter className="pt-1">
            <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Mandatory Reason Not to Pay Dialog */}
      <Dialog
        open={rejectTargets.length > 0}
        onOpenChange={(v) => {
          if (!v) {
            setRejectTargets([]);
            setRejectReason("");
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-rose-700 dark:text-rose-300 text-base">
              <XCircle className="h-5 w-5" />
              Reason Not to Pay ({rejectTargets.length} item{rejectTargets.length === 1 ? "" : "s"})
            </DialogTitle>
            <DialogDescription className="text-xs">
              Specify why Management is not approving payment. The Accountant will immediately see this reason on the budget sheet.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-1">
            <div className="max-h-24 overflow-y-auto rounded-lg border border-border bg-muted/30 p-2 text-xs space-y-1">
              {rejectTargets.map((item) => (
                <div key={item.id} className="flex justify-between gap-2">
                  <span className="font-semibold truncate">{item.description}</span>
                  <span className="font-mono text-muted-foreground shrink-0">
                    {item.amount_tzs > 0 ? `Tsh ${Math.round(item.amount_tzs).toLocaleString()}` : ""}
                    {item.amount_usd > 0 ? ` $${item.amount_usd.toFixed(2)}` : ""}
                  </span>
                </div>
              ))}
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-bold">Quick Reason Presets</Label>
              <div className="flex flex-wrap gap-1.5">
                {BUDGET_REJECTION_REASON_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setRejectReason(preset)}
                    className={cn(
                      "text-[10.5px] px-2 py-1 rounded-md border transition-colors cursor-pointer",
                      rejectReason === preset
                        ? "bg-rose-600 text-white border-rose-600 font-semibold"
                        : "bg-muted/40 text-foreground border-border hover:bg-muted"
                    )}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-bold">Reason Not to Pay *</Label>
              <Textarea
                rows={3}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Enter exact reason not to pay this item..."
                className="text-xs"
              />
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => {
                setRejectTargets([]);
                setRejectReason("");
              }}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={busy || rejectReason.trim().length < 3}
              onClick={() => void handleConfirmReject()}
              className="bg-rose-600 hover:bg-rose-700 text-white font-semibold gap-1.5"
            >
              <Ban className="h-3.5 w-3.5" />
              Confirm Do Not Pay
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
