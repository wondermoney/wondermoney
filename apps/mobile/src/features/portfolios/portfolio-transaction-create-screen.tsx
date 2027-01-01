import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet, View } from 'react-native'

import { AmountEntry } from '@/components/ui/amount-entry'
import { Button } from '@/components/ui/button'
import { pageColumn } from '@/components/ui/content-column'
import { DateField, parseIsoDate } from '@/components/ui/date-field'
import { assetMark, EntityMark } from '@/components/ui/entity-mark'
import { FormBar } from '@/components/ui/form-bar'
import { FormGroup, FormRow, FormRowNote, FormSelectRow, FormTextRow } from '@/components/ui/form-row'
import { FormScrollView } from '@/components/ui/form-scroll-view'
import { Notice } from '@/components/ui/notice'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Text } from '@/components/ui/text'
import { describeListing, type TickerSearchResultDto } from '@/features/markets/markets-contract'
import { useTickerSearch } from '@/features/markets/use-ticker-search'
import { currencyOptions } from '@/lib/formatters/currency-name'
import { formatCategoryName } from '@/lib/formatters/category-name'
import { toWireDecimalInput } from '@/lib/formatters/decimal-input'
import { maybeSaved, type SaveCheck } from '@/lib/api/use-save-check'
import { useChangedSinceOpening, useChangedSinceSent, useReportDirty } from '@/lib/navigation/discard-guard'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { isPricedFromZero, isSavingsCertificateSymbol, type PortfolioCurrencyDto, type PortfolioTransactionTypeDto } from './portfolios-contract'
import type { PortfolioPalette } from './portfolio-form-parts'
import { tickerLookupMessageKey } from './portfolio-ticker-search-field'
import { RedemptionAmountRow, useOverRedeemedMessage, useRedemptionAmount } from './redemption-amount'
import type { CreatePortfolioTransactionFailure } from './use-create-portfolio-transaction'
import type { HeldCertificates } from './use-held-certificates'

