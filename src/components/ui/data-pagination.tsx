import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
} from "lucide-react";
import { cn } from "@/lib/utils";

export const DEFAULT_PAGE_SIZE_OPTIONS = [25, 50, 100, 200, 0] as const;

export interface PaginationState<T> {
  page: number;
  setPage: (next: number) => void;
  pageSize: number;
  setPageSize: (next: number) => void;
  totalItems: number;
  totalPages: number;
  startIndex: number;
  endIndex: number;
  pageItems: T[];
  pagedItems: T[];
}

/**
 * Pure pagination helper usable in hooks and unit tests.
 * Passing pageSize <= 0 shows all items on a single page.
 */
export function computePaginationSlice<T>(
  items: readonly T[],
  page: number,
  pageSize: number
): {
  safePage: number;
  totalItems: number;
  totalPages: number;
  startIndex: number;
  endIndex: number;
  pageItems: T[];
} {
  const totalItems = Array.isArray(items) ? items.length : 0;
  if (totalItems === 0) {
    return {
      safePage: 1,
      totalItems: 0,
      totalPages: 1,
      startIndex: 0,
      endIndex: 0,
      pageItems: [],
    };
  }

  if (pageSize <= 0) {
    return {
      safePage: 1,
      totalItems,
      totalPages: 1,
      startIndex: 1,
      endIndex: totalItems,
      pageItems: items.slice(),
    };
  }

  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, Math.floor(page) || 1), totalPages);
  const startZero = (safePage - 1) * pageSize;
  const endZero = Math.min(totalItems, startZero + pageSize);

  return {
    safePage,
    totalItems,
    totalPages,
    startIndex: startZero + 1,
    endIndex: endZero,
    pageItems: items.slice(startZero, endZero),
  };
}

/**
 * Reusable React hook to paginate long lists smoothly across tables, cards, and modals.
 * Automatically clamps the current page when filters or searches reduce item count.
 */
export function usePagination<T>(
  items: readonly T[],
  defaultPageSize = 25
): PaginationState<T> {
  const [page, setPageRaw] = useState(1);
  const [pageSize, setPageSizeRaw] = useState(defaultPageSize);

  const computed = useMemo(
    () => computePaginationSlice(items, page, pageSize),
    [items, page, pageSize]
  );

  useEffect(() => {
    if (page !== computed.safePage) {
      setPageRaw(computed.safePage);
    }
  }, [page, computed.safePage]);

  const setPage = (next: number) => {
    const clamped = Math.min(Math.max(1, Math.floor(next) || 1), computed.totalPages);
    setPageRaw(clamped);
  };

  const setPageSize = (next: number) => {
    setPageSizeRaw(next);
    setPageRaw(1);
  };

  return {
    page: computed.safePage,
    setPage,
    pageSize,
    setPageSize,
    totalItems: computed.totalItems,
    totalPages: computed.totalPages,
    startIndex: computed.startIndex,
    endIndex: computed.endIndex,
    pageItems: computed.pageItems,
    pagedItems: computed.pageItems,
  };
}

function buildVisiblePages(current: number, total: number): Array<number | "ellipsis"> {
  if (total <= 7) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  const pages: Array<number | "ellipsis"> = [1];
  const left = Math.max(2, current - 1);
  const right = Math.min(total - 1, current + 1);

  if (left > 2) pages.push("ellipsis");
  for (let p = left; p <= right; p++) {
    pages.push(p);
  }
  if (right < total - 1) pages.push("ellipsis");
  pages.push(total);
  return pages;
}

interface DataPaginationBarProps {
  page: number;
  totalPages: number;
  pageSize: number;
  totalItems: number;
  startIndex?: number;
  endIndex?: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (pageSize: number) => void;
  itemLabel?: string;
  pageSizeOptions?: readonly number[];
  className?: string;
  compact?: boolean;
}

