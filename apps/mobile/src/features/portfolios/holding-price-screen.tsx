import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet } from 'react-native'

import { Button } from '@/components/ui/button'
import { paddedPageColumn } from '@/components/ui/content-column'
import { DateField, parseIsoDate } from '@/components/ui/date-field'
import { FormBar } from '@/components/ui/form-bar'
import { FormGroup, FormTextRow } from '@/components/ui/form-row'
import { FormScrollView } from '@/components/ui/form-scroll-view'
import { Modal } from '@/components/ui/modal'
import { Notice } from '@/components/ui/notice'
import { FullScreenSafeAreaView } from '@/components/ui/screen-safe-area'
import { useRefusal } from '@/components/ui/scroll-into-view'
import { Text } from '@/components/ui/text'
import { ApiError } from '@/lib/api/errors'
import { formatNumberInput, parseNumberInput } from '@/lib/formatters/decimal-input'
import { confirmAlert, useDiscardOnClose } from '@/lib/navigation/discard-guard'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { formatDay } from './portfolio-performance-chart'
import { HOLDING_PRICE_FIRST_DAY, HOLDING_PRICE_NOTE_MAX, holdingPriceWriteSchema } from './portfolios-contract'
import { useHoldingPriceOnDay, useHoldingPriceWrites } from './use-holding-prices'

const utcDay = (time: number) => new Date(time).toISOString().slice(0, 10)
export const utcToday = () => utcDay(Date.now())
/** The API accepts up to tomorrow in UTC, so a member ahead of UTC can set today's price. */
const utcTomorrow = () => utcDay(Date.now() + 86_400_000)

export type HoldingPriceScreenProps = Readonly<{
  financialAssetKey: number
  /** The security's own, which the price is in. */
  currency: string
  /** The day it opens on. */
  initialDate: string
  /** The manual prices of the history on screen, by day, shown until the day itself is read. */
  savedPrices: ReadonlyMap<string, number>
  locale: string
  onClose: () => void
}>

/**
 * Sets, changes or removes the household's price for a day, as web's form does. Choosing a day reads
 * what it holds, shown until something is typed, and nothing is saved over a day that hasn't been read.
 */
