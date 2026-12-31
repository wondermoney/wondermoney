import { useRouter } from 'expo-router'
import { useTranslation } from 'react-i18next'
import { AccessibilityInfo } from 'react-native'

import { useHouseholdWriteAccess } from '@/features/household/use-write-access'

import { TagsScreen } from './tags-screen'
import { classifyTagManageFailure, toTagsState, useCreateTag, useDeleteTag, useEditTag, useTaggedTransactionCount, useTags, type TagManageFailure } from './use-tags'

export function TagsRoute() {
  const { t } = useTranslation()
  const router = useRouter()
  const query = useTags()
  const create = useCreateTag()
  const edit = useEditTag()
  const remove = useDeleteTag()
  const countTagged = useTaggedTransactionCount()
  const { access, refetch: refetchAccess } = useHouseholdWriteAccess()
  if (query.isAccessTransition) return null

  const describe = (failure: TagManageFailure, fallback: 'saveFailed' | 'deleteFailed') => {
    // The list on screen may be out of date: the tag is gone, its name is taken, or the write may have landed.
    if (failure === 'missing' || failure === 'taken' || failure === 'network') void query.refetch()
    if (failure === 'error') return t(`tags.manage.${fallback}`)
    if (failure === 'taken') return t('tags.result.taken')
    return t(`tags.manage.failures.${failure}`)
  }

  return (
    <TagsScreen
      onBack={() => { if (router.canGoBack()) router.back(); else router.replace('/more') }}
      onCount={(tag) => countTagged(tag.tagKey)}
      onDelete={async (tag) => {
        try {
          await remove.mutateAsync(tag.tagKey)
        } catch (error) {
          const failure = classifyTagManageFailure(error)
          const notice = describe(failure, 'deleteFailed')
          // Deleted meanwhile by someone else: gone, as asked.
          if (failure !== 'missing') return notice
        }
        AccessibilityInfo.announceForAccessibility(t('tags.manage.deleted'))
        return null
      }}
      onRefresh={() => { void query.refetch(); void refetchAccess() }}
      onSave={async (tag, { name, color }) => {
        try {
          if (tag) await edit.mutateAsync({ tagKey: tag.tagKey, name, color })
          else await create.mutateAsync({ name: name ?? '', color })
        } catch (error) {
          return describe(classifyTagManageFailure(error), 'saveFailed')
        }
        AccessibilityInfo.announceForAccessibility(t(tag ? 'tags.manage.updated' : 'tags.manage.created'))
        return null
      }}
      pending={create.isPending || edit.isPending || remove.isPending}
      readOnly={access !== 'allowed'}
      refreshing={query.isRefreshing}
      stale={query.isRefreshFailure}
      state={toTagsState(query)}
    />
  )
}
