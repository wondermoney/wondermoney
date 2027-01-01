const LISBON = new Intl.DateTimeFormat("en", { timeZone: "Europe/Lisbon", year: "numeric", month: "2-digit" });

/** The month it is in Lisbon at `now`, "YYYY-MM", whatever the time zone of the visitor or the build. */
export function lisbonMonth(now: Date): string {
  const part = (type: "year" | "month") => LISBON.formatToParts(now).find((entry) => entry.type === type)?.value;
  return `${part("year")}-${part("month")}`;
}
