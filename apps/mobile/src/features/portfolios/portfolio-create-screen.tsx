import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BackHandler, StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { pageColumn } from '@/components/ui/content-column'
import { FormBar } from '@/components/ui/form-bar'
import { FormGroup, FormSelectRow, FormTextRow } from '@/components/ui/form-row'
import { FormScrollView } from '@/components/ui/form-scroll-view'
import { Notice } from '@/components/ui/notice'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { Text } from '@/components/ui/text'
import { useReportDirty } from '@/lib/navigation/discard-guard'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'
import { currencyLabel, currencyOptions } from '@/lib/formatters/currency-name'

import { PortfolioReviewList, PortfolioReviewRow } from './portfolio-form-parts'
import { portfolioCreateWriteSchema, type PortfolioCreateWrite, type PortfolioCurrencyDto } from './portfolios-contract'
import type { PortfolioCreateFailure } from './use-create-portfolio'

/**
 * Create a portfolio, as a calm-structure flow: the form bar (close, save),
 * then the name and currency as rows. The ✓ reviews first, and the ✓ on the
 * review creates the portfolio.
 */
export function PortfolioCreateScreen({ currencies, defaultCurrencyId, pending, unknownPayload, draft = null, failure, detailState, confirmedPortfolioId, refreshingList, listRefreshFailed, onDirtyChange, onBack, onSubmit, onRefreshList, onCreateAnother, onRetryDetail }: {
  /** Something differs from what the form opened with. A portfolio that is or may be saved has nothing to lose. */
  onDirtyChange?: (dirty: boolean) => void
  /** What was typed for one that got no answer, when the form opens after it. */
  draft?: Readonly<PortfolioCreateWrite> | null
  /** Once the portfolios were read after one without an answer. The form keeps what was typed. */
  onCreateAnother?: () => void
  currencies: readonly PortfolioCurrencyDto[]; defaultCurrencyId: number | null; pending: boolean; unknownPayload: Readonly<PortfolioCreateWrite> | null; failure: PortfolioCreateFailure | null; detailState: 'idle' | 'loading' | 'unavailable'; confirmedPortfolioId: number | null; refreshingList: boolean; listRefreshFailed: boolean; onBack: () => void; onSubmit: (value: PortfolioCreateWrite) => Promise<void>; onRefreshList: () => Promise<void>; onRetryDetail: () => Promise<void>
}) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const palette = usePalette()
  const [name, setName] = useState((unknownPayload ?? draft)?.name ?? '')
  const [selectedCurrencyId, setCurrencyId] = useState<number | null | undefined>((unknownPayload ?? draft)?.currencyId)
  const currencyId = selectedCurrencyId === undefined ? defaultCurrencyId : selectedCurrencyId
  const [reviewed, setReviewed] = useState<Readonly<PortfolioCreateWrite> | null>(unknownPayload)
  // Back at the form, the message answers a portfolio that is being changed: reviewing that one starts at its top.
  const [edited, setEdited] = useState(false)
  const unknown = unknownPayload !== null
  const effective = unknownPayload ?? reviewed
  // The currency can fill itself in after the form opens.
  const changed = name !== '' || currencyId !== defaultCurrencyId
  // With another one typed, there is something to lose beside the portfolio that got no answer.
  useReportDirty(changed && (!unknown || JSON.stringify(reviewed) !== JSON.stringify(unknownPayload)) && confirmedPortfolioId === null, onDirtyChange)

  useEffect(() => { if (!pending) return; const listener = BackHandler.addEventListener('hardwareBackPress', () => true); return () => listener.remove() }, [pending])

  const currencyExists = currencyId !== null && currencies.some((currency) => currency.currencyKey === currencyId)
  const parsed = portfolioCreateWriteSchema.safeParse({ name, currencyId })
  const ready = currencyExists && parsed.success
  // A name of only spaces is entered and wrong; an empty one only keeps the ✓ disabled.
  const nameError = name.length > 0 && name.trim().length === 0 ? t('portfolioCreate.validation') : null
  const review = () => { if (ready && parsed.success) setReviewed(Object.freeze(parsed.data)) }
  const selected = currencies.find((currency) => currency.currencyKey === effective?.currencyId)
  // The lost portfolio turned up just before this one was sent. Looking at the details again comes before sending.
  const arrived = failure === 'arrived' && !edited
  const confirming = effective !== null && !unknown && !arrived && confirmedPortfolioId === null

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}>
      <FormBar
        closeDisabled={pending}
        closeLabel={t('common.close')}
        onClose={onBack}
        onSave={!effective ? review : confirming ? () => { setEdited(false); void onSubmit(effective) } : undefined}
        saveDisabled={!effective ? !ready : pending}
        next={!effective}
        saveLabel={!effective ? t('portfolioCreate.review') : pending ? t('portfolioCreate.creating') : t('portfolioCreate.confirm')}
        saving={confirming && pending}
        title={t('portfolioCreate.title')}
      />
      <FormScrollView contentContainerStyle={styles.content}>
        <View style={styles.page}>
          {!effective ? (
            <View style={styles.form}>
              <FormGroup>
                <FormTextRow key="name" error={nameError} label={t('portfolioCreate.name')} maxLength={255} onChangeText={setName} value={name} />
                <FormSelectRow
                  key="currency"
                  hint={t('portfolioCreate.currencyHelper')}
                  label={t('portfolioCreate.currency')}
                  onChange={setCurrencyId}
                  options={currencyOptions(currencies, locale)}
                  placeholder={t('transactionCreate.choose')}
                  searchable
                  value={currencyExists ? currencyId : null}
                />
              </FormGroup>
            </View>
          ) : (
            <View style={styles.form}>
              <View style={styles.reviewHead}>
                <Text accessibilityRole="header" variant="heading">{t('portfolioCreate.reviewTitle')}</Text>
                <Text tone="muted" variant="meta">{t('portfolioCreate.reviewHelper')}</Text>
              </View>
              <PortfolioReviewList>
                <PortfolioReviewRow key="name" label={t('portfolioCreate.name')} value={effective.name} />
                <PortfolioReviewRow key="currency" label={t('portfolioCreate.currency')} value={selected ? currencyLabel(selected, locale) : String(effective.currencyId)} />
              </PortfolioReviewList>
              {failure && !unknown ? <Notice scrollIntoView={!edited} message={t(`portfolioCreate.failures.${failure}`)} tone="destructive" /> : null}
              {unknown ? (
                <View style={styles.state}>
                  <Notice scrollIntoView message={t('portfolioCreate.unknownMessage')} title={t('portfolioCreate.unknownTitle')} tone="destructive" />
                  <Text tone="muted" variant="meta">{refreshingList ? t('portfolioCreate.reconciling') : listRefreshFailed ? t('portfolioCreate.refreshFailed') : t('portfolioCreate.noInference')}</Text>
                  <View style={styles.actions}>
                    <Button label={t('portfolioCreate.back')} onPress={onBack} variant="secondary" />
                    <Button disabled={refreshingList} label={t('portfolioCreate.refreshList')} loading={refreshingList} onPress={() => void onRefreshList()} />
                    {onCreateAnother ? <Button label={t('portfolioCreate.createAnother')} onPress={() => { setReviewed(null); setEdited(true); onCreateAnother() }} variant="secondary" /> : null}
                  </View>
                </View>
              ) : confirmedPortfolioId !== null ? (
                <View style={styles.state}>
                  {detailState === 'unavailable'
                    ? <Notice message={t('portfolioCreate.detailUnavailableMessage', { id: confirmedPortfolioId })} title={t('portfolioCreate.detailUnavailableTitle')} />
                    : (
                      <View style={styles.reviewHead}>
                        <Text accessibilityRole="header" variant="bodyStrong">{t('portfolioCreate.confirming')}</Text>
                        <Text accessibilityRole="progressbar" tone="muted" variant="meta">{t('portfolioCreate.confirmingMessage', { id: confirmedPortfolioId })}</Text>
                      </View>
                    )}
                  {detailState === 'unavailable' ? (
                    <View style={styles.actions}>
                      <Button label={t('portfolioCreate.back')} onPress={onBack} variant="secondary" />
                      <Button label={t('portfolioCreate.retryDetail')} onPress={() => void onRetryDetail()} />
                    </View>
                  ) : null}
                </View>
              ) : (
                <View style={styles.state}>
                  {arrived ? <Text tone="muted" variant="meta">{t('common.mayHaveTwice')}</Text> : null}
                  <View style={styles.actions}>
                    {arrived ? <Button label={t('portfolioCreate.back')} onPress={onBack} /> : null}
                    <Button disabled={pending} label={t('portfolioCreate.edit')} onPress={() => { setReviewed(null); setEdited(true) }} variant="secondary" />
                  </View>
                </View>
              )}
            </View>
          )}
        </View>
      </FormScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { flexGrow: 1, paddingHorizontal: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[12] },
  page: { ...pageColumn },
  form: { gap: themeTokens.spacing[4], paddingTop: themeTokens.spacing[4] },
  reviewHead: { gap: themeTokens.spacing[2] },
  state: { gap: themeTokens.spacing[3] },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: themeTokens.spacing[2] },
})
