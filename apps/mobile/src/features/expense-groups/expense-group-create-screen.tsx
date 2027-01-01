import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { paddedPageColumn } from '@/components/ui/content-column'
import { FormBar } from '@/components/ui/form-bar'
import { FormGroup, FormSelectRow, FormSwitchRow, FormTextRow } from '@/components/ui/form-row'
import { FormScrollView } from '@/components/ui/form-scroll-view'
import { SafeAreaView } from '@/components/ui/screen-safe-area'
import { Text } from '@/components/ui/text'
import type { AccountCurrencyDto } from '@/features/accounts/offline-account-contract'
import { maybeSaved, type SaveCheck } from '@/lib/api/use-save-check'
import { useChangedSinceSent, useReportDirty } from '@/lib/navigation/discard-guard'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { type CreateGroupDraft, GROUP_NAME_MAX, MAX_GROUP_PEOPLE, MEMBER_NAME_MAX } from './expense-groups-contract'
import { groupCurrencyOptions } from './expense-groups-view-model'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

type PersonLine = Readonly<{ id: number; name: string; email: string }>

export type ExpenseGroupCreateScreenProps = Readonly<{
  /** The API's currency list. */
  currencies: readonly AccountCurrencyDto[]
  defaultCurrency: string | null
  /** The household's other members, who join as themselves. */
  candidates: readonly Readonly<{ appuserKey: number; name: string }>[]
  pending: boolean
  saveCheck?: SaveCheck
  error: string | null
  onSubmit: (draft: CreateGroupDraft) => void
  /** Something differs from what the form opened with. A group that may already be saved has nothing to lose. */
  onDirtyChange?: (dirty: boolean) => void
  onClose: () => void
}>

/**
 * "New group": a name, the currency settlements default to, and the people. The reader joins on
 * their own; other household members join as themselves, and anyone else by name, with an email
 * kept only for reference (nothing is ever sent to it).
 */