const localToday = () => {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

type TransactionField = 'type' | 'asset' | 'quantity' | 'unitPrice' | 'date' | 'currency'

const QUANTITY_PATTERN = /^(?:\d+(?:\.\d*)?|\.\d+)$/
const PRICE_PATTERN = /^-?(?:\d+(?:\.\d*)?|\.\d+)$/

function invalidFields(draft: {
  assetSymbol: string
  financialTransactionTypeId: number | null
  settlementCurrencyId: number | null
  quantity: string
  unitPrice: string
  transactionDate: string
}): ReadonlySet<TransactionField> {
  const fields = new Set<TransactionField>()
  if (draft.financialTransactionTypeId === null) fields.add('type')
  if (draft.assetSymbol.trim().length === 0) fields.add('asset')
  if (!(QUANTITY_PATTERN.test(draft.quantity.trim()) && Number(draft.quantity.trim()) > 0)) fields.add('quantity')
  // Zero and below too, as on web: free shares, or a withdrawal.
  if (!PRICE_PATTERN.test(draft.unitPrice.trim())) fields.add('unitPrice')
  const date = draft.transactionDate.trim()
  if (!parseIsoDate(date) || date > localToday()) fields.add('date')
  if (draft.settlementCurrencyId === null) fields.add('currency')
  return fields
}

export type PortfolioTransactionCreateDraftState = Readonly<{
  /** What a savings certificate's redemption paid; left out when it isn't known. */
  amountReceived?: string
  assetSymbol: string
  financialTransactionTypeId: number | null
  settlementCurrencyId: number | null
  quantity: string
  unitPrice: string
  transactionDate: string
  notes: string
}>

export type PortfolioTransactionCreateScreenProps = Readonly<{
  portfolioId: number
  /** The savings certificates a sale can redeem. */
  heldCertificates?: HeldCertificates
  transactionTypes: readonly PortfolioTransactionTypeDto[]
  currencies: readonly PortfolioCurrencyDto[]
  defaultCurrencyId: number | null
  loading: boolean
  metadataError: boolean
  retryingMetadata?: boolean
  pending: boolean
  saveCheck?: SaveCheck
  outcome: CreatePortfolioTransactionFailure | null
  palette: PortfolioPalette
  /** Something differs from what the form opened with. A transaction that may already be saved has nothing to lose. */
  onDirtyChange?: (dirty: boolean) => void
  onBack: () => void
  onRetryMetadata?: () => Promise<void>
  onCreate: (draft: PortfolioTransactionCreateDraftState) => Promise<void>
}>

const SEGMENT_TYPES = new Set(['BUY', 'SELL'])
const NO_CERTIFICATES: HeldCertificates = { certificates: [], isUnavailable: false }

/**
 * Manual portfolio transaction entry. Dividends use quantity × dividend per
 * share; they do not change the shares held. Selling a savings certificate the
 * portfolio holds redeems it: the principal and what was paid, in euros. Mirrors
 * web's fields except the optional broker, fee and original currency.
 */
export function PortfolioTransactionCreateScreen({ portfolioId, heldCertificates = NO_CERTIFICATES, transactionTypes, currencies, defaultCurrencyId, loading, metadataError, retryingMetadata, pending, saveCheck, outcome, palette, onDirtyChange, onBack, onRetryMetadata, onCreate }: PortfolioTransactionCreateScreenProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const [assetSymbol, setAssetSymbol] = useState('')
  const [assetQuery, setAssetQuery] = useState('')
  // Buy is chosen up front, as Expense is on Add transaction. The types can
  // arrive after the first render, so the default is derived (BUY by name,
  // else the first type) until the person picks one.
  const [chosenTypeId, setFinancialTransactionTypeId] = useState<number | null>(null)
  const defaultType = transactionTypes.find((type) => type.name.toUpperCase() === 'BUY') ?? transactionTypes[0]
  const financialTransactionTypeId = chosenTypeId ?? defaultType?.financialTransactionTypeKey ?? null
  const isType = (typeId: number | null, name: string) => transactionTypes.some((type) => type.financialTransactionTypeKey === typeId && type.name.toUpperCase() === name)
  const isDividend = isType(financialTransactionTypeId, 'DIVIDEND')
  const isSale = isType(financialTransactionTypeId, 'SELL')
  const isRedemption = isSale && isSavingsCertificateSymbol(assetSymbol)
  const [chosenCurrencyId, setSettlementCurrencyId] = useState<number | null>(null)
  // A certificate is redeemed in euros, whatever the portfolio is kept in.
  const settlementCurrencyId = isRedemption ? currencies.find((item) => item.code === 'EUR')?.currencyKey ?? null : chosenCurrencyId ?? defaultCurrencyId
  const [quantity, setQuantity] = useState('')
  const [unitPrice, setUnitPrice] = useState('')
  const [transactionDate, setTransactionDate] = useState(localToday)
  const [notes, setNotes] = useState('')
  const locked = pending
  // Numbers are read in the app's language ("1.234,56" in pt and es) and kept as dot decimals.
  const decimal = (value: string) => toWireDecimalInput(value, locale)
  const redemption = useRedemptionAmount({
    assetSymbol,
    enabled: isRedemption,
    locale,
    portfolioId,
    principal: decimal(quantity),
    transactionDate: parseIsoDate(transactionDate.trim()) ? `${transactionDate.trim()}T12:00:00.000Z` : null,
  })

  const overRedeemed = useOverRedeemedMessage({ held: isRedemption ? heldCertificates.certificates.find(({ symbol }) => symbol === assetSymbol)?.principal : undefined, locale, principal: decimal(quantity) })

  const typed = useChangedSinceOpening([assetSymbol, assetQuery, quantity, unitPrice, transactionDate, notes])
  // The type and the currency can fill themselves in after the form opens.
  const changed = typed
    || (chosenTypeId !== null && chosenTypeId !== defaultType?.financialTransactionTypeKey)
    || (chosenCurrencyId !== null && chosenCurrencyId !== defaultCurrencyId)
  const unsent = useChangedSinceSent([assetSymbol, assetQuery, quantity, unitPrice, transactionDate, notes, chosenTypeId, chosenCurrencyId], maybeSaved(saveCheck))
  useReportDirty(changed && unsent, onDirtyChange)

  if (loading) return <StatePage palette={palette} title={t('portfolioTransactionCreate.loading')} onBack={onBack} progress />
  if (metadataError) return <StatePage palette={palette} title={t('portfolioTransactionCreate.metadataError')} onBack={onBack} retrying={retryingMetadata} onRetry={onRetryMetadata} />

  // Re-derived on every render. A field not filled yet only keeps the ✓
  // disabled; an error shows under a row for what was entered and is wrong.
  const draft = { assetSymbol, financialTransactionTypeId, settlementCurrencyId, quantity: decimal(quantity), unitPrice: isRedemption ? '1' : decimal(unitPrice), transactionDate }
  const invalid = invalidFields(draft)
  const ready = invalid.size === 0 && !(isRedemption && (redemption.isFilling || redemption.isInvalid))
  const quantityError = quantity.trim() !== '' && invalid.has('quantity') ? t('portfolioTransactionCreate.fieldErrors.quantity') : null
  const unitPriceError = unitPrice.trim() !== '' && invalid.has('unitPrice') ? t('portfolioTransactionCreate.fieldErrors.unitPrice') : null
  const dateError = transactionDate.trim() !== '' && invalid.has('date') ? t('portfolioTransactionCreate.fieldErrors.date') : undefined
  const currency = currencies.find((item) => item.currencyKey === settlementCurrencyId) ?? null
  const typeLabel = (type: PortfolioTransactionTypeDto) => t(`portfolioTransactionCreate.types.${type.name.toUpperCase()}`, { defaultValue: formatCategoryName(type.name) })

  // Buy | Sell are the segmented control; any other type (deposit, withdrawal,
  // offer…) is chosen from a Type row, so no segment label ever has to break.
  const segmentTypes = transactionTypes.filter((type) => SEGMENT_TYPES.has(type.name.toUpperCase()))
  const showTypeRow = transactionTypes.length > 1 && segmentTypes.length < transactionTypes.length

  const chooseType = (typeId: number) => {
    setFinancialTransactionTypeId(typeId)
    // Certificates are offered to a sale only.
    if (isSavingsCertificateSymbol(assetSymbol) && !isType(typeId, 'SELL')) setAssetSymbol('')
  }

  const submit = () => {
    if (!ready || locked) return
    void onCreate({ ...draft, ...(isRedemption && redemption.amount !== '' ? { amountReceived: redemption.amount } : {}), notes })
  }

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}>
      <FormBar
        closeDisabled={locked}
        closeLabel={t('common.close')}
        onClose={onBack}
        onSave={submit}
        saveDisabled={!ready || locked}
        saveLabel={pending ? t('portfolioTransactionCreate.saving') : t('portfolioTransactionCreate.save')}
        saving={pending}
        saveCheck={saveCheck}
        title={t('portfolioTransactionCreate.title')}
      />
      <FormScrollView contentContainerStyle={styles.content}>
        <View style={styles.page}>
          {isRedemption ? null : (
            <AmountEntry
              accessibilityLabel={t(isDividend ? 'portfolioTransactionCreate.dividendPerShare' : 'portfolioTransactionCreate.unitPrice')}
              caption={t(isDividend ? 'portfolioTransactionCreate.dividendPerShare' : 'portfolioTransactionCreate.unitPrice')}
              currency={currency?.code ?? null}
              editable={!locked}
              error={unitPriceError}
              locale={locale}
              onChangeText={setUnitPrice}
              signed={!isPricedFromZero(transactionTypes.find((type) => type.financialTransactionTypeKey === financialTransactionTypeId)?.name)}
              value={unitPrice}
            />
          )}
          {segmentTypes.length > 1 ? (
            <SegmentedControl
              accessibilityLabel={t('portfolioTransactionCreate.type')}
              fill
              onChange={(value) => { if (!locked) chooseType(Number(value)) }}
              options={segmentTypes.map((type) => ({ value: String(type.financialTransactionTypeKey), label: typeLabel(type) }))}
              value={String(financialTransactionTypeId)}
            />
          ) : null}
          <FormGroup>
            {showTypeRow ? (
              <FormSelectRow
                key="type"
                accessibilityLabel={t('portfolioTransactionCreate.type')}
                disabled={locked}
                label={t('transactionCreate.typeShort')}
                onChange={chooseType}
                options={transactionTypes.map((type) => ({ value: type.financialTransactionTypeKey, label: typeLabel(type) }))}
                placeholder={t('transactionCreate.choose')}
                sheetTitle={t('portfolioTransactionCreate.type')}
                value={financialTransactionTypeId}
              />
            ) : null}
            <AssetRow key="asset" held={isSale ? heldCertificates : NO_CERTIFICATES} disabled={locked} label={t('portfolioTransactionCreate.asset')} onChange={setAssetSymbol} onQueryChange={setAssetQuery} query={assetQuery} symbol={assetSymbol} />
            <FormTextRow key="quantity" editable={!locked} error={quantityError ?? overRedeemed} keyboardType="decimal-pad" label={t(isRedemption ? 'portfolioRedemption.principal' : 'portfolioTransactionCreate.quantity')} maxLength={20} onChangeText={setQuantity} placeholder="0" value={quantity} />
            {isRedemption ? <RedemptionAmountRow key="amountReceived" editable={!locked} locale={locale} redemption={redemption} /> : (
              <FormSelectRow
                key="currency"
                disabled={locked}
                label={t('portfolioTransactionCreate.currency')}
                onChange={setSettlementCurrencyId}
                options={currencyOptions(currencies, locale)}
                placeholder={t('transactionCreate.choose')}
                searchable
                value={settlementCurrencyId}
              />
            )}
            <DateField key="date" appearance="row" disabled={locked} error={dateError} label={t('portfolioTransactionCreate.transactionDate')} maximumDate={localToday()} onChange={(value) => setTransactionDate(value ?? '')} value={transactionDate || null} />
            <FormTextRow key="notes" accessibilityLabel={t('portfolioTransactionCreate.notesOptional')} editable={!locked} label={t('transactionCreate.note')} maxLength={1000} multiline onChangeText={setNotes} placeholder={t('transactionCreate.optional')} value={notes} />
          </FormGroup>
          {outcome ? <Notice scrollIntoView message={t(`portfolioTransactionCreate.failures.${outcome}`)} tone="destructive" /> : null}
        </View>
      </FormScrollView>
    </SafeAreaView>
  )
}

