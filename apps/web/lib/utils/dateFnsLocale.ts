import type { Locale } from "date-fns";
import { de, enUS, es, fr, it, pt } from "date-fns/locale";

/**
 * date-fns locale for the app's current `next-intl` locale.
 *
 * `formatDistanceToNow` and friends default to `enUS` when given no locale, so
 * every relative time in the app ("2 hours ago", "in 3 days") rendered in
 * English regardless of who was reading it — the numbers were localised and
 * the words around them were not.
 *
 * `pt` is European Portuguese here, matching `normalizeFinancialLocale`'s
 * pt → pt-PT mapping. `ptBR` is deliberately not used.
 */
export const getDateFnsLocale = (locale?: string): Locale => {
  switch (locale) {
    case "pt":
    case "pt-PT":
      return pt;
    case "es":
    case "es-ES":
      return es;
    case "it":
    case "it-IT":
      return it;
    case "fr":
    case "fr-FR":
      return fr;
    case "de":
    case "de-DE":
      return de;
    default:
      return enUS;
  }
};
