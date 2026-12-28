/**
 * "Label: value" put together in code. French sets a narrow no-break space before the colon, as the
 * strings in `fr.json` do.
 */
export function labelValue(label: string, value: string, locale: string): string {
  return locale.startsWith('fr') ? `${label}\u202f: ${value}` : `${label}: ${value}`
}
