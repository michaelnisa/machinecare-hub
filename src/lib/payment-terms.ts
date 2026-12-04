/**
 * Structured Payment Terms Engine for Fleet Operations & Finance.
 *
 * Parses commercial freight payment terms (100% Full Payment, Split Advance/Balance,
 * Post-Delivery Credit / Net N Days, and Upon Delivery & Offloading) into exact
 * milestone percentages, amounts, and target settlement dates so Create Trip,
 * Fleet Operations, Finance Trips, Waybills, and Commercial Invoices stay 100% aligned.
 */

export type PaymentTermModelType =
  | "full_upfront"
  | "split"
  | "post_delivery_credit"
  | "on_delivery";

export type PaymentDueBasis = "dispatch" | "delivery";

export interface ParsePaymentTermsOptions {
  totalAmount?: number | null;
  currency?: "TZS" | "USD";
  startDate?: string | Date | null;
  estimatedReturnDate?: string | Date | null;
  estimatedTurnaroundDays?: number | null;
}

export interface ParsedPaymentTerms {
  rawTerms: string;
  model: PaymentTermModelType;
  modelLabel: string;
  shortBadge: string;
  advancePercent: number;
  balancePercent: number;
  creditDays: number;
  dueBasis: PaymentDueBasis;
  advanceMilestone: string;
  balanceMilestone: string;
  totalAmount: number;
  advanceAmount: number;
  balanceAmount: number;
  currency: "TZS" | "USD";
  advanceDueDate: string;
  dueDate: string;
  requiresAdvanceBeforeDispatch: boolean;
}

export interface TripPaymentPlanSnapshot {
  raw_terms: string;
  model: PaymentTermModelType;
  model_label: string;
  short_badge: string;
  advance_percent: number;
  balance_percent: number;
  credit_days: number;
  due_basis: PaymentDueBasis;
  advance_milestone: string;
  balance_milestone: string;
  advance_amount: number;
  balance_amount: number;
  total_amount: number;
  currency: "TZS" | "USD";
  advance_due_date: string;
  due_date: string;
}

function toValidDate(input?: string | Date | null, fallback?: Date): Date {
  if (input instanceof Date && !Number.isNaN(input.getTime())) {
    return new Date(input.getTime());
  }
  if (typeof input === "string" && input.trim()) {
    const parsed = new Date(input);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed;
    }
  }
  return fallback ? new Date(fallback.getTime()) : new Date();
}

function addDays(base: Date, days: number): Date {
  const next = new Date(base.getTime());
  next.setDate(next.getDate() + Math.max(0, Math.round(days)));
  return next;
}