/**
 * The asset as a row: a search the person types into, its matches listed
 * under it, and once one is picked, a row showing it (tap to change). The
 * search doesn't know savings certificates, so the ones held are listed too.
 * On a server without market data it offers the listings the server has of the typed ticker.
 */
function AssetRow({ held, label, query, symbol, onChange, onQueryChange, disabled }: { held: HeldCertificates; label: string; query: string; symbol: string; onChange: (symbol: string) => void; onQueryChange: (query: string) => void; disabled: boolean }) {
  const { t } = useTranslation()
  const search = useTickerSearch(symbol ? '' : query, { looksUpTyped: true })
  const trimmed = query.trim()
  const results: readonly TickerSearchResultDto[] = trimmed ? search.data?.results ?? [] : []
  const [picked, setPicked] = useState<TickerSearchResultDto>()
  const certificates = held.certificates.filter(({ name, symbol: code }) => `${name} ${code}`.toLowerCase().includes(trimmed.toLowerCase()))

  if (symbol) {
    return (
      <View>
        <FormRow
          disabled={disabled}
          hint={t('portfolioTransactionCreate.changeAsset')}
          label={label}
          onPress={() => onChange('')}
          value={symbol}
          valueLeading={<EntityMark {...assetMark(symbol, null)} size="sm" />}
        />
        {picked?.symbol === symbol && describeListing(picked) ? <FormRowNote>{describeListing(picked)}</FormRowNote> : null}
      </View>
    )
  }
  return (
    <View>
      <FormTextRow
        autoCapitalize="characters"
        autoCorrect={false}
        editable={!disabled}
        label={label}
        onChangeText={onQueryChange}
        placeholder={t('portfolioTickerSearch.placeholder')}
        value={query}
      />
      {trimmed.length > 0 && search.isUnavailable ? <FormRowNote live>{t(tickerLookupMessageKey(search.lookupProblem))}</FormRowNote> : null}
      {trimmed.length > 0 && search.isFetching && !search.isUnavailable ? <Text accessibilityLabel={t('portfolioTickerSearch.searching')} accessibilityRole="progressbar" style={styles.note} tone="muted" variant="meta">{t('portfolioTickerSearch.searching')}</Text> : null}
      {trimmed.length > 0 && !search.isFetching && !search.isUnavailable && results.length === 0 && certificates.length === 0 ? <FormRowNote>{t('portfolioTickerSearch.noResults')}</FormRowNote> : null}
      {held.isUnavailable ? <FormRowNote>{t('portfolioRedemption.holdingsUnavailable')}</FormRowNote> : null}
      {certificates.map((certificate) => (
        <AssetResult key={certificate.symbol} disabled={disabled} onPress={() => { onQueryChange(''); onChange(certificate.symbol) }} result={certificate} />
      ))}
      {results.map((result) => (
        <AssetResult key={`${result.symbol}-${result.exchange ?? ''}`} disabled={disabled} onPress={() => { onQueryChange(''); setPicked(result); onChange(result.symbol) }} result={result} />
      ))}
    </View>
  )
}

