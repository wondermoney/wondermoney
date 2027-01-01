import { useEffect, useState } from "react";
import { toCanonicalUrl } from "@/lib/decisionPaths";
import type { Lang } from "@/lib/i18nLocale";
import { toIntlLocale } from "@/lib/numberFormat";
import { useTranslations } from "@/lib/reactTranslations";
import { toLocalizedPath, type ToolRouteId } from "@/lib/routes";

/** One line of a summary table: a label and its value, already formatted in the page's locale. */
export interface PrintSummaryRow {
  readonly label: string;
  /** One value, or one per column when the section names `columns`. */
  readonly value: string | readonly string[];
  /** The line the section adds up to: printed bold under a firmer rule. */
  readonly total?: boolean;
}

/** A titled table of rows, with optional value columns (Holder A and Holder B, separate and joint). */
export interface PrintSummarySection {
  readonly title?: string;
  readonly columns?: readonly string[];
  readonly rows: readonly PrintSummaryRow[];
  /** Sentences printed under the table, such as which regime pays off. */
  readonly notes?: readonly string[];
}

export interface PrintSummarySource {
  readonly label: string;
  readonly url: string;
}

/** A date the tool's data was reviewed on, as an ISO day (`2026-12-01`), with what it covers. */
export interface PrintSummaryReviewed {
  readonly date: string;
  readonly label?: string;
}

/** What a tool hands the summary: everything is already formatted for the page's locale. */
export interface PrintSummaryContent {
  readonly title: string;
  /** Empty for a tool that reads no dated data (the mortgage's arithmetic): the line is left out. */
  readonly reviewed: readonly PrintSummaryReviewed[];
  /** The visitor's inputs, printed as the assumptions the result rests on. */
  readonly inputs: readonly PrintSummarySection[];
  readonly results: readonly PrintSummarySection[];
  /** The tool's own source constants: each printed with its URL. Empty leaves the list out. */
  readonly sources: readonly PrintSummarySource[];
}

interface Props extends PrintSummaryContent {
  routeId: ToolRouteId;
}

const k = (key: string) => `tools.printSummary.${key}`;

/** An ISO day in the page's language, read as UTC so no time zone moves it a day. */
export function formatSummaryDate(lang: Lang, date: string | Date): string {
  const value = typeof date === "string" ? new Date(`${date}T00:00:00Z`) : date;
  return new Intl.DateTimeFormat(toIntlLocale(lang), {
    dateStyle: "long",
    timeZone: typeof date === "string" ? "UTC" : undefined,
  }).format(value);
}

/** A rate as the visitor typed it, in percent (3.125 → "3.125%"): two decimals at least, three at most. */
export function formatSummaryRate(lang: Lang, percent: number): string {
  return new Intl.NumberFormat(toIntlLocale(lang), {
    style: "percent",
    minimumFractionDigits: 2,
    maximumFractionDigits: 3,
  }).format(percent / 100);
}

/**
 * A calculator's printable summary: hidden on screen and the only part of the page that prints
 * (`.print-summary` in the `@media print` block of `globals.css`). It is built in the browser from
 * the calculator's own state, so the inputs never travel in a URL; the date it was generated is
 * read when the page mounts and again right before printing.
 */