export function toIsoDateString(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function roundTermAmount(amount: number, currency: "TZS" | "USD"): number {
  const safe = Number.isFinite(amount) ? Math.max(0, amount) : 0;
  return currency === "USD" ? Math.round(safe * 100) / 100 : Math.round(safe);
}

export function formatTermAmount(amount: number, currency: "TZS" | "USD"): string {
  const rounded = roundTermAmount(amount, currency);
  if (currency === "USD") {
    return `$${rounded.toLocaleString(undefined, {
      minimumFractionDigits: rounded % 1 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    })} USD`;
  }
  return `TZS ${Math.round(rounded).toLocaleString()}`;
}

function extractCreditDays(text: string): number {
  // Matches: "after 30 days", "30 days after delivery", "Net 30", "within 14 days", "45-day", "60d"
  const patterns = [
    /\bnet\s*[-]?\s*(\d{1,3})\b/i,
    /\bafter\s+(\d{1,3})\s*[-]?\s*days?\b/i,
    /\bwithin\s+(\d{1,3})\s*[-]?\s*days?\b/i,
    /\b(\d{1,3})\s*[-]?\s*days?\s+(?:after|from|post|credit|invoic)/i,
    /\b(\d{1,3})\s*days?\b/i,
  ];
  for (const regex of patterns) {
    const m = text.match(regex);
    if (m && m[1]) {
      const val = Number(m[1]);
      if (Number.isFinite(val) && val > 0 && val <= 365) {
        return Math.round(val);
      }
    }
  }
  return 0;
}

function extractPercentages(text: string): { advance?: number; balance?: number } {
  // Pattern 1: "70/30" or "70 / 30"
  const slashMatch = text.match(/\b(\d{1,3})\s*\/\s*(\d{1,3})\b/);
  if (slashMatch) {
    const a = Number(slashMatch[1]);
    const b = Number(slashMatch[2]);
    if (a + b === 100 && a >= 0 && b >= 0) {
      return { advance: a, balance: b };
    }
  }

  // Pattern 2: All explicit percentages in text (e.g. "Advance 70% and 30% after 30 days", "50% advance 50% after delivery")
  const pctMatches = Array.from(text.matchAll(/(\d{1,3})\s*%/g)).map((m) => Number(m[1]));
  if (pctMatches.length >= 2) {
    const a = pctMatches[0];
    const b = pctMatches[1];
    if (a + b === 100 && a > 0 && a < 100) {
      return { advance: a, balance: b };
    }
  }
  if (pctMatches.length === 1) {
    const p = pctMatches[0];
    if (p === 100) {
      return { advance: 100, balance: 0 };
    }
    if (p > 0 && p < 100) {
      // Single percentage like "70% Advance" or "30% Deposit"
      return { advance: p, balance: 100 - p };
    }
  }

  return {};
}

export function parsePaymentTerms(
  termsText?: string | null,
  options: ParsePaymentTermsOptions = {}
): ParsedPaymentTerms {
  const rawTerms = (termsText || "").trim() || "Upon Delivery & Offloading";
  const lower = rawTerms.toLowerCase();
  const currency: "TZS" | "USD" = options.currency === "USD" ? "USD" : "TZS";
  const totalAmount = roundTermAmount(Number(options.totalAmount) || 0, currency);

  const dispatchDate = toValidDate(options.startDate);
  const turnaroundDays = Math.max(0, Number(options.estimatedTurnaroundDays) || 0);
  const deliveryDate = options.estimatedReturnDate
    ? toValidDate(options.estimatedReturnDate, addDays(dispatchDate, turnaroundDays))
    : addDays(dispatchDate, turnaroundDays);

  const pct = extractPercentages(rawTerms);
  const creditDays = extractCreditDays(rawTerms);

  let model: PaymentTermModelType = "on_delivery";
  let advancePercent = 0;
  let balancePercent = 100;
  let dueBasis: PaymentDueBasis = "delivery";
  let advanceMilestone = "No Advance Required";
  let balanceMilestone = "Upon Delivery & Offloading";
  let modelLabel = "Upon Delivery & Offloading";
  let shortBadge = "On Delivery";

  const hasFullUpfrontKeywords =
    pct.advance === 100 ||
    /\b100\s*%\b/.test(lower) ||
    /\bfull\s+payment\b/.test(lower) ||
    /\bupfront\b/.test(lower) ||
    /\bprepaid\b/.test(lower) ||
    /\bcash\s+(?:on|before)\s+(?:booking|dispatch|loading)\b/.test(lower);

  const hasPostDeliveryCreditOnly =
    !pct.advance &&
    creditDays > 0;

  const hasSplit =
    pct.advance !== undefined &&
    pct.advance > 0 &&
    pct.advance < 100;

  if (hasSplit) {
    model = "split";
    advancePercent = pct.advance!;
    balancePercent = pct.balance ?? 100 - advancePercent;
    dueBasis = "delivery";

    if (/upon\s+booking|before\s+dispatch|pre[- ]?dispatch/i.test(rawTerms)) {
      advanceMilestone = "Upon Booking / Dispatch";
    } else if (/upon\s+loading/i.test(rawTerms)) {
      advanceMilestone = "Upon Loading";
    } else {
      advanceMilestone = "Advance on Dispatch";
    }

    if (creditDays > 0) {
      balanceMilestone = `${creditDays} days after delivery / invoicing`;
      shortBadge = `${advancePercent}/${balancePercent} · ${creditDays}d`;
      modelLabel = `Split ${advancePercent}% Advance / ${balancePercent}% (Net ${creditDays}d)`;
    } else if (/offloading/i.test(rawTerms)) {
      balanceMilestone = "Upon Delivery & Offloading";
      shortBadge = `${advancePercent}/${balancePercent} · Deliv`;
      modelLabel = `Split ${advancePercent}% Advance / ${balancePercent}% On Offloading`;
    } else if (/pod|waybill/i.test(rawTerms)) {
      balanceMilestone = "Upon POD Submission";
      shortBadge = `${advancePercent}/${balancePercent} · POD`;
      modelLabel = `Split ${advancePercent}% Advance / ${balancePercent}% On POD`;
    } else {
      balanceMilestone = "After Delivery";
      shortBadge = `${advancePercent}/${balancePercent} · Deliv`;
      modelLabel = `Split ${advancePercent}% Advance / ${balancePercent}% After Delivery`;
    }
  } else if (hasFullUpfrontKeywords && creditDays === 0 && !/after\s+delivery|upon\s+delivery|offloading/i.test(lower)) {
    model = "full_upfront";
    advancePercent = 100;
    balancePercent = 0;
    dueBasis = "dispatch";
    advanceMilestone = /booking/i.test(rawTerms)
      ? "100% Upon Booking"
      : /loading/i.test(rawTerms)
      ? "100% Upon Loading"
      : "100% Upfront Payment";
    balanceMilestone = "Paid in Full Upfront";
    modelLabel = "100% Full Payment (Upfront)";
    shortBadge = "100% Full";
  } else if (hasPostDeliveryCreditOnly) {
    model = "post_delivery_credit";
    advancePercent = 0;
    balancePercent = 100;
    dueBasis = /from\s+invoice|invoice\s+date/i.test(rawTerms) ? "dispatch" : "delivery";
    advanceMilestone = "No Advance (Credit Account)";
    balanceMilestone = `${creditDays} days after ${dueBasis === "dispatch" ? "invoice date" : "delivery / invoicing"}`;
    modelLabel = `Post-Delivery Credit (${creditDays} Days)`;
    shortBadge = `Net ${creditDays}d`;
  } else {
    model = "on_delivery";
    advancePercent = 0;
    balancePercent = 100;
    dueBasis = "delivery";
    advanceMilestone = "No Advance Required";
    balanceMilestone = /pod|waybill/i.test(rawTerms)
      ? "Upon POD Submission"
      : "Upon Delivery & Offloading";
    modelLabel = "Upon Delivery & Offloading";
    shortBadge = "On Delivery";
  }

  const advanceAmount =
    advancePercent === 100
      ? totalAmount
      : advancePercent === 0
      ? 0
      : roundTermAmount((totalAmount * advancePercent) / 100, currency);
  const balanceAmount = roundTermAmount(Math.max(totalAmount - advanceAmount, 0), currency);

  const advanceDueDate = advancePercent > 0 ? toIsoDateString(dispatchDate) : "";

  let finalDueDateObj: Date;
  if (model === "full_upfront") {
    finalDueDateObj = dispatchDate;
  } else if (model === "post_delivery_credit" || model === "split") {
    const anchor = dueBasis === "dispatch" ? dispatchDate : deliveryDate;
    finalDueDateObj = addDays(anchor, creditDays);
  } else {
    finalDueDateObj = deliveryDate;
  }

  return {
    rawTerms,
    model,
    modelLabel,
    shortBadge,
    advancePercent,
    balancePercent,
    creditDays,
    dueBasis,
    advanceMilestone,
    balanceMilestone,
    totalAmount,
    advanceAmount,
    balanceAmount,
    currency,
    advanceDueDate,
    dueDate: toIsoDateString(finalDueDateObj),
    requiresAdvanceBeforeDispatch: advancePercent > 0,
  };
}

export function buildPaymentPlanMetadata(
  termsText?: string | null,
  options: ParsePaymentTermsOptions = {}
): TripPaymentPlanSnapshot {
  const p = parsePaymentTerms(termsText, options);
  return {
    raw_terms: p.rawTerms,
    model: p.model,
    model_label: p.modelLabel,
    short_badge: p.shortBadge,
    advance_percent: p.advancePercent,
    balance_percent: p.balancePercent,
    credit_days: p.creditDays,
    due_basis: p.dueBasis,
    advance_milestone: p.advanceMilestone,
    balance_milestone: p.balanceMilestone,
    advance_amount: p.advanceAmount,
    balance_amount: p.balanceAmount,
    total_amount: p.totalAmount,
    currency: p.currency,
    advance_due_date: p.advanceDueDate,
    due_date: p.dueDate,
  };
}

export function formatPaymentScheduleSummary(
  parsed: ParsedPaymentTerms,
  displayCurrency?: "TZS" | "USD"
): string {
  const cur = displayCurrency || parsed.currency;
  if (parsed.model === "full_upfront") {
    return parsed.totalAmount > 0
      ? `100% Full Payment (${formatTermAmount(parsed.totalAmount, cur)}) due on dispatch (${parsed.dueDate})`
      : `100% Full Payment due on dispatch (${parsed.dueDate})`;
  }
  if (parsed.model === "split") {
    const advStr =
      parsed.totalAmount > 0
        ? `${parsed.advancePercent}% Advance (${formatTermAmount(parsed.advanceAmount, cur)})`
        : `${parsed.advancePercent}% Advance`;
    const balStr =
      parsed.totalAmount > 0
        ? `${parsed.balancePercent}% Balance (${formatTermAmount(parsed.balanceAmount, cur)})`
        : `${parsed.balancePercent}% Balance`;
    return `${advStr} due ${parsed.advanceDueDate || "on dispatch"} · ${balStr} due ${parsed.balanceMilestone} (${parsed.dueDate})`;
  }
  if (parsed.model === "post_delivery_credit") {
    return parsed.totalAmount > 0
      ? `100% (${formatTermAmount(parsed.totalAmount, cur)}) due ${parsed.creditDays} days after delivery (${parsed.dueDate})`
      : `Net ${parsed.creditDays} days after delivery (${parsed.dueDate})`;
  }
  return parsed.totalAmount > 0
    ? `100% (${formatTermAmount(parsed.totalAmount, cur)}) due ${parsed.balanceMilestone} (${parsed.dueDate})`
    : `${parsed.balanceMilestone} (${parsed.dueDate})`;
}

/**
 * Extracts agreed Payment Terms from an invoice's notes text when stored via Create Trip or Finance Invoices.
 */
export function extractPaymentTermsFromNotes(notes?: string | null): string | null {
  if (!notes) return null;
  const match = notes.match(/Payment Terms:\s*([^\n\r|]+)/i);
  if (match && match[1]) {
    const cleaned = match[1].trim();
    if (cleaned) return cleaned;
  }
  return null;
}

/**
 * Replaces or appends structured Payment Terms & Schedule lines cleanly into invoice notes.
 */
export function upsertPaymentTermsInNotes(
  existingNotes: string,
  termsText: string,
  options: ParsePaymentTermsOptions = {}
): string {
  const parsed = parsePaymentTerms(termsText, options);
  const scheduleLine = formatPaymentScheduleSummary(parsed, options.currency);
  const cleanedLines = (existingNotes || "")
    .split(/\r?\n/)
    .filter(
      (line) =>
        !/^\s*Payment Terms:/i.test(line) &&
        !/^\s*Payment Schedule:/i.test(line)
    )
    .map((l) => l.trimEnd());

  while (cleanedLines.length > 0 && cleanedLines[cleanedLines.length - 1] === "") {
    cleanedLines.pop();
  }

  cleanedLines.push(`Payment Terms: ${parsed.rawTerms}`);
  cleanedLines.push(`Payment Schedule: ${scheduleLine}`);
  return cleanedLines.join("\n").trim();
}
