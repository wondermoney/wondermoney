/** A four-digit ISO calendar day, with no overflow into another day. */
export function isIsoCalendarDay(day: string): boolean {
  const date = new Date(`${day}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day;
}

/** A date from a provider's Unix seconds, within the four-digit years our DTOs carry. */
export function unixSecondsToIso(seconds: null | number | undefined): string | undefined {
  if (seconds == null || seconds === 0) return undefined;
  const date = new Date(seconds * 1000);
  const year = date.getUTCFullYear();
  if (!(year >= 0 && year <= 9999)) return undefined;
  return date.toISOString();
}
