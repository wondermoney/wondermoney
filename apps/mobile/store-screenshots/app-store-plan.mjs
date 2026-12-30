/**
 * What `upload.mjs app-store` does to a version's screenshots, worked out before any write so
 * `--dry-run` can print it (issue #795). No network here: the caller reads the localizations,
 * their screenshot sets and the composed files, and runs the steps this returns.
 */

/** Composed locale folder → App Store localizations, in the order they are tried. */
export const ASC_LOCALES = {
  en: ["en-US", "en-GB"],
  "pt-PT": ["pt-PT"],
  es: ["es-ES", "es-MX"],
  it: ["it"],
  fr: ["fr-FR"],
  de: ["de-DE"],
}

/** The sets the composed images replace: the 6.9" iPhone (1320×2868) and 13" iPad (2064×2752). */
export const ASC_SETS = [
  { target: "app-store-iphone-6.9", displayType: "APP_IPHONE_67" },
  { target: "app-store-ipad-13", displayType: "APP_IPAD_PRO_3GEN_129" },
]

/**
 * Sets deleted from every localization the upload replaces. An iPhone 6.5" set overrides the
 * 6.9" one on 6.5" devices; without it the store scales the 6.9" set down.
 */
export const ASC_RETIRED_SETS = ["APP_IPHONE_65"]

export const ASC_MAX_SCREENSHOTS = 10

/**
 * @param {object} input
 * @param {string[]} input.locales  composed locale folders to upload (keys of ASC_LOCALES)
 * @param {{ id: string, locale: string, sets: { id: string, displayType: string, count: number }[] }[]} input.localizations
 *   the version's localizations with their existing screenshot sets
 * @param {(target: string, locale: string) => string[]} input.imagesOf  composed files, in upload order
 * @returns {{ steps: object[], mapped: string[] }} steps in the order to run them: per
 *   localization, a `replace` for each ASC_SETS entry, then a `delete-set` for each retired set
 *   it holds. `mapped` lists the localizations that get steps.
 */
export function planAppStoreUpload({ locales, localizations, imagesOf }) {
  const steps = []
  const mapped = []
  for (const locale of locales) {
    const ascLocales = ASC_LOCALES[locale]
    if (!ascLocales) throw new Error(`Unknown locale ${locale}: one of ${Object.keys(ASC_LOCALES).join(", ")}.`)
    for (const ascLocale of ascLocales) {
      const localization = localizations.find((candidate) => candidate.locale === ascLocale)
      if (!localization) continue
      mapped.push(ascLocale)
      for (const { target, displayType } of ASC_SETS) {
        const files = imagesOf(target, locale)
        if (files.length === 0 || files.length > ASC_MAX_SCREENSHOTS) {
          throw new Error(
            `${target}/${locale} has ${files.length} images; the App Store takes 1 to ${ASC_MAX_SCREENSHOTS}.`,
          )
        }
        const existing = localization.sets.find((set) => set.displayType === displayType)
        steps.push({
          kind: "replace",
          ascLocale,
          localizationId: localization.id,
          displayType,
          target,
          locale,
          files,
          setId: existing?.id ?? null,
          replacing: existing?.count ?? 0,
        })
      }
      for (const set of localization.sets) {
        if (!ASC_RETIRED_SETS.includes(set.displayType)) continue
        steps.push({
          kind: "delete-set",
          ascLocale,
          localizationId: localization.id,
          displayType: set.displayType,
          setId: set.id,
          count: set.count,
        })
      }
    }
  }
  return { steps, mapped }
}

/** One line per step, as `--dry-run` prints them. */
export function describeStep(step) {
  if (step.kind === "replace") {
    return `  ${step.ascLocale} ${step.displayType} ← ${step.target}/${step.locale}: ${step.files.length} screenshots (replacing ${step.replacing})`
  }
  return `  ${step.ascLocale} ${step.displayType}: delete the set and its ${step.count} screenshots`
}
