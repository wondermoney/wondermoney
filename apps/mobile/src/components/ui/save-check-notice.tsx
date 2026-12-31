import { useTranslation } from 'react-i18next'

import type { SaveCheck } from '@/lib/api/use-save-check'

import { Button } from './button'
import { Notice } from './notice'

/** What to do after a save that was never answered (`useSaveCheck`), and what the check found. */
export function SaveCheckNotice({ saveCheck: { check, status } }: Readonly<{ saveCheck: SaveCheck }>) {
  const { t } = useTranslation()
  if (status === 'none') return null
  const settled = status === 'found' || status === 'missing'
  // The words stay as they were while it checks; the button says that it is checking.
  const copy = status === 'checking' ? 'needed' : status
  return (
    <Notice
      action={settled ? undefined : (
        <Button label={t(`common.saveCheck.${status === 'checking' ? 'checking' : 'check'}`)} loading={status === 'checking'} onPress={() => void check()} size="sm" variant="secondary" />
      )}
      message={t(`common.saveCheck.${copy}.message`)}
      testID="save-check"
      title={t(`common.saveCheck.${copy}.title`)}
      tone={status === 'missing' ? 'default' : 'warning'}
    />
  )
}