export function DataPaginationBar({
  page,
  totalPages,
  pageSize,
  totalItems,
  startIndex,
  endIndex,
  onPageChange,
  onPageSizeChange,
  itemLabel = "items",
  pageSizeOptions = DEFAULT_PAGE_SIZE_OPTIONS,
  className,
  compact = false,
}: DataPaginationBarProps) {
  const [jumpInput, setJumpInput] = useState("");

  if (!totalItems || totalItems <= 0) return null;

  const safePageSize = pageSize && pageSize > 0 ? pageSize : totalItems;
  const safeStartIndex =
    typeof startIndex === "number" ? startIndex : Math.min(totalItems, (Math.max(1, page) - 1) * safePageSize + 1);
  const safeEndIndex =
    typeof endIndex === "number" ? endIndex : Math.min(totalItems, safeStartIndex + safePageSize - 1);
  const safeOptions = Array.isArray(pageSizeOptions) ? pageSizeOptions : DEFAULT_PAGE_SIZE_OPTIONS;
  const visiblePages = buildVisiblePages(page || 1, totalPages || 1);

  const handleJumpSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseInt(jumpInput, 10);
    if (!isNaN(parsed) && parsed >= 1 && parsed <= totalPages) {
      onPageChange(parsed);
      setJumpInput("");
    }
  };

  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-border bg-muted/20 px-3 py-2 text-xs print:hidden",
        compact && "py-1.5 px-2.5 rounded-lg",
        className
      )}
    >
      {/* Left: Range summary & page size picker */}
      <div className="flex flex-wrap items-center gap-3 text-muted-foreground">
        <span>
          Showing{" "}
          <strong className="font-mono text-foreground">
            {safeStartIndex.toLocaleString()}–{safeEndIndex.toLocaleString()}
          </strong>{" "}
          of{" "}
          <strong className="font-mono text-foreground">
            {totalItems.toLocaleString()}
          </strong>{" "}
          {itemLabel}
        </span>

        {onPageSizeChange && (
          <label className="inline-flex items-center gap-1.5">
            <span className="text-[11px]">Per page:</span>
            <select
              aria-label="Rows per page"
              value={pageSize}
              onChange={(e) => onPageSizeChange(Number(e.target.value))}
              className="h-7 rounded-md border border-input bg-background px-2 text-xs font-semibold text-foreground"
            >
              {safeOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt === 0 ? `All (${totalItems})` : opt}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {/* Right: Page navigation + jump-to-page for long lists */}
      {totalPages > 1 && (
        <div className="flex flex-wrap items-center gap-1">
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="h-7 w-7"
            disabled={page <= 1}
            onClick={() => onPageChange(1)}
            title="First page"
          >
            <ChevronsLeft className="h-3.5 w-3.5" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="h-7 w-7"
            disabled={page <= 1}
            onClick={() => onPageChange(page - 1)}
            title="Previous page"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </Button>

          <div className="hidden sm:flex items-center gap-1">
            {visiblePages.map((item, idx) =>
              item === "ellipsis" ? (
                <span key={`el-${idx}`} className="px-1.5 text-muted-foreground select-none">
                  …
                </span>
              ) : (
                <Button
                  key={item}
                  type="button"
                  size="sm"
                  variant={item === page ? "default" : "outline"}
                  className={cn(
                    "h-7 min-w-7 px-2 text-xs font-mono",
                    item === page && "font-bold"
                  )}
                  onClick={() => onPageChange(item)}
                >
                  {item}
                </Button>
              )
            )}
          </div>

          <span className="sm:hidden px-2 font-mono text-[11px] font-semibold text-foreground">
            {page} / {totalPages}
          </span>

          <Button
            type="button"
            variant="outline"
            size="icon"
            className="h-7 w-7"
            disabled={page >= totalPages}
            onClick={() => onPageChange(page + 1)}
            title="Next page"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="h-7 w-7"
            disabled={page >= totalPages}
            onClick={() => onPageChange(totalPages)}
            title="Last page"
          >
            <ChevronsRight className="h-3.5 w-3.5" />
          </Button>

          {totalPages > 5 && (
            <form onSubmit={handleJumpSubmit} className="hidden md:flex items-center gap-1 ml-1.5">
              <span className="text-[11px] text-muted-foreground">Go:</span>
              <Input
                type="number"
                min={1}
                max={totalPages}
                value={jumpInput}
                onChange={(e) => setJumpInput(e.target.value)}
                placeholder={`${page}`}
                className="h-7 w-14 px-1.5 text-xs font-mono text-center bg-background"
                aria-label="Jump to page"
              />
            </form>
          )}
        </div>
      )}
    </div>
  );
}
