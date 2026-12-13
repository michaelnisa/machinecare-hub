import jsPDF from "jspdf";
import { loadLogoAsDataUrl, resolveCompanyLogoUrl } from "@/components/CompanyBrandLogo";

export interface PdfTableColumn {
  key: string;
  label: string;
  /** Relative width weight; engine scales weights proportionally to fill printable width. */
  weight: number;
  align?: "left" | "right" | "center";
  bold?: boolean;
}

export interface PdfKpiBox {
  label: string;
  value: string;
  sublabel?: string;
  tone?: "default" | "blue" | "emerald" | "amber" | "rose";
}

export interface PdfTableRow {
  cells: Record<string, string | number | null | undefined>;
  tone?: "default" | "approved" | "rejected" | "pending" | "subtotal";
}

export interface StructuredLongListPdfOptions {
  fileName: string;
  orientation?: "portrait" | "landscape";
  organisationName: string;
  /** Optional company logo URL (falls back to Logistixware logo when applicable). */
  logoUrl?: string | null;
  /** Optional preloaded PNG/JPEG data URL used by native jsPDF vector export. */
  logoDataUrl?: string | null;
  title: string;
  subtitle?: string;
  metaLines?: Array<{ label: string; value: string }>;
  kpis?: PdfKpiBox[];
  columns: PdfTableColumn[];
  rows: PdfTableRow[];
  totalsRow?: Record<string, string | number | null | undefined>;
  totalsLabel?: string;
  signatures?: string[];
  footerNote?: string;
  emptyMessage?: string;
}

type Rgb = [number, number, number];

const TONE_FILL: Record<NonNullable<PdfTableRow["tone"]>, Rgb | null> = {
  default: null,
  approved: [236, 253, 245],
  rejected: [255, 241, 242],
  pending: [255, 251, 235],
  subtotal: [241, 245, 249],
};

const KPI_STYLE: Record<NonNullable<PdfKpiBox["tone"]>, { fill: Rgb; border: Rgb; value: Rgb }> = {
  default: { fill: [248, 250, 252], border: [203, 213, 225], value: [15, 23, 42] },
  blue: { fill: [239, 246, 255], border: [147, 197, 253], value: [30, 64, 175] },
  emerald: { fill: [236, 253, 245], border: [110, 231, 183], value: [6, 95, 70] },
  amber: { fill: [255, 251, 235], border: [252, 211, 77], value: [146, 64, 14] },
  rose: { fill: [255, 241, 242], border: [253, 164, 175], value: [159, 18, 57] },
};

