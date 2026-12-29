import { useTranslation } from 'react-i18next'

import { Notice } from '@/components/ui/notice'
import { useTrackNudgeShown } from '@/lib/telemetry/use-track-nudge-shown'

export function MilestoneNotice({ milestone }: { milestone: 'first_budget' | 'goal_reached' }) {
  const { t } = useTranslation()
  useTrackNudgeShown(milestone)
  return <Notice message={t(`milestones.${milestone}`)} />
}
