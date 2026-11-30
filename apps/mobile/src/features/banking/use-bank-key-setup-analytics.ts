import type { AnalyticsBankKeySetupEntry } from '@wondermoney/shared/analytics'
import { useCallback, useRef } from 'react'

import { captureAnalyticsEvent } from '@/lib/telemetry/analytics'

import type { EnableBankingSetupStepId } from './enable-banking-setup-view-model'

/**
 * The key setup's funnel on mobile, as the web wizard sends it (#698, #737): `bank_key_setup_started`
 * once per opening, with where it was opened from, then `bank_key_setup_step_viewed` once for each
 * step shown in that opening. An opening is one visit to the bank picker, so the hook lives on the
 * connect route. A re-render, or coming back to a step, sends nothing more.
 *
 * The returned function is called with the step shown, or `null` while the "sign in again" notice
 * stands in front of the steps: the setup has opened, but no step is shown yet. A household viewer's
 * read-only notice never calls it.
 */
export function useBankKeySetupAnalytics(entry: AnalyticsBankKeySetupEntry): (step: EnableBankingSetupStepId | null) => void {
  const tracked = useRef<{ started: boolean; steps: Set<EnableBankingSetupStepId> }>({ started: false, steps: new Set() })
  return useCallback((step: EnableBankingSetupStepId | null) => {
    if (!tracked.current.started) {
      tracked.current.started = true
      captureAnalyticsEvent('bank_key_setup_started', { entry })
    }
    if (step && !tracked.current.steps.has(step)) {
      tracked.current.steps.add(step)
      captureAnalyticsEvent('bank_key_setup_step_viewed', { step })
    }
  }, [entry])
}
