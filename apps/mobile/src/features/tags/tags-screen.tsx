import { useNavigation } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert, RefreshControl, StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { Text } from '@/components/ui/text'
import { SettingsGroup, SettingsLoading, SettingsNotice, SettingsPage, SettingsSection } from '@/features/more/settings-ui'
import { themeTokens } from '@/theme/tokens'
import { usePalette } from '@/theme/use-palette'

import { TagDot } from './tag-chip'
import { TagFormSheet, type TagDraft } from './tag-form-sheet'
import type { TagsState } from './tag-picker-sheet'
import type { TagDto } from './tags-contract'

/**
 * Settings › Tags (web `components/settings/Tags.tsx`): the household's tags, each with its edit
 * and delete buttons. Web adds one in a form under the list; mobile adds one from the title action
 * and edits in a sheet. `readOnly` is a household viewer: the list, with nothing to change.
 */
export function TagsScreen({ state, stale = false, refreshing = false, readOnly = false, pending: writing = false, onBack, onRefresh, onSave, onCount, onDelete }: Readonly<{
  state: TagsState
  /** The list shown is an earlier one: refreshing it failed. */
  stale?: boolean
  refreshing?: boolean
  readOnly?: boolean
  pending?: boolean
  onBack: () => void
  onRefresh: () => void
  /** Create a tag (`tag` is null) or change one. Answers the notice to show, or `null` once saved. */
  onSave: (tag: TagDto | null, draft: TagDraft) => Promise<string | null>
  /** How many of the person's transactions have the tag, or `null` when that could not be read. */
  onCount: (tag: TagDto) => Promise<number | null>
  /** Delete a tag. Answers the notice to show, or `null` once it is gone. */
  onDelete: (tag: TagDto) => Promise<string | null>
}>) {
  const { t } = useTranslation()
  const palette = usePalette()
  const navigation = useNavigation()
  const [form, setForm] = useState<{ tag: TagDto | null } | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [counting, setCounting] = useState(false)
  const shown = useRef(true)
  useEffect(() => {
    shown.current = true
    return () => { shown.current = false }
  }, [])
  const pending = writing || counting
  const tags = state.status === 'loaded' ? state.tags : []

  const confirmDelete = async (tag: TagDto) => {
    setNotice(null)
    setCounting(true)
    const count = await onCount(tag)
    if (!shown.current) return
    setCounting(false)
    // Another screen opened meanwhile, and the question would appear over it.
    if (!navigation.isFocused()) return
    const message = [count === null ? null : t('tags.manage.deleteCount', { count }), t('tags.manage.deleteDescription')].filter(Boolean).join(' ')
    Alert.alert(t('tags.manage.deleteTitle', { name: tag.name }), message, [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('tags.manage.delete'), style: 'destructive', onPress: () => void onDelete(tag).then(setNotice) },
    ])
  }
  const open = (tag: TagDto | null) => { setNotice(null); setForm({ tag }) }

  return (
    <>
      <SettingsPage
        backLabel={t('preferences.back')}
        onBack={onBack}
        primaryAction={readOnly ? undefined : <Button disabled={state.status !== 'loaded' || pending} icon="plus" label={t('tags.manage.add')} onPress={() => open(null)} testID="tags-add" />}
        refreshControl={state.status === 'loaded' ? <RefreshControl onRefresh={onRefresh} refreshing={refreshing} tintColor={palette.primary} /> : undefined}
        section="tags"
      >
        <SettingsSection description={t('tags.manage.description')} first title={t('tags.title')}>
          {notice ? <SettingsNotice alert message={notice} tone="destructive" /> : null}
          {state.status === 'loading' ? <SettingsLoading label={t('tags.loading')} /> : null}
          {state.status === 'error' ? (
            <SettingsNotice
              action={state.onRetry ? <Button label={t('common.retry')} onPress={state.onRetry} size="sm" variant="outline" /> : undefined}
              alert
              message={t('tags.unavailable')}
            />
          ) : null}
          {state.status === 'loaded' && stale ? (
            <SettingsNotice
              action={<Button label={t('common.retry')} onPress={onRefresh} size="sm" variant="outline" />}
              alert
              message={t('tags.manage.stale')}
            />
          ) : null}
          {state.status === 'loaded' && tags.length === 0 ? (
            <Text tone="muted" variant="meta">{t(readOnly ? 'tags.manage.none' : 'tags.manage.empty')}</Text>
          ) : null}
          {tags.length > 0 ? (
            <SettingsGroup testID="tags-list">
              {tags.map((tag) => (
                <View key={tag.tagKey} style={styles.row} testID={`tag-row-${tag.tagKey}`}>
                  <TagDot color={tag.color} />
                  <Text style={styles.name} variant="metaStrong">{tag.name}</Text>
                  {readOnly ? null : (
                    <View style={styles.actions}>
                      <IconButton accessibilityLabel={t('tags.manage.editNamed', { name: tag.name })} disabled={pending} icon="pencil" onPress={() => open(tag)} />
                      <IconButton accessibilityLabel={t('tags.manage.deleteNamed', { name: tag.name })} disabled={pending} icon="trash" onPress={() => { void confirmDelete(tag) }} />
                    </View>
                  )}
                </View>
              ))}
            </SettingsGroup>
          ) : null}
        </SettingsSection>
      </SettingsPage>
      {form ? (
        <TagFormSheet
          onClose={() => setForm(null)}
          onSave={async (draft) => {
            const failure = await onSave(form.tag, draft)
            if (failure === null) setForm(null)
            return failure
          }}
          pending={pending}
          tag={form.tag}
          tags={tags}
        />
      ) : null}
    </>
  )
}

const styles = StyleSheet.create({
  row: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: themeTokens.spacing[3], paddingHorizontal: themeTokens.layout.screenPadding },
  name: { flex: 1, minWidth: 0, paddingVertical: themeTokens.spacing[2] },
  // The buttons' 44pt squares reach past their glyphs; pull them so the last glyph ends with the page's edge.
  actions: { flexDirection: 'row', marginRight: -themeTokens.spacing[3] },
})
