import * as DocumentPicker from 'expo-document-picker'
import { type Href, useLocalSearchParams, useRouter } from 'expo-router'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useColorScheme } from 'react-native'

import { useDiscardBefore, useDiscardGuard, useReportDirty } from '@/lib/navigation/discard-guard'
import { themeTokens } from '@/theme/tokens'

import { groupsNeedingReview } from './portfolio-import-asset-review-view-model'
import { PortfolioFailure } from './portfolio-screen-parts'
import { PortfolioImportScreen } from './portfolio-import-screen'
import { parsePortfolioId } from './portfolios-contract'
import { usePortfolioImport, usePortfolioImportExistingAssets } from './use-portfolio-import'

const IMPORT_MIME_TYPES = ['text/csv', 'text/comma-separated-values', 'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']
const BLOCKING_PHASES = new Set(['uploading', 'parsing', 'mapping', 'confirming'])

export function PortfolioImportRoute() {
  const params = useLocalSearchParams<{ portfolioId?: string | string[] }>()
  const portfolioId = parsePortfolioId(params.portfolioId)
  const router = useRouter()
  const { t } = useTranslation()
  const palette = themeTokens.colors[useColorScheme() === 'dark' ? 'dark' : 'light']
  const picking = useRef(false)
  const importState = usePortfolioImport(portfolioId ?? 1)
  const reviewing = portfolioId !== null && importState.state.phase === 'review' && groupsNeedingReview(importState.state.preview.assetGroups).length > 0
  const existingAssets = usePortfolioImportExistingAssets(portfolioId ?? 1, reviewing)

  const guard = useDiscardGuard({ busy: BLOCKING_PHASES.has(importState.state.phase) || importState.resolvingAssetGroups })
  const [choosing, setChoosing] = useState(false)
  // Assets chosen by hand go with an import that is not confirmed: the app cannot open it again.
  // Columns don't: once sent, the server reads the next file like this one with them.
  const [chosen, setChosen] = useState(false)
  const unfinished = choosing || (chosen && importState.state.phase === 'review')
  useReportDirty(unfinished, guard.setDirty)
  const discardBefore = useDiscardBefore({ dirty: unfinished })

  const back = () => {
    if (portfolioId === null) { router.replace('/portfolio' as Href); return }
    router.replace({ pathname: '/portfolio/[portfolioId]', params: { portfolioId: String(portfolioId) } } as Href)
  }

  if (portfolioId === null) {
    return (
      <PortfolioFailure
        title={t('portfolioImport.states.invalidIdTitle')}
        message={t('portfolioImport.states.invalidIdMessage')}
        retryLabel={t('common.retry')}
        signOutLabel={t('common.signOut')}
        backLabel={t('portfolioImport.back')}
        onRetry={async () => back()}
        onSignOut={async () => undefined}
        onBack={back}
        canRetry={false}
        palette={palette}
      />
    )
  }

  const pickFile = async () => {
    if (picking.current) return
    picking.current = true
    let result: DocumentPicker.DocumentPickerResult
    try {
      result = await DocumentPicker.getDocumentAsync({ type: IMPORT_MIME_TYPES })
    } catch {
      importState.pickerFailed()
      return
    } finally {
      picking.current = false
    }
    if (result.canceled) return
    const picked = result.assets[0]
    if (!picked) return importState.pickerFailed()
    await importState.start({ uri: picked.uri, name: picked.name, size: picked.size })
  }

  return (
    <PortfolioImportScreen
      state={importState.state}
      onPickFile={pickFile}
      onConfirm={importState.confirm}
      onReset={() => void discardBefore(() => {
        setChosen(false)
        importState.reset()
      })}
      onRetryPreview={importState.retryPreview}
      onSubmitColumns={importState.submitColumns}
      onRetryMatch={importState.retryMatch}
      onBack={() => void guard.leave(back)}
      onDirtyChange={setChoosing}
      onResolveAssetGroups={(decisions) => {
        if (choosing) setChosen(true)
        return importState.resolveAssetGroups(decisions)
      }}
      resolvingAssetGroups={importState.resolvingAssetGroups}
      existingAssets={existingAssets}
      palette={palette}
    />
  )
}
