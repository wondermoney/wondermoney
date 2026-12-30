import { useTranslation } from 'react-i18next'

import { Notice } from '@/components/ui/notice'
import { useTrackNudgeShown } from '@/lib/telemetry/use-track-nudge-shown'

export function MilestoneNotice({ milestone, children }: {
  milestone: 'first_budget' | 'goal_reached'
  children?: (message: string) => React.ReactNode
}) {
  const { t } = useTranslation()
  useTrackNudgeShown(milestone)
  const message = t(`milestones.${milestone}`)
  return children ? children(message) : <Notice message={message} />
}
