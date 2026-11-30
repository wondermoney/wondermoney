import { PT_MONTHS } from '@app/jobs/certificado-aforro-announcement';

/**
 * Test-only reading of IGCP's Certificados de Aforro rate tables (`Taxa_Anual_<série>+PP.pdf`).
 * IGCP stopped publishing them after August 2026, so production no longer reads them; the files
 * kept as fixtures still check the seeded rate history against IGCP's own figures.
 */

/**
 * Every rate row in an IGCP table, as `desde <month> de <year>` followed by the gross rate that
 * cohort's current quarter was fixed at ("desde agosto de 2026 4,474%"). The month is the start of
 * the cohort's *quarter*: a table holds three vintages side by side, quarters that began in each of
 * the last three months, and only one month's rows reflect that month's base rate.
 */
const RATE_ROW_PATTERN = /desde\s+([a-zç]+)\s+de\s+(\d{4})\s*(\d{1,2},\d{1,4})\s*%/giu;

/** Reads a PDF's embedded text layer, pages joined by a newline; `''` for anything pdf.js cannot open. */
export async function extractPdfTextLayer(pdfContents: Uint8Array): Promise<string> {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  // `data` is transferred and neutered by pdf.js, so hand it a copy.
  const loadingTask = getDocument({ data: new Uint8Array(pdfContents), useSystemFonts: false });
  try {
    const document = await loadingTask.promise;
    const pages: string[] = [];
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const content = await (await document.getPage(pageNumber)).getTextContent();
      pages.push(content.items.map((item) => ('str' in item ? item.str : '')).join(''));
    }
    return pages.join('\n');
  } catch {
    return '';
  } finally {
    await loadingTask.destroy();
  }
}

/**
 * The gross rates, in tenths of a basis point, of a table's rows whose interest quarter began in
 * `targetMonth`, and how many rate rows the table holds in all.
 */
export function parseGrossRatesFromTableText(text: string, targetMonth: Date): { matched: number[]; totalRows: number } {
  const wantedMonth = PT_MONTHS[targetMonth.getUTCMonth()];
  const wantedYear = String(targetMonth.getUTCFullYear());

  const matched: number[] = [];
  let totalRows = 0;
  for (const [, month, year, percent] of text.normalize('NFC').matchAll(RATE_ROW_PATTERN)) {
    if (!PT_MONTHS.includes(month?.toLowerCase() as (typeof PT_MONTHS)[number])) continue;
    totalRows += 1;
    if (month?.toLowerCase() !== wantedMonth || year !== wantedYear) continue;
    matched.push(Math.round(Number.parseFloat((percent ?? '').replace(',', '.')) * 1000));
  }
  return { matched, totalRows };
}
