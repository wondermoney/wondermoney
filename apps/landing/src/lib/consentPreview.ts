/**
 * Dev-only states of the analytics settings panel (`AnalyticsSettings.tsx`), forced with
 * `?consentPreview=<state>`, so each can be looked at without clicking through.
 */
export const CONSENT_PREVIEW_STATES = [
  "open",
  "saved",
  "failure",
] as const;

export type ConsentPreviewState = (typeof CONSENT_PREVIEW_STATES)[number];

export function readConsentPreviewState(
  search: string,
  isDevelopment: boolean,
): ConsentPreviewState | null {
  if (!isDevelopment) return null;
  const candidate = new URLSearchParams(search).get("consentPreview");
  return CONSENT_PREVIEW_STATES.find((state) => state === candidate) ?? null;
}
