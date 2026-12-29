import { recurringItemsEndpoint } from './recurring-contract'
import { recurringItemsKey } from './query-keys'
import { useRecurringResource } from './use-recurring-resource'

export const useRecurringItems = ({ refreshOnMount = false } = {}) => useRecurringResource(recurringItemsEndpoint, recurringItemsKey, refreshOnMount)
