import { foundationResources, initMobileI18n, validateFoundationResources } from './index'
import de from './resources/de.json'
import en from './resources/en.json'
import es from './resources/es.json'
import fr from './resources/fr.json'
import italian from './resources/it.json'
import ptPT from './resources/pt-PT.json'

const resources = { en, 'pt-PT': ptPT, es, it: italian, fr, de } as const

type LocaleResource = Record<string, unknown>

const leafValues = (value: unknown, prefix = ''): [string, string][] => {
  if (typeof value === 'string') return [[prefix, value]]
  if (!value || typeof value !== 'object' || Array.isArray(value)) return []
  return Object.entries(value as LocaleResource).flatMap(([key, child]) =>
    leafValues(child, prefix ? `${prefix}.${key}` : key),
  )
}

/*
 * i18next interpolates `{{name}}` (and `{{count, number}}`). A translation that
 * drops or renames one renders a literal `{{name}}` to that locale's reader, so
 * every locale must keep the English message's placeholders.
 */
const placeholders = (message: string): string[] => [
  ...new Set(
    [...message.matchAll(/\{\{\s*([\w.-]+)(?:\s*,\s*[\w]+)?\s*\}\}/g)].map((match) => match[1]),
  ),
].sort()

describe('mobile product i18n', () => {
  it('keeps exact locale and key parity', () => {
    expect(Object.keys(foundationResources).sort()).toEqual(['de', 'en', 'es', 'fr', 'it', 'pt-PT'])
    expect(validateFoundationResources(resources)).toBe(true)
  })

  // "Bilan mensuel" and "bilan du mois" are one name to a reader, so the words for the month
  // don't count as a difference: the email needs a noun of its own.
  it('gives the monthly review in Reports and the monthly email different names', () => {
    const monthly = /\b(?:monthly|mensal|do mês|mensual|del mes|mensile|del mese|mensuel|du mois)(?![\p{L}])|\bmonats/u
    for (const [locale, { reports, notifications, settings }] of Object.entries(resources)) {
      const title = reports.monthReview.title.split(' · ')[0].toLowerCase()
      const review = title.replace(monthly, '').trim()
      expect(review).not.toBe('')
      expect(review).not.toBe(title)
      const email = [notifications.monthlyStory.title, settings.ai.hint].filter((text) => text.toLowerCase().includes(review))

      expect({ locale, email }).toEqual({ locale, email: [] })
    }
  })

  it('sends people to Settings under the name the menu has', () => {
    const directions = leafValues(en).filter(([, text]) => /Settings [→›>] /.test(text)).map(([key]) => key)
    expect(directions).not.toEqual([])

    for (const [locale, resource] of Object.entries(resources)) {
      const texts = new Map(leafValues(resource))
      const menu = resource.navigation.settings
      const wrong = directions.filter((key) => !['→', '›', '>'].some((arrow) => texts.get(key)?.includes(`${menu} ${arrow} `)))

      expect({ locale, wrong }).toEqual({ locale, wrong: [] })
    }
  })

  it('keeps every locale’s interpolation placeholders in step with English', () => {
    const reference = new Map(leafValues(en))

    for (const [locale, resource] of [
      ['pt-PT', ptPT],
      ['es', es],
      ['it', italian],
      ['fr', fr],
      ['de', de],
    ] as const) {
      const translated = new Map(leafValues(resource))

      for (const [key, source] of reference) {
        const target = translated.get(key)
        // Key parity above reports a missing key; there is nothing to compare.
        if (target === undefined) continue

        const expected = placeholders(source)
        const actual = placeholders(target)
        const missing = expected.filter((name) => !actual.includes(name))
        const extra = actual.filter((name) => !expected.includes(name))
        const file = `resources/${locale}.json`

        expect({ file, locale, key, missing, extra }).toEqual({
          file,
          locale,
          key,
          missing: [],
          extra: [],
        })
      }
    }
  })

  it('names the weekly review and the prompt to check one transaction differently', () => {
    for (const { home, weeklySummary } of Object.values(resources)) {
      expect(home.latest.weekly.startsWith(weeklySummary.title)).toBe(false)
    }
  })

  it('provides exact estimated net worth semantics in every locale', async () => {
    await expect(initMobileI18n('en')).resolves.toMatchObject({ language: 'en' })
    const enI18n = await initMobileI18n('en')
    const pt = await initMobileI18n('pt-PT')
    const esI18n = await initMobileI18n('es')
    expect(enI18n.t('netWorth.title')).toBe('At a glance')
    expect(pt.t('netWorth.title')).toBe('À primeira vista')
    expect(esI18n.t('netWorth.title')).toBe('De un vistazo')
  })

  it('provides the primary navigation destinations and account semantics', async () => {
    const enI18n = await initMobileI18n('en')
    const pt = await initMobileI18n('pt-PT')
    const esI18n = await initMobileI18n('es')
    expect([enI18n.t('navigation.home'), enI18n.t('navigation.accounts'), enI18n.t('navigation.budgets'), enI18n.t('navigation.more')]).toEqual(['Home', 'Accounts', 'Budgets', 'More'])
    expect([pt.t('navigation.home'), pt.t('navigation.accounts'), pt.t('navigation.budgets'), pt.t('navigation.more')]).toEqual(['Início', 'Contas', 'Orçamentos', 'Mais'])
    expect([esI18n.t('navigation.home'), esI18n.t('navigation.accounts'), esI18n.t('navigation.budgets'), esI18n.t('navigation.more')]).toEqual(['Inicio', 'Cuentas', 'Presupuestos', 'Más'])
    expect(pt.t('accounts.unnamed')).toBe('Conta sem nome')
    expect(pt.t('accounts.balanceUnavailable')).toBe('Saldo indisponível')
    expect(esI18n.t('accounts.source.openBanking')).toBe('Open Banking')
    expect(esI18n.t('accounts.empty')).toBe('Aún sin cuentas')
    expect(enI18n.t('accountDetail.back')).toBe('Back')
    expect(pt.t('accountDetail.updateUnavailable')).toBe('Data e hora da atualização indisponíveis')
    expect(esI18n.t('accountDetail.convertedUnavailable')).toBe('Saldo convertido no disponible')
  })

  it('keeps manual-account review and unknown-outcome safety localized', async () => {
    const enI18n = await initMobileI18n('en')
    const pt = await initMobileI18n('pt-PT')
    const esI18n = await initMobileI18n('es')
    expect(enI18n.t('offlineAccount.manualContext')).toContain('not a real transaction')
    expect(enI18n.t('offlineAccount.unknownMessage')).toContain('matching fields do not prove')
    expect(enI18n.t('offlineAccount.errors.cancelled')).toContain('before it was sent')
    expect(pt.t('offlineAccount.checkAccounts')).toBe('Consultar contas')
    expect(pt.t('offlineAccount.errors.cancelled')).toContain('antes do envio')
    expect(esI18n.t('offlineAccount.errors.demo')).toContain('solo lectura')
    expect(esI18n.t('offlineAccount.errors.cancelled')).toContain('antes del envío')
  })

  it('provides localized access, goal disclosure, stale recovery, and not-found copy', async () => {
    const enI18n = await initMobileI18n('en')
    const pt = await initMobileI18n('pt-PT')
    const esI18n = await initMobileI18n('es')
    expect(enI18n.t('access.availableActions')).toBe('Available actions')
    expect(pt.t('access.opensHere')).toBe('mostra neste ecrã')
    expect(esI18n.t('access.actionFailed')).toBe('No se pudo completar esa acción. Inténtalo de nuevo')
    expect(enI18n.t('goals.assignedThisMonth')).toBe('Assigned this month')
    expect(pt.t('goals.linkedAccounts')).toBe('Contexto das contas associadas')
    expect(esI18n.t('goals.hideDetails', { name: 'Viaje' })).toBe('Ocultar detalles de Viaje')
    expect(pt.t('goals.empty')).toBe('Cria um objetivo para reservar dinheiro orçamentado para algo específico, como um fundo de emergência, férias, impostos ou a entrada de uma casa.')
    expect(esI18n.t('goals.empty')).toBe('Crea un objetivo para reservar dinero presupuestado para algo específico, como un fondo de emergencia, vacaciones, impuestos o la entrada de una vivienda.')
    expect(enI18n.t('profile.notFoundTitle')).toBe('Profile not available')
  })

  it('keeps grounded transaction retrieval and review copy in every locale', async () => {
    const enI18n = await initMobileI18n('en')
    const pt = await initMobileI18n('pt-PT')
    const esI18n = await initMobileI18n('es')
    expect(pt.t('transactions.markReviewed')).toBe('Marcar como revista')
    expect(esI18n.t('transactions.reviewResult.demo')).toContain('solo lectura')
    expect(enI18n.t('transactions.confirmCategoryMessage', { count: 12, category: 'Food' })).toContain('12 selected transactions')
    expect(enI18n.t('transactions.confirmReviewMessage', { count: 12 })).toBe('Mark 12 selected transactions as reviewed?')
    expect(pt.t('transactions.selectionScope')).toContain('saldos iniciais')
    expect(pt.t('transactions.confirmReviewTitle')).toBe('Confirmar revisão em lote')
    expect(esI18n.t('transactions.reviewResult.network')).toContain('resultado de la solicitud de red es incierto')
    expect(esI18n.t('transactions.confirmReview')).toBe('Marcar como revisadas')
    expect(enI18n.t('transactions.reviewResult.mfa')).toContain('Multi-factor authentication')
  })

  it('keeps recurring summary and mutation copy in every locale', async () => {
    const enI18n = await initMobileI18n('en')
    const pt = await initMobileI18n('pt-PT')
    const esI18n = await initMobileI18n('es')
    expect(enI18n.t('recurring.monthlyTotal')).toBe('Monthly total')
    expect(pt.t('recurring.needsReview')).toContain('inferior a 90%')
    expect(esI18n.t('recurring.noItems.message')).toContain('no ha identificado')
    expect(enI18n.t('recurring.dismissConfirm.message', { name: 'Rent' })).toContain('review and detection')
    expect(pt.t('recurring.editor.save')).toBe('Guardar alterações')
    expect(esI18n.t('recurring.actionResult.network')).toContain('resultado es incierto')
    expect(enI18n.t('recurring.scan.confirmMessage')).toContain('create new recurring candidates or update existing candidates')
    expect(pt.t('recurring.scan.action')).toBe('Procurar novamente')
    expect(esI18n.t('recurring.scan.unknown')).toContain('antes de hacer cambios o volver a escanear')
  })

  it('keeps insight periods and loaded-window boundaries in every locale', async () => {
    const enI18n = await initMobileI18n('en')
    const esI18n = await initMobileI18n('es')
    expect(enI18n.t('insights.periods.90-days')).toBe('Last 90 days')
    expect(esI18n.t('insights.accountMetricsRange', { date: '1 jul' })).toContain('servidor')
  })

  it('keeps portfolio activity, paging, 429, and analytics caveats translated', async () => {
    const enI18n = await initMobileI18n('en')
    const pt = await initMobileI18n('pt-PT')
    const esI18n = await initMobileI18n('es')
    expect(enI18n.t('portfolioActivity.shownOfTotal', { loaded: 50, total: 120 })).toContain('120')
    expect(enI18n.t('portfolioActivity.splitRatioUnavailable')).toBe('Ratio details unavailable')
    expect(pt.t('portfolioActivity.splitReadOnly')).toContain('leitura apenas')
    expect(pt.t('portfolioActivity.splitRatioUnavailable')).toContain('indisponíveis')
    expect(esI18n.t('portfolioActivity.rateLimitMessage')).toContain('demasiadas solicitudes')
    expect(esI18n.t('portfolioActivity.splitRatioUnavailable')).toContain('no disponibles')
    expect(enI18n.t('portfolioAnalytics.dividendCurrencyUnavailable')).toContain('does not supply a currency')
    expect(pt.t('portfolioAnalytics.riskNotReady')).toContain('histórico insuficiente')
    expect(esI18n.t('portfolioAnalytics.load')).toBe('Cargar análisis')
  })

  it('keeps portfolio create review and settings reconciliation safety translated', async () => {
    const enI18n = await initMobileI18n('en')
    const pt = await initMobileI18n('pt-PT')
    const esI18n = await initMobileI18n('es')
    expect(enI18n.t('portfolioCreate.noInference')).toContain('will not infer success')
    expect(enI18n.t('portfolioSettings.descriptionCleared')).toBe('Remove the current description')
    expect(enI18n.t('portfolioSettings.notAppliedMessage')).toContain('Acknowledge')
    expect(pt.t('portfolioSettings.confirm')).toBe('Confirmar alterações')
    expect(pt.t('portfolioSettings.reconciliationFailed')).toContain('resultado seguro')
    expect(esI18n.t('portfolioSettings.review')).toBe('Revisar cambios')
    expect(esI18n.t('portfolioSettings.acknowledge')).toContain('no se aplicaron')
  })

  it('keeps external-link and long More labels translated in every locale', async () => {
    const enI18n = await initMobileI18n('en')
    const pt = await initMobileI18n('pt-PT')
    const esI18n = await initMobileI18n('es')
    expect(enI18n.t('more.opensOutside')).toBe('opens outside the app')
    expect(pt.t('more.helper')).toBe('Documentos legais, apoio e informação da aplicação')
    expect(esI18n.t('more.opensMail')).toBe('abre tu aplicación de correo')
    expect(enI18n.t('more.profile')).toBe('Profile')
    expect(esI18n.t('more.opensInside')).toBe('se abre en la aplicación')
    expect(enI18n.t('more.loans')).toBe('Loans')
    expect(pt.t('loans.outstanding')).toBe('Capital em dívida')
    expect(esI18n.t('loanDetail.totalNote')).toContain('Solo el principal reduce')
    expect(enI18n.t('loanEdit.netWorthHelper')).toContain('does not change the debt itself')
    expect(pt.t('loanEdit.netWorthSwitch')).toContain('património líquido estimado')
    expect(esI18n.t('loanEdit.netWorthConfirmExclude')).toContain('no la deuda en sí')
    expect(enI18n.t('more.budgets')).toBe('Budgets')
    expect(pt.t('budgets.remaining')).toBe('Restante')
  })

  it('keeps duplicate category reconciliation neutral and requires another refresh in every locale', async () => {
    const enI18n = await initMobileI18n('en')
    const pt = await initMobileI18n('pt-PT')
    const esI18n = await initMobileI18n('es')
    expect(enI18n.t('budgetAddCategory.reconciliation.duplicate-unknown')).toBe('The category state could not be confirmed. Refresh the current month again before starting any new attempt')
    expect(pt.t('budgetAddCategory.reconciliation.duplicate-unknown')).toContain('Atualiza novamente o mês atual')
    expect(esI18n.t('budgetAddCategory.reconciliation.duplicate-unknown')).toContain('Actualiza de nuevo el mes actual')
  })

  it.each([
    ['en', '1 loan balance is not included', '2 loan balances are not included'],
    ['pt-PT', '1 saldo de empréstimo não está incluído', '2 saldos de empréstimos não estão incluídos'],
    ['es', 'No se incluye 1 saldo de préstamo', 'No se incluyen 2 saldos de préstamos'],
    ['it', '1 saldo di prestito non è incluso', '2 saldi di prestiti non sono inclusi'],
    ['fr', '1 prêt n’est pas inclus', '2 prêts ne sont pas inclus'],
    ['de', '1 Kredit ist nicht enthalten', '2 Kredite sind nicht enthalten'],
  ])('resolves singular and plural warnings for %s', async (locale, singular, plural) => {
    const i18n = await initMobileI18n(locale)
    expect(i18n.t('netWorth.unsupportedLoan', { count: 1 })).toBe(singular)
    expect(i18n.t('netWorth.unsupportedLoan', { count: 2 })).toBe(plural)
  })

  it('keeps split copy in every locale', async () => {
    const enI18n = await initMobileI18n('en')
    const pt = await initMobileI18n('pt-PT')
    const esI18n = await initMobileI18n('es')
    expect(enI18n.t('transactions.split.summary', { count: 1 })).toBe('Split · 1 category')
    expect(enI18n.t('transactions.split.summary', { count: 2 })).toBe('Split · 2 categories')
    expect(pt.t('transactions.split.remaining')).toBe('Falta atribuir')
    expect(pt.t('transactions.split.summary', { count: 3 })).toBe('Dividida · 3 categorias')
    expect(esI18n.t('transactions.split.saveBlocked')).toContain('antes de guardar')
    expect(esI18n.t('transactions.split.remaining')).toBe('Falta asignar')
  })

  it('provides the Italian destinations, terms and plurals', async () => {
    const itI18n = await initMobileI18n('it')
    expect(itI18n.t('netWorth.title')).toBe("A colpo d'occhio")
    expect([itI18n.t('navigation.home'), itI18n.t('navigation.accounts'), itI18n.t('navigation.budgets'), itI18n.t('navigation.more')]).toEqual(['Home', 'Conti', 'Budget', 'Altro'])
    expect(itI18n.t('accounts.unnamed')).toBe('Conto senza nome')
    expect(itI18n.t('transactions.markReviewed')).toBe('Segna come controllata')
    expect(itI18n.t('transactions.split.summary', { count: 1 })).toBe('Divisa · 1 categoria')
    expect(itI18n.t('transactions.split.summary', { count: 3 })).toBe('Divisa · 3 categorie')
    // Italian has a CLDR "many" form; without a `_many` key i18next falls back to `_other`.
    expect(itI18n.t('common.relativeTime.minutes', { count: 1_000_000 })).toBe('1000000 minuti fa')
    expect(itI18n.t('auth.submit')).toBe('Accedi')
    expect(itI18n.t('preferences.locale.it')).toBe('Italiano')
  })

  it('provides the French destinations, terms and plurals', async () => {
    const frI18n = await initMobileI18n('fr')
    expect(frI18n.t('netWorth.title')).toBe('En bref')
    expect([frI18n.t('navigation.home'), frI18n.t('navigation.accounts'), frI18n.t('navigation.budgets'), frI18n.t('navigation.more')]).toEqual(['Accueil', 'Comptes', 'Budgets', 'Plus'])
    expect(frI18n.t('navigation.settings')).toBe('Réglages')
    expect(frI18n.t('accounts.unnamed')).toBe('Compte sans nom')
    expect(frI18n.t('transactions.markReviewed')).toBe('Marquer comme vérifiée')
    // French counts zero as singular, so its `_one` strings cannot write the number out.
    expect(frI18n.t('transactions.split.summary', { count: 0 })).toBe('Divisée · 0 catégorie')
    expect(frI18n.t('categories.subcategories', { count: 0 })).toBe('0 sous-catégorie')
    expect(frI18n.t('transactions.split.summary', { count: 3 })).toBe('Divisée · 3 catégories')
    // French has a CLDR "many" form; without a `_many` key i18next falls back to `_other`.
    expect(frI18n.t('common.relativeTime.minutes', { count: 1_000_000 })).toBe('il y a 1000000 minutes')
    expect(frI18n.t('auth.submit')).toBe('Se connecter')
    expect(frI18n.t('preferences.locale.fr')).toBe('Français')
  })

  it('provides the German destinations, terms and plurals', async () => {
    const deI18n = await initMobileI18n('de')
    expect(deI18n.t('netWorth.title')).toBe('Auf einen Blick')
    expect([deI18n.t('navigation.home'), deI18n.t('navigation.accounts'), deI18n.t('navigation.budgets'), deI18n.t('navigation.more')]).toEqual(['Startseite', 'Konten', 'Budgets', 'Mehr'])
    expect(deI18n.t('navigation.settings')).toBe('Einstellungen')
    expect(deI18n.t('accounts.unnamed')).toBe('Konto ohne Namen')
    expect(deI18n.t('transactions.markReviewed')).toBe('Als geprüft markieren')
    expect(deI18n.t('transactions.split.summary', { count: 1 })).toBe('Aufgeteilt · 1 Kategorie')
    expect(deI18n.t('transactions.split.summary', { count: 3 })).toBe('Aufgeteilt · 3 Kategorien')
    // Unlike French, German counts zero as plural.
    expect(deI18n.t('categories.subcategories', { count: 0 })).toBe('0 Unterkategorien')
    expect(deI18n.t('common.relativeTime.minutes', { count: 5 })).toBe('vor 5 Minuten')
    expect(deI18n.t('auth.submit')).toBe('Anmelden')
    expect(deI18n.t('preferences.locale.de')).toBe('Deutsch')
  })

  it('normalizes supported variants and falls back safely', async () => {
    await expect(initMobileI18n('pt-BR')).resolves.toMatchObject({ language: 'pt-PT' })
    await expect(initMobileI18n('es-MX')).resolves.toMatchObject({ language: 'es' })
    await expect(initMobileI18n('it')).resolves.toMatchObject({ language: 'it' })
    await expect(initMobileI18n('it-IT')).resolves.toMatchObject({ language: 'it' })
    await expect(initMobileI18n('it_CH')).resolves.toMatchObject({ language: 'it' })
    await expect(initMobileI18n('fr')).resolves.toMatchObject({ language: 'fr' })
    await expect(initMobileI18n('fr-FR')).resolves.toMatchObject({ language: 'fr' })
    await expect(initMobileI18n('fr_CA')).resolves.toMatchObject({ language: 'fr' })
    await expect(initMobileI18n('de')).resolves.toMatchObject({ language: 'de' })
    await expect(initMobileI18n('de-DE')).resolves.toMatchObject({ language: 'de' })
    await expect(initMobileI18n('de_AT')).resolves.toMatchObject({ language: 'de' })
    const fallback = await initMobileI18n('xx')
    expect(fallback.language).toBe('en')
    expect(fallback.t('auth.submit')).toBe('Sign in')
  })

  it('has screener filter and entry-point keys in every locale', async () => {
    const enI18n = await initMobileI18n('en')
    const pt = await initMobileI18n('pt-PT')
    const esI18n = await initMobileI18n('es')
    expect(enI18n.t('marketsSearch.screenerLink')).toBe('Screener')
    expect(enI18n.t('screener.apply')).toBe('Apply filters')
    expect(pt.t('screener.title')).not.toBe('screener.title')
    expect(esI18n.t('screener.empty')).not.toBe('screener.empty')
  })

  it('has signup keys in every locale', async () => {
    for (const locale of ['en', 'pt-PT', 'es', 'it', 'fr', 'de'] as const) {
      const i18n = await initMobileI18n(locale)
      expect(i18n.t('auth.signup.title')).not.toBe('auth.signup.title')
      expect(i18n.t('auth.errors.emailTaken')).not.toBe('auth.errors.emailTaken')
      expect(i18n.t('auth.validation.confirmMismatch')).not.toBe('auth.validation.confirmMismatch')
    }
  })

  it('has no placeholder i18next would print as code', () => {
    for (const resources of [en, ptPT, es, italian, fr, de]) expect(JSON.stringify(resources)).not.toMatch(/\{{3}|\}{3}(?=[^,}\]])/)
  })

  // Hermes has no `Intl.PluralRules`; Node, where the tests run, has it and its `many` for a million.
  it.each(['without', 'with'])('chooses the plural of each language, %s the platform\'s plural rules', async (rules) => {
    const own = Intl.PluralRules
    if (rules === 'without') Reflect.deleteProperty(Intl, 'PluralRules')
    const one = { en: 'transaction', 'pt-PT': 'transação', es: 'transacción', it: 'transazione', fr: 'transaction', de: 'Transaktion' }
    const other = { en: 'transactions', 'pt-PT': 'transações', es: 'transacciones', it: 'transazioni', fr: 'transactions', de: 'Transaktionen' }
    try {
      for (const locale of ['en', 'pt-PT', 'es', 'it', 'fr', 'de'] as const) {
        const i18n = await initMobileI18n(locale)
        const isOne = (count: number) => {
          const said = i18n.t('transactions.resultCount', { count }).replace(/^[\d.,]+ /, '')
          expect([one[locale], other[locale]]).toContain(said)
          return said === one[locale]
        }
        expect([locale, ...[0, 1, 1.5, 2, 1_000_000].map(isOne)])
          .toEqual([locale, ...(locale === 'fr' ? [true, true, true, false, false] : [false, true, false, false, false])])
      }
    } finally {
      Object.assign(Intl, { PluralRules: own })
    }
  })

  it('counts recurring payments in every locale', async () => {
    for (const locale of ['en', 'pt-PT', 'es', 'it', 'fr', 'de'] as const) {
      const i18n = await initMobileI18n(locale)
      expect(i18n.t('recurring.paymentCount', { count: 3 })).toMatch(/^3 \p{L}+$/u)
      expect(i18n.t('recurring.paymentsSeen', { count: 1 })).toMatch(/^1 /)
    }
  })

  // Hermes may have no `Intl.PluralRules`, and i18next then counts 1 alone as one.
  it.each(['with', 'without'])('writes zero as plural in Portuguese, %s the platform\'s plural rules', async (rules) => {
    const own = Intl.PluralRules
    if (rules === 'without') Reflect.deleteProperty(Intl, 'PluralRules')
    try {
      const i18n = await initMobileI18n('pt-PT')
      const pt = i18n.getFixedT('pt-PT')
      const said = (count: number) => pt('transactions.resultCount', { count })
      expect([0, 1, 2].map(said)).toEqual(['0 transações', '1 transação', '2 transações'])
    } finally {
      Object.assign(Intl, { PluralRules: own })
    }
  })

  it('fails parity when a product key is missing', () => {
    const { refresh: _refresh, ...commonWithoutRefresh } = ptPT.common
    expect(() => validateFoundationResources({
      en,
      'pt-PT': { ...ptPT, common: commonWithoutRefresh as typeof ptPT.common },
      es,
      it: italian,
      fr,
      de,
    })).toThrow(/missing/i)
  })
})
