import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { Sheet } from '@/components/ui/sheet'
import { FormNotice, TextField } from '@/features/transactions/form-field'
import { useChangedSinceOpening, useDiscardOnClose } from '@/lib/navigation/discard-guard'
import { themeTokens } from '@/theme/tokens'

import { TagChip } from './tag-chip'
import { DEFAULT_TAG_COLOR, sameTagName, TAG_NAME_MAX_LENGTH, tagColorSchema, tagNameSchema, type TagDto } from './tags-contract'

/** What to save: for an existing tag, only what changed. */
export type TagDraft = Readonly<{ name?: string; color?: string }>

/**
 * A tag's name and colour, for a new tag or an existing one (web's `TagFields`), checked the way
 * the API checks them before anything is sent. Mount it only while open: what is typed is a draft
 * until Save. `onSave` answers the notice to show, or `null` once it is saved.
 */
export function TagFormSheet({ tag, tags, pending, onSave, onClose }: Readonly<{
  /** The tag to change; `null` for a new one. */
  tag: TagDto | null
  tags: readonly TagDto[]
  pending: boolean
  onSave: (draft: TagDraft) => Promise<string | null>
  onClose: () => void
}>) {
  const { t } = useTranslation()
  const [name, setName] = useState(tag?.name ?? '')
  const [color, setColor] = useState(tag?.color ?? DEFAULT_TAG_COLOR)
  const [invalid, setInvalid] = useState<'name' | 'color' | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const parsedName = tagNameSchema.safeParse(name)
  const parsedColor = tagColorSchema.safeParse(color)
  const refuse = (field: 'name' | 'color', message: string) => { setInvalid(field); setNotice(message) }
  const change = (set: (value: string) => void) => (value: string) => { set(value); setInvalid(null); setNotice(null) }
  const close = useDiscardOnClose({ dirty: useChangedSinceOpening([name, color]), busy: pending, onClose })

  const save = async () => {
    if (pending) return
    if (!parsedName.success) return refuse('name', t('tags.manage.nameRequired'))
    if (tags.some((other) => other.tagKey !== tag?.tagKey && sameTagName(other.name, name))) return refuse('name', t('tags.result.taken'))
    if (!parsedColor.success) return refuse('color', t('tags.manage.colorInvalid'))
    const draft: TagDraft = tag === null
      ? { name: parsedName.data, color: parsedColor.data }
      : {
          ...(parsedName.data === tag.name ? {} : { name: parsedName.data }),
          ...(parsedColor.data === tag.color ? {} : { color: parsedColor.data }),
        }
    if (Object.keys(draft).length === 0) return onClose()
    setInvalid(null)
    setNotice(await onSave(draft))
  }

  return (
    <Sheet
      closeLabel={t('tags.close')}
      footer={(
        <View style={styles.fields}>
          {notice ? <FormNotice tone="destructive">{notice}</FormNotice> : null}
          <Button block disabled={pending} label={pending ? t('tags.saving') : t(tag ? 'common.save' : 'tags.manage.add')} onPress={() => void save()} testID="tag-form-save" />
        </View>
      )}
      onClose={() => void close()}
      testID="tag-form"
      title={tag ? t('tags.manage.editNamed', { name: tag.name }) : t('tags.newTag')}
      visible
    >
      <View style={styles.fields}>
        <TextField
          editable={!pending}
          invalid={invalid === 'name'}
          label={t('tags.manage.name')}
          maxLength={TAG_NAME_MAX_LENGTH}
          onChangeText={change(setName)}
          testID="tag-form-name"
          value={name}
        />
        <TextField
          autoCapitalize="none"
          autoCorrect={false}
          editable={!pending}
          invalid={invalid === 'color'}
          label={t('tags.manage.color')}
          maxLength={7}
          onChangeText={change(setColor)}
          placeholder={DEFAULT_TAG_COLOR}
          testID="tag-form-color"
          value={color}
        />
        {/* The tag as rows show it. The fields above say the same, so a screen reader skips it. */}
        {parsedName.success && parsedColor.success ? (
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.preview}>
            <TagChip tag={{ name: parsedName.data, color: parsedColor.data }} />
          </View>
        ) : null}
      </View>
    </Sheet>
  )
}

const styles = StyleSheet.create({
  fields: { gap: themeTokens.spacing[4] },
  preview: { flexDirection: 'row' },
})
