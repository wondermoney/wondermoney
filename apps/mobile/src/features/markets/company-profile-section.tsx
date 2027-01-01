import { useTranslation } from 'react-i18next'
import { View } from 'react-native'

import { Section } from '@/components/ui/section'
import { Text } from '@/components/ui/text'
import { formatNumber } from '@/lib/formatters/number-format'

import type { CompanyInformationDto } from './markets-contract'
import { type Palette, ReadOnlyField } from './markets-screen-parts'

/** What the company does, as web's: shown only when the server has something to say about it. */
export function CompanyProfileSection({ company, palette }: { company: CompanyInformationDto | null; palette: Palette }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  if (!company) return null
  const facts = [
    { label: t('screener.sectorLabel'), value: company.sector },
    { label: t('screener.industryLabel'), value: company.industry },
    { label: t('assetDetail.company.employees'), value: company.employees === null ? null : formatNumber(company.employees, locale) },
    { label: t('assetDetail.company.website'), value: company.website?.replace(/^https?:\/\/(www\.)?|\/$/g, '') },
  ].filter((fact): fact is { label: string; value: string } => Boolean(fact.value))
  if (!company.description && facts.length === 0) return null
  return (
    <Section title={t('assetDetail.company.heading')} variant="open">
      {/* The provider writes it in English, whatever the app's language. */}
      {company.description ? <Text accessibilityLanguage="en" variant="body">{company.description}</Text> : null}
      {facts.length > 0 ? (
        <View>
          {facts.map(({ label, value }, index) => <ReadOnlyField key={label} label={label} palette={palette} separated={index > 0} value={value} />)}
        </View>
      ) : null}
    </Section>
  )
}
