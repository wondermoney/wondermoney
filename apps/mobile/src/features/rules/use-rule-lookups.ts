import { useQuery } from '@tanstack/react-query'
import type { TFunction } from 'i18next'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { useProductRuntime } from '@/components/providers/product-runtime-provider'
import { canWriteAccount } from '@/features/accounts/account-access'
import { useAccounts } from '@/features/accounts/use-accounts'
import { mapCategories } from '@/features/categories/categories-view-model'
import { useCategories } from '@/features/categories/use-categories'
import { useTags } from '@/features/tags/use-tags'
import { settlementCurrenciesEndpoint, transactionTypesEndpoint } from '@/features/transactions/manual-transaction-contract'
import { formatManualTransactionType } from '@/features/transactions/manual-transaction-types'
import { categoryFilterOptions } from '@/features/transactions/transaction-filter-options'
import { settlementCurrenciesKey, transactionTypesKey } from '@/features/transactions/use-manual-transaction-metadata'
import { useFormatMoney } from '@/lib/formatters/money-display'

import { UNCATEGORIZED } from './rules-contract'
import type { ListField, RuleSummaryLookups } from './rules-view-model'

export type RuleOption = Readonly<{ value: string; label: string }>

/** A list the editor offers: `loaded` is false while it loads and after it failed (`onRetry`). */
export type RuleOptionList = Readonly<{ loaded: boolean; options: readonly RuleOption[]; onRetry?: () => void }>

export type RuleOptions = Readonly<Record<ListField | 'tags', RuleOptionList>>

/** What a name reads as while its list has not loaded: only a loaded list can tell that it is gone. */
const PENDING = '…'

const nameFrom = (names: ReadonlyMap<number, string>, loaded: boolean) => (key: number) => names.get(key) ?? (loaded ? undefined : PENDING)

/** The names of what the rules refer to by key, from lists other screens already keep. */
export function useRuleLookups(): RuleSummaryLookups {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const formatMoney = useFormatMoney()
  const { data: categories } = useCategories()
  const { data: accounts } = useAccounts()
  const { data: tags } = useTags()
  return useMemo(() => {
    const categoryNames = new Map((categories ? mapCategories(categories, t, locale) : [])
      .flatMap((category) => [category, ...category.children])
      .map((category) => [category.id, category.name]))
    const accountNames = new Map((accounts?.accounts ?? []).map((account) => [account.accountKey, account.accountName ?? t('accounts.unnamed')]))
    const tagNames = new Map((tags?.tags ?? []).map((tag) => [tag.tagKey, tag.name]))
    return {
      category: nameFrom(categoryNames, categories !== undefined),
      account: nameFrom(accountNames, accounts !== undefined),
      tag: nameFrom(tagNames, tags !== undefined),
      transactionType: (name) => formatManualTransactionType(t, name),
      amount: (value) => formatMoney(value, { locale, currency: null, minimumFractionDigits: 0, maximumFractionDigits: 4 }),
    }
  }, [accounts, categories, formatMoney, locale, t, tags])
}

type ListQuery = Readonly<{ isFetching: boolean; refetch: () => Promise<unknown> }>

const optionList = <Item>(query: ListQuery, items: readonly Item[] | undefined, toOption: (item: Item) => RuleOption): RuleOptionList => ({
  loaded: items !== undefined,
  options: items?.map(toOption) ?? [],
  ...(items === undefined && !query.isFetching ? { onRetry: () => { void query.refetch() } } : {}),
})

/** What the editor offers for a condition's list and for tags. `readOnlyAccounts` are left out unless a rule has them. */
export function useRuleOptions(): RuleOptions & Readonly<{ readOnlyAccounts: ReadonlySet<string> }> {
  const { runtime } = useProductRuntime()
  if (!runtime) throw new Error('useRuleOptions requires an authenticated runtime')
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const categories = useCategories()
  const accounts = useAccounts()
  const tags = useTags()
  const queryOptions = { retry: false, refetchOnReconnect: false, refetchOnWindowFocus: false } as const
  const types = useQuery({ queryKey: transactionTypesKey(runtime.epochId), queryFn: () => runtime.apiClient.read(transactionTypesEndpoint), ...queryOptions })
  const currencies = useQuery({ queryKey: settlementCurrenciesKey(runtime.epochId), queryFn: () => runtime.apiClient.read(settlementCurrenciesEndpoint), ...queryOptions })

  const categoryItems = categories.data ? categoryFilterOptions(mapCategories(categories.data, t, locale)) : undefined
  const category = optionList(categories, categoryItems, (item) => ({ value: String(item.id), label: item.label }))
  return {
    account: optionList(accounts, accounts.data?.accounts, (item) => ({ value: String(item.accountKey), label: item.accountName ?? t('accounts.unnamed') })),
    category: category.loaded ? { ...category, options: [{ value: UNCATEGORIZED, label: t('rules.uncategorized') }, ...category.options] } : category,
    transactionType: optionList(types, types.data?.transactionTypes, (item) => ({ value: item.name.toUpperCase(), label: formatManualTransactionType(t, item.name) })),
    currency: optionList(currencies, currencies.data?.currencies, (item) => ({ value: item.code, label: item.description ? `${item.code} (${item.description})` : item.code })),
    tags: optionList(tags, tags.data?.tags, (item) => ({ value: String(item.tagKey), label: item.name })),
    readOnlyAccounts: new Set((accounts.data?.accounts ?? []).filter((account) => !canWriteAccount(account)).map((account) => String(account.accountKey))),
  }
}

/** What a chosen value that its list does not have reads as: gone, or another member's account. */
export function missingLabel(field: ListField | 'tags', value: string, t: TFunction): string {
  if (field === 'account') return t('rules.summary.unavailable')
  if (field === 'transactionType') return formatManualTransactionType(t, value)
  return field === 'currency' ? value : t('rules.summary.unknown')
}