export function ExpenseGroupCreateScreen({ currencies, defaultCurrency, candidates, pending, saveCheck, error, onSubmit, onDirtyChange, onClose }: ExpenseGroupCreateScreenProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const palette = usePalette()
  const [name, setName] = useState('')
  // The viewer's currency until they pick another; it may arrive after the screen opens.
  const [pickedCurrency, setCurrency] = useState<string | null>(null)
  const currency = pickedCurrency ?? defaultCurrency
  const [household, setHousehold] = useState<readonly number[]>([])
  const [people, setPeople] = useState<readonly PersonLine[]>([])
  const [nextId, setNextId] = useState(1)
  const [touched, setTouched] = useState(false)
  const changed = name !== '' || currency !== defaultCurrency || household.length > 0 || people.length > 0
  const unsent = useChangedSinceSent([name, currency, household.join(), JSON.stringify(people)], maybeSaved(saveCheck))
  useReportDirty(changed && unsent, onDirtyChange)

  const nameMissing = name.trim() === ''
  const personErrors = people.map((person) => ({
    name: person.name.trim() === '' ? t('expenseGroups.create.personNameRequired') : null,
    email: person.email.trim() !== '' && !EMAIL.test(person.email.trim()) ? t('expenseGroups.create.emailInvalid') : null,
  }))
  const peopleCount = household.length + people.length
  const atPeopleLimit = peopleCount >= MAX_GROUP_PEOPLE
  const valid = !nameMissing && currency !== null && peopleCount <= MAX_GROUP_PEOPLE && personErrors.every((errors) => !errors.name && !errors.email)
  const currencyOptions = groupCurrencyOptions([currency], currencies, locale)

  const submit = () => {
    setTouched(true)
    if (!valid || currency === null || pending) return
    onSubmit({
      name,
      currencyCode: currency,
      householdMemberIds: household,
      people: people.map((person) => ({ name: person.name, email: person.email })),
    })
  }
  const updatePerson = (id: number, change: Partial<Omit<PersonLine, 'id'>>) => setPeople((current) => current.map((person) => (person.id === id ? { ...person, ...change } : person)))

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: palette.background }]}>
      <FormBar
        closeDisabled={pending}
        closeLabel={t('expenseGroups.create.close')}
        onClose={onClose}
        onSave={submit}
        saveDisabled={!valid || pending}
        saveLabel={t('expenseGroups.create.save')}
        saving={pending}
        saveCheck={saveCheck}
        testID="expense-group-create"
        title={t('expenseGroups.create.title')}
      />
      <FormScrollView contentContainerStyle={styles.content}>
        <FormGroup>
          <FormTextRow
            editable={!pending}
            error={touched && nameMissing ? t('expenseGroups.create.nameRequired') : null}
            label={t('expenseGroups.create.name')}
            maxLength={GROUP_NAME_MAX}
            onChangeText={setName}
            placeholder={t('expenseGroups.create.namePlaceholder')}
            value={name}
          />
          <FormSelectRow
            disabled={pending}
            hint={t('expenseGroups.create.currencyHint')}
            label={t('expenseGroups.create.currency')}
            onChange={setCurrency}
            options={currencyOptions}
            placeholder={t('expenseGroups.create.choose')}
            searchable
            value={currency}
          />
        </FormGroup>

        {candidates.length > 0 ? (
          <View style={styles.section}>
            <Text accessibilityRole="header" variant="metaStrong">{t('expenseGroups.create.household')}</Text>
            <FormGroup>
              {candidates.map((candidate) => (
                <FormSwitchRow
                  disabled={pending || (atPeopleLimit && !household.includes(candidate.appuserKey))}
                  key={candidate.appuserKey}
                  label={candidate.name}
                  onValueChange={(on) => setHousehold((current) => (on ? [...current, candidate.appuserKey] : current.filter((key) => key !== candidate.appuserKey)))}
                  value={household.includes(candidate.appuserKey)}
                />
              ))}
            </FormGroup>
            <Text tone="muted" variant="label">{t('expenseGroups.create.householdHint')}</Text>
          </View>
        ) : null}

        <View style={styles.section}>
          <Text accessibilityRole="header" variant="metaStrong">{t('expenseGroups.create.people')}</Text>
          <Text tone="muted" variant="meta">{t('expenseGroups.create.peopleHint')}</Text>
          {people.map((person, index) => (
            <View key={person.id} style={styles.person}>
              <FormGroup>
                <FormTextRow
                  accessibilityLabel={t('expenseGroups.create.personNameNumbered', { number: index + 1 })}
                  editable={!pending}
                  error={touched ? personErrors[index]?.name : null}
                  label={t('expenseGroups.create.personName')}
                  maxLength={MEMBER_NAME_MAX}
                  onChangeText={(value) => updatePerson(person.id, { name: value })}
                  value={person.name}
                />
                <FormTextRow
                  accessibilityLabel={t('expenseGroups.create.personEmailNumbered', { number: index + 1 })}
                  autoCapitalize="none"
                  autoCorrect={false}
                  editable={!pending}
                  error={personErrors[index]?.email}
                  keyboardType="email-address"
                  label={t('expenseGroups.create.personEmail')}
                  onChangeText={(value) => updatePerson(person.id, { email: value })}
                  value={person.email}
                />
              </FormGroup>
              <Button
                accessibilityLabel={t('expenseGroups.create.removePerson', { name: person.name.trim() || String(index + 1) })}
                disabled={pending}
                icon="trash"
                label={t('expenseGroups.create.remove')}
                onPress={() => setPeople((current) => current.filter((line) => line.id !== person.id))}
                size="sm"
                variant="ghost"
              />
            </View>
          ))}
          <Button
            disabled={pending || atPeopleLimit}
            icon="plus"
            label={t('expenseGroups.addPerson')}
            onPress={() => { setPeople((current) => [...current, { id: nextId, name: '', email: '' }]); setNextId((id) => id + 1) }}
            size="sm"
            style={styles.hug}
            variant="secondary"
          />
        </View>

        {error ? <Text accessibilityRole="alert" tone="destructive" variant="meta">{error}</Text> : null}
      </FormScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  content: { padding: themeTokens.layout.screenPadding, paddingBottom: themeTokens.spacing[12], gap: themeTokens.spacing[6], ...paddedPageColumn },
  section: { gap: themeTokens.spacing[3] },
  person: { gap: themeTokens.spacing[1], alignItems: 'stretch' },
  hug: { alignSelf: 'flex-start' },
})
