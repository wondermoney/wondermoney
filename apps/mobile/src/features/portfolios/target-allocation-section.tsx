import { allocationDriftStatus, allocationGuidance, type AllocationDriftStatus } from '@wondermoney/shared/portfolio-figures'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/ui/button'
import { List, ListRow } from '@/components/ui/list-row'
import { Notice } from '@/components/ui/notice'
import { Section } from '@/components/ui/section'
import { Text } from '@/components/ui/text'
import { themeTokens } from '@/theme/tokens'

import { points, SectionStatus, signedPoints } from './portfolio-sections'
import { PORTFOLIO_TARGET_ASSET_CLASS_I18N_KEYS, type PortfolioAllocationDto, type PortfolioTargetAssetClass } from './portfolios-contract'
import type { PortfolioResourceState } from './use-portfolio-resource'

const DRIFT_TONE = { near: 'warning', 'on-target': 'success', overweight: 'destructive', underweight: 'destructive' } as const satisfies Record<AllocationDriftStatus, string>
const DRIFT_WORD = { near: 'drift', 'on-target': 'onTarget', overweight: 'overweight', underweight: 'underweight' } as const satisfies Record<AllocationDriftStatus, string>

/**
 * Web's target allocation: each asset class with its share now, its target and the drift between
 * them, all worked out by the API, and which classes money added later would bring nearer theirs.
 * That is a fact in the reader's language, never advice. The targets need not add up to 100%. A portfolio without any
 * offers to set them, to whoever can (`onEdit`), once there is something held to compare.
 */
export function TargetAllocationSection({ hasTarget, allocation, locale, onEdit }: { hasTarget: boolean; allocation: PortfolioResourceState<PortfolioAllocationDto>; locale: string; onEdit?: () => void }) {
  const { t } = useTranslation()
  const data = allocation.status === 'loaded' ? allocation.data : null
  const guidance = allocationGuidance(data?.driftRows ?? [])
  const unclassified = data?.unclassifiedHoldings ?? []
  const offer = !hasTarget && onEdit !== undefined && (data?.byAssetClass.length ?? 0) > 0
  if (!hasTarget && !offer && unclassified.length === 0) return null
  const className = (name: string) => {
    if (name === 'Unclassified') return t('portfolioSections.target.unclassified')
    const key = PORTFOLIO_TARGET_ASSET_CLASS_I18N_KEYS[name as PortfolioTargetAssetClass]
    return key ? t(`portfolioSettings.allocation.classes.${key}`) : name
  }
  return (
    <View style={styles.group}>
      {unclassified.length > 0 ? (
        <Notice message={`${t('portfolioSections.target.unclassifiedDescription')}\n${unclassified.map(({ name }) => `• ${name}`).join('\n')}`} testID="portfolio-unclassified" title={t('portfolioSections.target.unclassifiedTitle')} />
      ) : null}
      {offer ? (
        <Section title={t('portfolioSettings.allocation.heading')} variant="open" testID="portfolio-target-offer">
          <Text tone="muted" variant="meta">{t('portfolioSections.target.setDescription')}</Text>
          <Button label={t('portfolioSections.target.set')} onPress={onEdit} style={styles.hug} variant="secondary" />
        </Section>
      ) : null}
      {hasTarget ? (
        <Section
          action={onEdit ? <Button accessibilityLabel={t('portfolioSections.target.editLabel')} label={t('portfolioSections.target.edit')} onPress={onEdit} size="sm" testID="portfolio-target-edit" variant="outline" /> : undefined}
          testID="portfolio-target"
          title={t('portfolioSettings.allocation.heading')}
          variant="open"
        >
          <SectionStatus state={allocation}>
            {() => (
              <>
                <List divided>
                  {(data?.driftRows ?? []).map((row) => {
                    const status = allocationDriftStatus(row.driftPts)
                    const name = className(row.assetClass)
                    const drift = signedPoints(row.driftPts, locale)
                    const word = t(`portfolioSections.target.${DRIFT_WORD[status]}`)
                    const shares = t('portfolioSections.target.currentAndTarget', { current: points(row.currentPct, locale), target: points(row.targetPct, locale) })
                    return (
                      <ListRow
                        accessibilityLabel={[name, shares, `${t('portfolioSections.target.drift')} ${drift}`, status === 'near' ? null : word].filter(Boolean).join(', ')}
                        density="comfortable"
                        figure={<Text align="right" tone={DRIFT_TONE[status]} variant="amountBase">{drift}</Text>}
                        figureMeta={<Text align="right" tone="muted" variant="label">{word}</Text>}
                        key={row.assetClass}
                        meta={[shares]}
                        wrapMeta
                        testID="portfolio-target-row"
                        title={name}
                      />
                    )
                  })}
                </List>
                {guidance ? (
                  <View style={styles.guidance}>
                    <Text variant="meta">
                      {guidance.kind === 'one'
                        ? t('portfolioSections.target.guidance.one', { first: className(guidance.assetClass) })
                        : guidance.kind === 'two'
                          ? t('portfolioSections.target.guidance.two', { first: className(guidance.first), second: className(guidance.second) })
                          : t('portfolioSections.target.guidance.several')}
                    </Text>
                    <Text tone="muted" variant="label">{t('portfolioSections.target.disclaimer')}</Text>
                  </View>
                ) : null}
              </>
            )}
          </SectionStatus>
        </Section>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  group: { gap: themeTokens.layout.pageGap },
  guidance: { gap: themeTokens.spacing[1] },
  hug: { alignSelf: 'flex-start' },
})