export function HoldingPriceScreen({ financialAssetKey, currency, initialDate, savedPrices, locale, onClose }: HoldingPriceScreenProps) {
  const { t } = useTranslation()
  const palette = usePalette()
  const { save, remove } = useHoldingPriceWrites(financialAssetKey)
  const [date, setDate] = useState(initialDate)
  const [priceDraft, setPriceDraft] = useState<string | null>(null)
  const [noteDraft, setNoteDraft] = useState<string | null>(null)
  const [demoBlocked, setDemoBlocked] = useState(false)
  const [failure, setFailure, turn] = useRefusal<'demo' | 'read-only' | 'save' | 'remove'>()

  const validDate = parseIsoDate(date) !== null && date >= HOLDING_PRICE_FIRST_DAY && date <= utcTomorrow()
  const day = useHoldingPriceOnDay(financialAssetKey, date, { enabled: validDate })
  const override = day.data?.override
  const editing = override === undefined ? savedPrices.has(date) : override !== null
  const savedPrice = override === undefined ? savedPrices.get(date) : override?.price
  const savedPriceText = savedPrice === undefined ? '' : formatNumberInput(savedPrice, locale)
  const savedNote = override?.note ?? ''
  const price = priceDraft ?? savedPriceText
  const note = noteDraft ?? savedNote
  const dayReady = validDate && day.data?.date === date && !day.isError && !day.isFetching
  const value = holdingPriceWriteSchema.safeParse({ currency, note: note.trim() || undefined, price: parseNumberInput(price, locale) })
  const busy = save.isPending || remove.isPending
  const canSave = dayReady && value.success && !demoBlocked && !busy
  // After a lost answer the day is read again: it may say that the change is there.
  const isDone = dayReady && (failure === 'remove' ? !editing : failure === 'save' && value.success && override?.price === value.data.price && savedNote === note.trim())
  const close = useDiscardOnClose({ dirty: price !== savedPriceText || note !== savedNote, busy, onClose })

  const chooseDate = (next: string | null) => {
    setFailure(null)
    setDate(next ?? '')
  }

  const refused = (error: unknown, step: 'save' | 'remove') => {
    const code = error instanceof ApiError ? error.code : null
    if (code === 'demo-forbidden') setDemoBlocked(true)
    setFailure(code === 'demo-forbidden' ? 'demo' : code === 'household-read-only' ? 'read-only' : step)
  }

  const submit = async () => {
    if (!canSave || !value.success) return
    setFailure(null)
    try {
      await save.mutateAsync({ date, value: value.data })
      onClose()
    } catch (error) {
      refused(error, 'save')
    }
  }

  const removePrice = async () => {
    const confirmed = await confirmAlert({
      title: t('holdingPrice.removeTitle', { date: formatDay(date, locale) }),
      message: t('holdingPrice.removeDescription'),
      cancel: t('common.cancel'),
      proceed: t('holdingPrice.removeConfirm'),
    })
    if (!confirmed) return
    setFailure(null)
    try {
      await remove.mutateAsync(date)
      onClose()
    } catch (error) {
      refused(error, 'remove')
    }
  }

  return (
    <Modal animationType="slide" onRequestClose={() => void close()} presentationStyle="fullScreen" visible>
      <FullScreenSafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}>
        <FormBar
          closeDisabled={busy}
          closeLabel={t('common.close')}
          onClose={() => void close()}
          onSave={() => void submit()}
          saveDisabled={!canSave}
          saveLabel={t('holdingPrice.save')}
          saving={save.isPending}
          testID="holding-price-form"
          title={editing ? t('holdingPrice.editTitle') : t('holdingPrice.setTitle')}
        />
        <FormScrollView contentContainerStyle={styles.content}>
          <Text tone="muted" variant="meta">{t('holdingPrice.description', { currency })}</Text>
          {failure && !isDone ? <Notice key={turn} scrollIntoView message={t(`holdingPrice.failures.${failure}`)} tone="destructive" /> : null}
          <FormGroup>
            <DateField
              appearance="row"
              disabled={busy}
              error={date !== '' && !validDate ? t('portfolioTransactionCreate.fieldErrors.date') : undefined}
              label={t('holdingPrice.date')}
              maximumDate={utcTomorrow()}
              minimumDate={HOLDING_PRICE_FIRST_DAY}
              onChange={chooseDate}
              value={date || null}
            />
            <FormTextRow
              editable={!busy}
              error={price.trim() !== '' && !value.success ? t('portfolioTransactionCreate.fieldErrors.unitPrice') : null}
              keyboardType="decimal-pad"
              label={t('holdingPrice.price', { currency })}
              onChangeText={setPriceDraft}
              placeholder="0"
              value={price}
            />
            <FormTextRow
              editable={!busy}
              label={t('holdingPrice.note')}
              maxLength={HOLDING_PRICE_NOTE_MAX}
              multiline
              onChangeText={setNoteDraft}
              value={note}
            />
          </FormGroup>
          {validDate && day.isError && !day.isFetching ? (
            <Notice action={<Button label={t('common.retry')} onPress={() => void day.refetch()} size="sm" variant="outline" />} message={t('holdingPrice.loadError')} />
          ) : validDate && !dayReady ? (
            <Text accessibilityRole="progressbar" tone="muted" variant="meta">{t('assetDetail.priceChart.loading')}</Text>
          ) : null}
          {day.data?.source === 'manual' && !day.data.override ? <Text tone="muted" variant="meta">{t('holdingPrice.inheritedManual')}</Text> : null}
          {editing ? (
            <Button disabled={!dayReady || demoBlocked || busy} icon="trash" label={t('holdingPrice.remove')} loading={remove.isPending} onPress={() => void removePrice()} style={styles.hug} variant="destructive-quiet" />
          ) : null}
        </FormScrollView>
      </FullScreenSafeAreaView>
    </Modal>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { padding: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[8], gap: themeTokens.spacing[4], ...paddedPageColumn },
  hug: { alignSelf: 'flex-start' },
})
