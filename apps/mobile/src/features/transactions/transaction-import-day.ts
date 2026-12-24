/** A row date (an ISO day or timestamp) as its calendar day, wherever the reader is, with the year (web's review). */
export function formatImportDay(iso: string, locale: string): string {
  const [year, month, day] = iso.slice(0, 10).split('-').map(Number)
  const date = new Date(year ?? Number.NaN, (month ?? 1) - 1, day ?? 1)
  return Number.isNaN(date.getTime()) ? iso : new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(date)
}