function sanitizeCell(val: string | number | null | undefined): string {
  if (val === null || val === undefined) return "";
  return String(val)
    .replace(/\u2192/g, "->")
    .replace(/\u2014/g, "-")
    .replace(/\u2013/g, "-")
    .replace(/\u2022/g, "|")
    .replace(/\u00b7/g, "|")
    .replace(/[\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeHtml(val: string | number | null | undefined): string {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Pure helper to calculate proportional column widths in mm that always sum exactly to usableWidth.
 */
export function computeProportionalColumnWidths(
  columns: readonly Pick<PdfTableColumn, "weight">[],
  usableWidthMm: number
): number[] {
  const safeWeights = columns.map((c) => (Number.isFinite(c.weight) && c.weight > 0 ? c.weight : 1));
  const totalWeight = safeWeights.reduce((s, w) => s + w, 0) || 1;
  return safeWeights.map((w) => (w / totalWeight) * usableWidthMm);
}

/**
 * Generates a crisp, native vector multi-page PDF directly with jsPDF.
 *
 * Unlike html2canvas snapshots, this handles 10 rows or 2,000+ rows without browser canvas
 * pixel limits, NEVER slices rows in half across page breaks, repeats table column headers
 * automatically on every page, wraps long text cleanly, and stamps running "Page X of Y" footers.
 */
export function buildStructuredLongListPdf(options: StructuredLongListPdfOptions): jsPDF {
  const orientation = options.orientation || "landscape";
  const pdf = new jsPDF({
    orientation,
    unit: "mm",
    format: "a4",
    compress: true,
  });

  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const marginX = 9;
  const marginTop = 10;
  const footerHeight = 9;
  const maxY = pageHeight - footerHeight - 4;
  const usableWidth = pageWidth - marginX * 2;

  const colWidths = computeProportionalColumnWidths(options.columns, usableWidth);
  const colCount = options.columns.length;
  const bodyFontSize = colCount >= 12 ? 6.8 : colCount >= 9 ? 7.5 : 8.2;
  const headerFontSize = colCount >= 12 ? 6.6 : 7.3;
  const lineHeight = bodyFontSize * 0.44 + 0.85;
  const cellPadX = 1.4;
  const cellPadY = 1.5;

  let y = marginTop;

  const drawTopHeader = (isContinuation: boolean) => {
    y = marginTop;
    if (!isContinuation) {
      // Top solid brand bar
      pdf.setFillColor(15, 23, 42);
      pdf.rect(marginX, y, usableWidth, 1.5, "F");
      y += 4.5;

      // Optional embedded company logo on the left of the letterhead
      let textLeftX = marginX;
      let logoBottomY = y;
      if (options.logoDataUrl && options.logoDataUrl.startsWith("data:image/")) {
        try {
          const isJpeg =
            options.logoDataUrl.startsWith("data:image/jpeg") ||
            options.logoDataUrl.startsWith("data:image/jpg");
          const imgFormat = isJpeg ? "JPEG" : "PNG";
          const logoBoxSize = 15;
          pdf.addImage(options.logoDataUrl, imgFormat, marginX, y - 2.5, logoBoxSize, logoBoxSize, undefined, "FAST");
          textLeftX = marginX + logoBoxSize + 3.5;
          logoBottomY = y - 2.5 + logoBoxSize;
        } catch {
          // non-fatal if logo data cannot be parsed by jsPDF
        }
      }

      // Left title block
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(13);
      pdf.setTextColor(15, 23, 42);
      pdf.text(sanitizeCell(options.organisationName).toUpperCase(), textLeftX, y);

      // Right metadata block
      const meta = options.metaLines || [];
      let metaY = y;
      pdf.setFontSize(7.8);
      for (const m of meta) {
        const line = `${sanitizeCell(m.label)}: ${sanitizeCell(m.value)}`;
        pdf.setFont("helvetica", "normal");
        pdf.setTextColor(71, 85, 105);
        pdf.text(line, pageWidth - marginX, metaY, { align: "right" });
        metaY += 3.8;
      }

      y += 5;
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(10);
      pdf.setTextColor(30, 41, 59);
      pdf.text(sanitizeCell(options.title), textLeftX, y);

      if (options.subtitle) {
        y += 4;
        pdf.setFont("helvetica", "normal");
        pdf.setFontSize(7.8);
        pdf.setTextColor(100, 116, 139);
        const subLines = pdf.splitTextToSize(sanitizeCell(options.subtitle), usableWidth * 0.66);
        pdf.text(subLines, textLeftX, y);
        y += subLines.length * 3.4;
      } else {
        y += 3.5;
      }

      y = Math.max(y, metaY, logoBottomY) + 1.5;
      pdf.setDrawColor(15, 23, 42);
      pdf.setLineWidth(0.5);
      pdf.line(marginX, y, pageWidth - marginX, y);
      y += 4;

      // Optional KPI summary strip on Page 1
      if (options.kpis && options.kpis.length > 0) {
        const gap = 3;
        const count = options.kpis.length;
        const boxW = (usableWidth - gap * (count - 1)) / count;
        const boxH = 14.5;

        options.kpis.forEach((kpi, idx) => {
          const bx = marginX + idx * (boxW + gap);
          const style = KPI_STYLE[kpi.tone || "default"];
          pdf.setFillColor(...style.fill);
          pdf.setDrawColor(...style.border);
          pdf.setLineWidth(0.25);
          pdf.roundedRect(bx, y, boxW, boxH, 1.5, 1.5, "FD");

          pdf.setFont("helvetica", "bold");
          pdf.setFontSize(6.6);
          pdf.setTextColor(100, 116, 139);
          pdf.text(sanitizeCell(kpi.label).toUpperCase(), bx + 2.5, y + 4.2, {
            maxWidth: boxW - 5,
          });

          pdf.setFont("helvetica", "bold");
          pdf.setFontSize(9.2);
          pdf.setTextColor(...style.value);
          pdf.text(sanitizeCell(kpi.value), bx + 2.5, y + 9.2, {
            maxWidth: boxW - 5,
          });

          if (kpi.sublabel) {
            pdf.setFont("helvetica", "normal");
            pdf.setFontSize(6.4);
            pdf.setTextColor(100, 116, 139);
            pdf.text(sanitizeCell(kpi.sublabel), bx + 2.5, y + 12.8, {
              maxWidth: boxW - 5,
            });
          }
        });
        y += boxH + 4;
      }
    } else {
      // Compact continuation header on pages 2+
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(8.5);
      pdf.setTextColor(15, 23, 42);
      pdf.text(
        `${sanitizeCell(options.organisationName).toUpperCase()} - ${sanitizeCell(options.title)} (Continued)`,
        marginX,
        y + 2
      );
      pdf.setDrawColor(148, 163, 184);
      pdf.setLineWidth(0.3);
      pdf.line(marginX, y + 4, pageWidth - marginX, y + 4);
      y += 6.5;
    }
  };

  const drawTableHeader = () => {
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(headerFontSize);

    const headerLinesPerCol = options.columns.map((col, idx) =>
      pdf.splitTextToSize(sanitizeCell(col.label).toUpperCase(), Math.max(6, colWidths[idx] - cellPadX * 2))
    );
    const maxLines = Math.max(1, ...headerLinesPerCol.map((l) => l.length));
    const headerH = Math.max(6.8, maxLines * (headerFontSize * 0.44 + 0.6) + cellPadY * 2);

    pdf.setFillColor(30, 41, 59);
    pdf.rect(marginX, y, usableWidth, headerH, "F");

    pdf.setTextColor(255, 255, 255);
    pdf.setDrawColor(51, 65, 85);
    pdf.setLineWidth(0.18);

    let x = marginX;
    options.columns.forEach((col, idx) => {
      const w = colWidths[idx];
      if (idx > 0) {
        pdf.line(x, y, x, y + headerH);
      }
      const lines = headerLinesPerCol[idx];
      const align = col.align || "left";
      const textX = align === "right" ? x + w - cellPadX : align === "center" ? x + w / 2 : x + cellPadX;
      lines.forEach((line: string, lineIdx: number) => {
        pdf.text(line, textX, y + cellPadY + headerFontSize * 0.36 + lineIdx * (headerFontSize * 0.44 + 0.6), {
          align,
        });
      });
      x += w;
    });

    y += headerH;
  };

  const startNextPage = () => {
    pdf.addPage();
    drawTopHeader(true);
    drawTableHeader();
  };

  const drawRow = (
    cells: Record<string, string | number | null | undefined>,
    opts: { tone?: PdfTableRow["tone"]; isZebra?: boolean; isTotals?: boolean }
  ) => {
    pdf.setFont("helvetica", opts.isTotals ? "bold" : "normal");
    pdf.setFontSize(bodyFontSize);

    const wrappedPerCol = options.columns.map((col, idx) => {
      const raw = sanitizeCell(cells[col.key]);
      const text = raw || (opts.isTotals ? "" : "-");
      const maxW = Math.max(5, colWidths[idx] - cellPadX * 2);
      const lines = pdf.splitTextToSize(text, maxW);
      return lines.length > 0 ? lines : [""];
    });

    const maxLines = Math.max(1, ...wrappedPerCol.map((l) => l.length));
    const rowH = Math.max(5.8, maxLines * lineHeight + cellPadY * 2);

    // Never split a row across page boundaries
    if (y + rowH > maxY) {
      startNextPage();
    }

    const toneFill = opts.tone ? TONE_FILL[opts.tone] : null;
    if (opts.isTotals) {
      pdf.setFillColor(226, 232, 240);
      pdf.rect(marginX, y, usableWidth, rowH, "F");
    } else if (toneFill) {
      pdf.setFillColor(...toneFill);
      pdf.rect(marginX, y, usableWidth, rowH, "F");
    } else if (opts.isZebra) {
      pdf.setFillColor(248, 250, 252);
      pdf.rect(marginX, y, usableWidth, rowH, "F");
    }

    pdf.setDrawColor(opts.isTotals ? 51 : 203, opts.isTotals ? 65 : 213, opts.isTotals ? 85 : 225);
    pdf.setLineWidth(opts.isTotals ? 0.35 : 0.16);
    pdf.rect(marginX, y, usableWidth, rowH, "S");

    let x = marginX;
    options.columns.forEach((col, idx) => {
      const w = colWidths[idx];
      if (idx > 0) {
        pdf.line(x, y, x, y + rowH);
      }

      const useBold = opts.isTotals || col.bold || opts.tone === "subtotal";
      pdf.setFont("helvetica", useBold ? "bold" : "normal");
      pdf.setFontSize(bodyFontSize);

      if (opts.tone === "rejected" && col.key.toLowerCase().includes("approval")) {
        pdf.setTextColor(159, 18, 57);
      } else if (opts.tone === "approved" && col.key.toLowerCase().includes("approval")) {
        pdf.setTextColor(6, 95, 70);
      } else {
        pdf.setTextColor(15, 23, 42);
      }

      const lines = wrappedPerCol[idx];
      const align = col.align || "left";
      const textX = align === "right" ? x + w - cellPadX : align === "center" ? x + w / 2 : x + cellPadX;
      lines.forEach((line: string, lineIdx: number) => {
        pdf.text(line, textX, y + cellPadY + bodyFontSize * 0.36 + lineIdx * lineHeight, {
          align,
        });
      });

      x += w;
    });

    y += rowH;
  };

  drawTopHeader(false);
  drawTableHeader();

  if (options.rows.length === 0) {
    pdf.setDrawColor(203, 213, 225);
    pdf.rect(marginX, y, usableWidth, 12, "S");
    pdf.setFont("helvetica", "italic");
    pdf.setFontSize(8.5);
    pdf.setTextColor(100, 116, 139);
    pdf.text(
      sanitizeCell(options.emptyMessage || "No records to display."),
      pageWidth / 2,
      y + 7.2,
      { align: "center" }
    );
    y += 12;
  } else {
    options.rows.forEach((row, idx) => {
      drawRow(row.cells, {
        tone: row.tone,
        isZebra: idx % 2 === 1,
      });
    });
  }

  if (options.totalsRow) {
    const totalsCells = { ...options.totalsRow };
    const firstKey = options.columns[0]?.key;
    if (firstKey && !totalsCells[firstKey] && options.totalsLabel) {
      totalsCells[firstKey] = options.totalsLabel;
    }
    drawRow(totalsCells, { isTotals: true });
  }

  // Approval Signature Strip (kept intact on final page without splitting)
  if (options.signatures && options.signatures.length > 0) {
    const sigBlockHeight = 22;
    if (y + sigBlockHeight > maxY) {
      pdf.addPage();
      drawTopHeader(true);
    }
    y += 10;
    const count = options.signatures.length;
    const gap = 8;
    const sigW = (usableWidth - gap * (count - 1)) / count;
    options.signatures.forEach((label, idx) => {
      const sx = marginX + idx * (sigW + gap);
      pdf.setDrawColor(100, 116, 139);
      pdf.setLineWidth(0.3);
      pdf.line(sx, y + 6, sx + sigW, y + 6);
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(7.5);
      pdf.setTextColor(30, 41, 59);
      pdf.text(sanitizeCell(label), sx + sigW / 2, y + 10.5, { align: "center" });
    });
  }

  // Stamp running footer & "Page X of Y" on EVERY page
  const totalPages = pdf.getNumberOfPages();
  const generatedLabel = new Date().toLocaleString();
  for (let p = 1; p <= totalPages; p++) {
    pdf.setPage(p);
    const fy = pageHeight - 5.5;
    pdf.setDrawColor(226, 232, 240);
    pdf.setLineWidth(0.2);
    pdf.line(marginX, fy - 3.2, pageWidth - marginX, fy - 3.2);

    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(7);
    pdf.setTextColor(100, 116, 139);
    const leftText = options.footerNote
      ? `${sanitizeCell(options.footerNote)} | Generated ${generatedLabel}`
      : `${sanitizeCell(options.organisationName)} | Generated ${generatedLabel}`;
    pdf.text(leftText, marginX, fy);

    pdf.setFont("helvetica", "bold");
    pdf.setTextColor(30, 41, 59);
    pdf.text(`Page ${p} of ${totalPages}`, pageWidth - marginX, fy, { align: "right" });
  }

  return pdf;
}

/**
 * Generates and downloads a multi-page vector PDF for any long tabular dataset.
 */
export function exportStructuredLongListPdf(options: StructuredLongListPdfOptions): {
  pageCount: number;
  fileName: string;
} {
  const pdf = buildStructuredLongListPdf(options);
  const safeName = options.fileName.toLowerCase().endsWith(".pdf")
    ? options.fileName
    : `${options.fileName}.pdf`;
  pdf.save(safeName);
  return {
    pageCount: pdf.getNumberOfPages(),
    fileName: safeName,
  };
}

/**
 * Async version of exportStructuredLongListPdf that preloads the company logo as a
 * base64 data URL before rendering the vector PDF so the company logo appears on Page 1.
 */
export async function exportStructuredLongListPdfWithLogo(
  options: StructuredLongListPdfOptions
): Promise<{ pageCount: number; fileName: string }> {
  const resolvedLogo =
    options.logoUrl ||
    resolveCompanyLogoUrl({ name: options.organisationName }, options.organisationName);
  const logoDataUrl = options.logoDataUrl || (await loadLogoAsDataUrl(resolvedLogo));
  return exportStructuredLongListPdf({
    ...options,
    logoUrl: resolvedLogo,
    logoDataUrl,
  });
}

/**
 * Prints a long structured table via an isolated hidden iframe so:
 *  - Radix Dialog transforms / overflow containers NEVER clip multi-page prints
 *  - Table headers automatically repeat on every printed page (thead { display: table-header-group })
 *  - Table rows never split across page boundaries (tr { break-inside: avoid })
 */
export function printStructuredLongListHtml(options: StructuredLongListPdfOptions): void {
  const orientation = options.orientation || "landscape";
  const colWidths = computeProportionalColumnWidths(options.columns, 100);

  const metaHtml = (options.metaLines || [])
    .map(
      (m) =>
        `<div><strong>${escapeHtml(m.label)}:</strong> ${escapeHtml(m.value)}</div>`
    )
    .join("");

  const kpiHtml =
    options.kpis && options.kpis.length > 0
      ? `<div class="kpi-grid">${options.kpis
          .map(
            (k) => `<div class="kpi-box kpi-${k.tone || "default"}">
              <div class="kpi-label">${escapeHtml(k.label)}</div>
              <div class="kpi-value">${escapeHtml(k.value)}</div>
              ${k.sublabel ? `<div class="kpi-sub">${escapeHtml(k.sublabel)}</div>` : ""}
            </div>`
          )
          .join("")}</div>`
      : "";

  const headerCells = options.columns
    .map(
      (col, idx) =>
        `<th style="width:${colWidths[idx].toFixed(2)}%;text-align:${col.align || "left"}">${escapeHtml(col.label)}</th>`
    )
    .join("");

  const bodyRows =
    options.rows.length === 0
      ? `<tr><td colspan="${options.columns.length}" style="text-align:center;padding:16px;color:#64748b;font-style:italic">${escapeHtml(
          options.emptyMessage || "No records to print."
        )}</td></tr>`
      : options.rows
          .map((row) => {
            const cls = row.tone && row.tone !== "default" ? `row-${row.tone}` : "";
            const tds = options.columns
              .map((col) => {
                const raw = row.cells[col.key];
                const text = raw === null || raw === undefined || raw === "" ? "-" : String(raw);
                const weight = col.bold ? "font-weight:700;" : "";
                return `<td style="text-align:${col.align || "left"};${weight}">${escapeHtml(text)}</td>`;
              })
              .join("");
            return `<tr class="${cls}">${tds}</tr>`;
          })
          .join("");

  const totalsHtml = options.totalsRow
    ? `<tr class="totals-row">${options.columns
        .map((col, idx) => {
          const val =
            options.totalsRow?.[col.key] ?? (idx === 0 ? options.totalsLabel || "TOTALS" : "");
          return `<td style="text-align:${col.align || "left"}">${escapeHtml(val)}</td>`;
        })
        .join("")}</tr>`
    : "";

  const sigHtml =
    options.signatures && options.signatures.length > 0
      ? `<div class="sig-grid keep-together">${options.signatures
          .map(
            (s) =>
              `<div class="sig-box"><div class="sig-line"></div><div class="sig-label">${escapeHtml(s)}</div></div>`
          )
          .join("")}</div>`
      : "";

  const effectiveLogoUrl =
    options.logoDataUrl ||
    options.logoUrl ||
    resolveCompanyLogoUrl({ name: options.organisationName }, options.organisationName);
  const logoHtml = effectiveLogoUrl
    ? `<img src="${escapeHtml(effectiveLogoUrl)}" alt="${escapeHtml(options.organisationName)}" class="org-logo" crossorigin="anonymous" />`
    : "";

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(options.title)}</title>
  <style>
    @page { size: A4 ${orientation}; margin: 10mm; }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #0f172a;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      font-size: 10px;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    .doc-header {
      border-top: 4px solid #0f172a;
      border-bottom: 2px solid #0f172a;
      padding: 8px 0 8px;
      margin-bottom: 10px;
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
    }
    .doc-brand {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .org-logo {
      height: 44px;
      width: auto;
      max-width: 110px;
      object-fit: contain;
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      padding: 2px;
      background: #ffffff;
      flex-shrink: 0;
    }
    .org-name { font-size: 15px; font-weight: 800; letter-spacing: 0.04em; text-transform: uppercase; }
    .doc-title { font-size: 11.5px; font-weight: 700; color: #334155; margin-top: 2px; }
    .doc-sub { font-size: 9.5px; color: #64748b; margin-top: 2px; }
    .doc-meta { text-align: right; font-size: 9.5px; color: #334155; line-height: 1.45; white-space: nowrap; }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
      gap: 8px;
      margin-bottom: 10px;
    }
    .kpi-box {
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      padding: 6px 8px;
      background: #f8fafc;
    }
    .kpi-blue { background: #eff6ff; border-color: #93c5fd; }
    .kpi-emerald { background: #ecfdf5; border-color: #6ee7b7; }
    .kpi-amber { background: #fffbeb; border-color: #fcd34d; }
    .kpi-rose { background: #fff1f2; border-color: #fda4af; }
    .kpi-label { font-size: 8px; font-weight: 700; text-transform: uppercase; color: #64748b; }
    .kpi-value { font-size: 12px; font-weight: 800; margin-top: 2px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
    .kpi-sub { font-size: 8.5px; color: #64748b; margin-top: 1px; }
    table { width: 100%; border-collapse: collapse; table-layout: fixed; }
    thead { display: table-header-group; }
    tfoot { display: table-footer-group; }
    tr { break-inside: avoid; page-break-inside: avoid; }
    th {
      background: #1e293b;
      color: #ffffff;
      font-size: 8.5px;
      font-weight: 700;
      text-transform: uppercase;
      padding: 5px 5px;
      border: 1px solid #334155;
      word-wrap: break-word;
    }
    td {
      padding: 4.5px 5px;
      border: 1px solid #cbd5e1;
      vertical-align: top;
      word-wrap: break-word;
      overflow-wrap: break-word;
      font-size: 9px;
    }
    tbody tr:nth-child(even) { background: #f8fafc; }
    tbody tr.row-approved { background: #ecfdf5; }
    tbody tr.row-rejected { background: #fff1f2; }
    tbody tr.row-pending { background: #fffbeb; }
    tbody tr.totals-row td {
      background: #e2e8f0 !important;
      font-weight: 800;
      border-top: 2px solid #0f172a;
      border-bottom: 2px solid #0f172a;
    }
    .keep-together { break-inside: avoid; page-break-inside: avoid; }
    .sig-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
      gap: 20px;
      margin-top: 26px;
    }
    .sig-line { border-bottom: 1px solid #475569; height: 22px; margin-bottom: 4px; }
    .sig-label { text-align: center; font-size: 9px; font-weight: 700; color: #334155; }
    .doc-footer {
      margin-top: 12px;
      padding-top: 6px;
      border-top: 1px solid #e2e8f0;
      font-size: 8.5px;
      color: #64748b;
      display: flex;
      justify-content: space-between;
    }
  </style>
</head>
<body>
  <div class="doc-header">
    <div class="doc-brand">
      ${logoHtml}
      <div>
        <div class="org-name">${escapeHtml(options.organisationName)}</div>
        <div class="doc-title">${escapeHtml(options.title)}</div>
        ${options.subtitle ? `<div class="doc-sub">${escapeHtml(options.subtitle)}</div>` : ""}
      </div>
    </div>
    <div class="doc-meta">${metaHtml}</div>
  </div>
  ${kpiHtml}
  <table>
    <thead><tr>${headerCells}</tr></thead>
    <tbody>
      ${bodyRows}
      ${totalsHtml}
    </tbody>
  </table>
  ${sigHtml}
  <div class="doc-footer">
    <span>${escapeHtml(options.footerNote || options.organisationName)}</span>
    <span>Printed ${escapeHtml(new Date().toLocaleString())} · ${options.rows.length} row(s)</span>
  </div>
</body>
</html>`;

  printHtmlInIsolatedIframe(html);
}

/**
 * Prints an arbitrary HTML document or cloned DOM element inside a hidden iframe so Radix
 * modals and scroll wrappers NEVER clip multi-page printouts.
 */
export function printHtmlInIsolatedIframe(html: string): void {
  const iframe = document.createElement("iframe");
  iframe.setAttribute("aria-hidden", "true");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  iframe.style.opacity = "0";
  iframe.style.pointerEvents = "none";
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  const win = iframe.contentWindow;
  if (!doc || !win) {
    iframe.remove();
    window.print();
    return;
  }

  doc.open();
  doc.write(html);
  doc.close();

  const cleanup = () => {
    try {
      iframe.remove();
    } catch {
      // ignore
    }
  };

  win.addEventListener("afterprint", cleanup, { once: true });

  const triggerPrint = () => {
    try {
      win.focus();
      win.print();
    } catch {
      window.print();
    }
  };

  // Wait for any embedded company logo images to finish loading before opening the print dialog
  const imgs = Array.from(doc.images || []);
  const pendingImgs = imgs.filter((img) => !img.complete);
  if (pendingImgs.length === 0) {
    setTimeout(triggerPrint, 180);
  } else {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      setTimeout(triggerPrint, 120);
    };
    let remaining = pendingImgs.length;
    const onDone = () => {
      remaining -= 1;
      if (remaining <= 0) finish();
    };
    pendingImgs.forEach((img) => {
      img.addEventListener("load", onDone, { once: true });
      img.addEventListener("error", onDone, { once: true });
    });
    setTimeout(finish, 1800);
  }
  setTimeout(cleanup, 60000);
}

/**
 * Clones a mounted DOM element (e.g. a receipt or voucher inside a Radix dialog) and prints it
 * cleanly across multiple pages with repeating table headers and zero dialog transform clipping.
 */
export function printDomElementCleanly(
  element: HTMLElement | null,
  options?: { title?: string; orientation?: "portrait" | "landscape" }
): void {
  if (!element) {
    window.print();
    return;
  }
  const orientation = options?.orientation || "portrait";
  const headStyles = Array.from(
    document.head.querySelectorAll('link[rel="stylesheet"], style')
  )
    .map((node) => node.outerHTML)
    .join("\n");

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(options?.title || document.title)}</title>
  ${headStyles}
  <style>
    @page { size: A4 ${orientation}; margin: 8mm; }
    html, body {
      margin: 0 !important;
      padding: 0 !important;
      background: #ffffff !important;
      color: #0f172a !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    thead { display: table-header-group; }
    tr { break-inside: avoid; page-break-inside: avoid; }
    .print\\:hidden { display: none !important; }
  </style>
</head>
<body>
  <div style="padding:4mm 6mm;background:#ffffff;color:#0f172a;">
    ${element.outerHTML}
  </div>
</body>
</html>`;

  printHtmlInIsolatedIframe(html);
}
