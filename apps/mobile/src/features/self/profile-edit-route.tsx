import { type Href, useRouter } from 'expo-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useColorScheme } from 'react-native'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { ApiError } from '@/lib/api/errors'
import { useDiscardGuard } from '@/lib/navigation/discard-guard'
import { themeTokens } from '@/theme/tokens'

import { ProfileEditScreen } from './profile-edit-screen'
import type { ProfileNamePayload } from './profile-update-contract'
import { SelfFailure, SelfLoading } from './self-screen-parts'
import { classifyProfileUpdateFailure, useUpdateProfile, type ProfileUpdateFailure } from './use-update-profile'
import { useProfile } from './use-self-resource'

export function ProfileEditRoute() {
  const query = useProfile()
  const { signOut } = useProductRuntime()
  const mutation = useUpdateProfile()
  const router = useRouter()
  const { t } = useTranslation()
  const palette = themeTokens.colors[useColorScheme() === 'dark' ? 'dark' : 'light']
  const [failure, setFailure] = useState<ProfileUpdateFailure | null>(null)

  const guard = useDiscardGuard({ busy: mutation.isPending })

  const goToProfile = () => {
    if (router.canGoBack()) router.back()
    else router.replace('/settings/profile' as unknown as Href)
  }

  if (query.isAccessTransition) return null
  if (query.isLoading) {
    return <SelfLoading label={t('profileEdit.loading')} backLabel={t('common.back')} onBack={goToProfile} palette={palette} />
  }
  if (!query.data) {
    const notFound = query.isNotFound
    const invalid = query.error instanceof ApiError && query.error.code === 'invalid-response'
    return (
      <SelfFailure
        title={t(notFound ? 'profile.notFoundTitle' : invalid ? 'profile.invalidTitle' : 'profile.errorTitle')}
        message={t(notFound ? 'profile.notFoundMessage' : invalid ? 'profile.invalidMessage' : 'profile.errorMessage')}
        backLabel={t('common.back')}
        retryLabel={t('common.retry')}
        signOutLabel={t('common.signOut')}
        onBack={goToProfile}
        onRetry={async () => { await query.refetch() }}
        onLogout={signOut}
        palette={palette}
        retryable={!notFound}
      />
    )
  }

  return (
    <ProfileEditScreen
      initialFirstName={query.data.profile.firstName ?? ''}
      initialLastName={query.data.profile.lastName ?? ''}
      pending={mutation.isPending}
      failure={failure}
      onCancel={() => void guard.leave(goToProfile)}
      onDirtyChange={guard.setDirty}
      onSubmit={async (payload: ProfileNamePayload) => {
        setFailure(null)
        try {
          await mutation.mutateAsync(payload)
          guard.release()
          goToProfile()
        } catch (error) {
          setFailure(classifyProfileUpdateFailure(error))
        }
      }}
    />
  )
}