export default function CalculatorPrintSummary({ routeId, title, reviewed, inputs, results, sources }: Props) {
  const { t, locale } = useTranslations();
  // Left empty in the prerendered markup: the date is the visitor's, not the build's.
  const [generated, setGenerated] = useState<Date | null>(null);

  useEffect(() => {
    const stamp = () => setGenerated(new Date());
    stamp();
    window.addEventListener("beforeprint", stamp);
    return () => window.removeEventListener("beforeprint", stamp);
  }, []);

  const pageUrl = toCanonicalUrl(toLocalizedPath(routeId, locale));
  const reviewedDates = reviewed
    .map(({ date, label }) =>
      label ? t(k("reviewedItem"), { date: formatSummaryDate(locale, date), label }) : formatSummaryDate(locale, date),
    )
    .join("; ");
  // Two lists can cite one text (the IAS order): it prints once.
  const uniqueSources = sources.filter((source, index) => sources.findIndex((other) => other.url === source.url) === index);

  return (
    <section
      data-print-summary={routeId}
      className="print-summary hidden text-[10pt] leading-snug text-foreground print:block"
    >
      <header className="border-b border-foreground pb-2">
        <p className="text-[9pt]">WonderMoney · wonder.money</p>
        <h2 className="mt-1 text-[16pt] font-semibold leading-tight">{title}</h2>
        <p className="mt-1 text-[9pt]">
          {generated && (
            <span data-print-summary-generated>
              {t(k("generatedOn"), { date: formatSummaryDate(locale, generated) })}
              {reviewed.length > 0 && " · "}
            </span>
          )}
          {reviewed.length > 0 && <span data-print-summary-reviewed>{t(k("reviewedOn"), { dates: reviewedDates })}</span>}
        </p>
        <p data-print-summary-url className="mt-0.5 break-all text-[9pt]">
          {t(k("pageUrl"), { url: pageUrl })}
        </p>
      </header>

      <SummaryBlock heading={t(k("assumptionsTitle"))} sections={inputs} />
      <SummaryBlock heading={t(k("resultTitle"))} sections={results} />

      {uniqueSources.length > 0 && (
        <div className="mt-4">
          <h3 className="print-summary-heading text-[11pt] font-semibold">{t(k("sourcesTitle"))}</h3>
          <table data-print-summary-sources className="mt-1 w-full table-fixed border-collapse text-[8pt]">
            <colgroup>
              <col style={{ width: "34%" }} />
              <col />
            </colgroup>
            <tbody>
              {uniqueSources.map((source) => (
                <tr key={source.url} className="print-summary-row border-t border-foreground/30">
                  <th scope="row" className="py-0.5 pr-2 text-left align-top font-normal">
                    {source.label}
                  </th>
                  <td className="break-all py-0.5 align-top">{source.url}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="print-summary-block mt-4 border-t border-foreground pt-2 text-[8pt]">{t(k("disclaimer"))}</p>
    </section>
  );
}

function SummaryBlock({ heading, sections }: { heading: string; sections: readonly PrintSummarySection[] }) {
  if (sections.length === 0) return null;
  return (
    <div className="mt-4">
      <h3 className="print-summary-heading text-[11pt] font-semibold">{heading}</h3>
      {sections.map((section, index) => (
        <SummaryTable key={section.title ?? index} section={section} />
      ))}
    </div>
  );
}

function SummaryTable({ section }: { section: PrintSummarySection }) {
  const columns = section.columns ?? [];
  const valueCount = Math.max(1, columns.length);
  const values = (row: PrintSummaryRow) =>
    typeof row.value === "string" ? [row.value] : row.value;
  if (section.rows.length === 0) {
    return (
      <div className="mt-2">
        {section.title && <p className="text-[10pt] font-semibold">{section.title}</p>}
        <SummaryNotes notes={section.notes} />
      </div>
    );
  }
  return (
    <div className="mt-2">
      {/* A table of four or more value columns (a yearly schedule) is set a point smaller. */}
      <table className={`w-full table-fixed border-collapse ${valueCount >= 4 ? "text-[8pt]" : "text-[9pt]"}`}>
        {section.title && <caption className="pb-1 text-left text-[10pt] font-semibold">{section.title}</caption>}
        <colgroup>
          <col />
          {Array.from({ length: valueCount }, (_, column) => (
            // The labels take what the values leave: a quarter of the width per value column, and
            // a fifth of the width at least once four or more columns share four fifths of it.
            <col key={column} style={{ width: valueColumnWidth(valueCount) }} />
          ))}
        </colgroup>
        {columns.length > 0 && (
          <thead>
            <tr className="border-b border-foreground">
              <th scope="col" className="py-1 pr-2 text-left font-normal">
                <span className="sr-only">{section.title}</span>
              </th>
              {columns.map((column) => (
                <th key={column} scope="col" className="py-1 pl-2 text-right font-semibold">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {section.rows.map((row, index) => (
            <tr
              key={`${row.label}-${index}`}
              className={`print-summary-row ${row.total ? "border-t-2 border-foreground" : "border-t border-foreground/30"}`}
            >
              <th scope="row" className={`py-0.5 pr-2 text-left align-top ${row.total ? "font-semibold" : "font-normal"}`}>
                {row.label}
              </th>
              {Array.from({ length: valueCount }, (_, column) => {
                const value = values(row)[column] ?? "";
                return (
                  <td
                    key={column}
                    className={`py-0.5 pl-2 text-right align-top break-words ${
                      // A figure is set in the financial face; words ("Yes", a region) in the body face.
                      /\d/.test(value) ? "font-mono" : "font-sans"
                    } ${row.total ? "font-semibold" : ""}`}
                  >
                    {value}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <SummaryNotes notes={section.notes} />
    </div>
  );
}

function valueColumnWidth(count: number): string {
  if (count === 1) return "38%";
  if (count <= 3) return "25%";
  return `${Math.floor(80 / count)}%`;
}

function SummaryNotes({ notes }: { notes?: readonly string[] }) {
  return notes?.map((note) => (
    <p key={note} className="mt-1 text-[9pt]">
      {note}
    </p>
  ));
}