type SearchedAsset = Pick<TickerSearchResultDto, 'name' | 'symbol'> & Partial<Pick<TickerSearchResultDto, 'currency' | 'exchange'>>

function AssetResult({ result, onPress, disabled }: { result: SearchedAsset; onPress: () => void; disabled: boolean }) {
  const palette = usePalette()
  const [focused, setFocused] = useState(false)
  return (
    <Pressable
      accessibilityLabel={[result.name, result.symbol, result.exchange, result.currency].filter(Boolean).join(', ')}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onBlur={() => setFocused(false)}
      onFocus={() => setFocused(true)}
      onPress={onPress}
      style={({ pressed }) => [styles.result, pressed && { backgroundColor: palette.muted }, focused && [styles.focused, { borderColor: palette.ring }], disabled && styles.disabled]}
    >
      <EntityMark {...assetMark(result.symbol, null)} size="sm" />
      <View style={styles.resultText}>
        <Text numberOfLines={1} variant="bodyStrong">{[result.symbol, result.exchange, result.currency].filter(Boolean).join(' · ')}</Text>
        {result.name ? <Text numberOfLines={1} tone="muted" variant="meta">{result.name}</Text> : null}
      </View>
    </Pressable>
  )
}

function StatePage({ palette, title, onBack, progress = false, retrying = false, onRetry }: { palette: PortfolioPalette; title: string; onBack: () => void; progress?: boolean; retrying?: boolean; onRetry?: () => Promise<void> }) {
  const { t } = useTranslation()
  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}>
      <FormBar closeLabel={t('common.close')} onClose={onBack} title={t('portfolioTransactionCreate.title')} />
      <View style={styles.state}>
        <Text accessibilityRole={progress ? 'progressbar' : 'alert'} tone={progress ? 'muted' : 'default'} variant="meta">{title}</Text>
        {onRetry ? <Button label={t('common.retry')} loading={retrying} onPress={onRetry} variant="outline" /> : null}
      </View>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { flexGrow: 1, paddingHorizontal: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[12] },
  page: { ...pageColumn, gap: themeTokens.spacing[4] },
  note: { paddingHorizontal: themeTokens.spacing[4], paddingBottom: themeTokens.spacing[3] },
  result: { minHeight: themeTokens.touchTarget.minimum + themeTokens.spacing[2], flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[3], paddingHorizontal: themeTokens.spacing[4], paddingVertical: themeTokens.spacing[2] },
  resultText: { flex: 1, minWidth: 0 },
  // Focus draws inside the row so the group's hairlines don't move.
  focused: { borderWidth: 2, borderRadius: themeTokens.radius.xl },
  disabled: { opacity: 0.5 },
  state: { flex: 1, alignItems: 'flex-start', gap: themeTokens.spacing[4], padding: themeTokens.layout.screenPadding },
})
