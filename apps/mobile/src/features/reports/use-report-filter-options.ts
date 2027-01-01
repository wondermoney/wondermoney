import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useAccounts } from '@/features/accounts/use-accounts'
import type { CategoriesResponse } from '@/features/categories/categories-contract'
import { useCategories } from '@/features/categories/use-categories'
import type { HouseholdMembersModel } from '@/features/household/member-attribution'
import { useHouseholdMembers } from '@/features/household/use-household-members'
import type { TagDto } from '@/features/tags/tags-contract'
import { useTags } from '@/features/tags/use-tags'

import { deriveAvailableCurrencies, mapAccountFilterOptions, mapCategoryFilterOptions, mapCategoryMarks, mapMerchantFilterOptions, type ReportCategoryMarks, type ReportFilterOption } from './report-filter-options'
import { useReportMerchants } from './use-report-merchants'
import type { ReportPickerSearch, ReportPickerStatus } from './report-multi-select-picker'

/** Filter option lists load independently. Merchants search on the server so the picker
 * can reach names beyond the first page. */
export type ReportFilterOptions = Readonly<{
  accounts: readonly ReportFilterOption[]
  categories: readonly ReportFilterOption[]
  /** The icons the reports' own rows show; absent until the categories load. */
  categoryMarks?: ReportCategoryMarks
  /** The household's categories with their subcategories; absent until they load. */
  categoryTree?: CategoriesResponse['categories']
  accountsLoad?: ReportPickerStatus
  categoriesLoad?: ReportPickerStatus
  merchants: readonly ReportFilterOption[]
  merchantSearch?: ReportPickerSearch
  /** The household's tags; absent until they load, or on a server too old to have any. */
  tags?: readonly TagDto[]
  currencies: readonly string[]
  /** The household, for the member filter; absent reads as one member (no filter shown). */
  members?: HouseholdMembersModel
}>

export function useReportFilterOptions(): ReportFilterOptions {
  const { t } = useTranslation()
  const accountsQuery = useAccounts()
  const categoriesQuery = useCategories()
  const [merchantTerm, setMerchantTerm] = useState('')
  // The filter sheet unmounts on dismissal. Keep selected labels beside its search state so
  // reopening can still show and remove a merchant outside the currently returned page.
  const [selectedMerchants, setSelectedMerchants] = useState<readonly ReportFilterOption[]>([])
  const merchantsQuery = useReportMerchants(merchantTerm)
  const tagsQuery = useTags()
  // The member filter shows only in a household of more than one.
  const members = useHouseholdMembers()

  const accounts = useMemo(
    () => mapAccountFilterOptions(accountsQuery.data?.accounts ?? [], t('reports.filters.unknownAccount')),
    [accountsQuery.data, t],
  )
  const categories = useMemo(
    () => (categoriesQuery.data ? mapCategoryFilterOptions(categoriesQuery.data, t) : []),
    [categoriesQuery.data, t],
  )
  const categoryMarks = useMemo(() => (categoriesQuery.data ? mapCategoryMarks(categoriesQuery.data) : undefined), [categoriesQuery.data])
  const merchants = useMemo(
    () => mapMerchantFilterOptions(merchantsQuery.data?.transactionMerchants ?? []),
    [merchantsQuery.data],
  )
  const currencies = useMemo(
    () => deriveAvailableCurrencies(accountsQuery.data?.accounts ?? []),
    [accountsQuery.data],
  )

  return {
    accounts, categories, categoryMarks, merchants, currencies, members,
    categoryTree: categoriesQuery.data?.categories,
    tags: tagsQuery.isSuccess ? tagsQuery.data?.tags : undefined,
    accountsLoad: {
      isLoading: !accountsQuery.data && (accountsQuery.isPending || accountsQuery.isFetching),
      isError: !accountsQuery.data && accountsQuery.isError,
      onRetry: () => { void accountsQuery.refetch() },
    },
    categoriesLoad: {
      isLoading: !categoriesQuery.data && (categoriesQuery.isPending || categoriesQuery.isFetching),
      isError: !categoriesQuery.data && categoriesQuery.isError,
      onRetry: () => { void categoriesQuery.refetch() },
    },
    merchantSearch: {
      value: merchantTerm,
      onChange: setMerchantTerm,
      selectedOptions: selectedMerchants,
      onSelectionChange: (selected) => {
        setSelectedMerchants((previous) => [...new Map([...previous, ...merchants].map((option) => [option.id, option])).values()].filter((option) => selected.includes(option.id)))
      },
      isLoading: merchantsQuery.isSearching,
      isError: !merchantsQuery.data && merchantsQuery.isError,
      onRetry: () => { void merchantsQuery.refetch() },
    },
  }
}
