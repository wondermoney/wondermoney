import { recurringChargesEndpoint, recurringItemsEndpoint } from './recurring-contract'
import { recurringItemsKey } from './query-keys'
import { useRecurringResource } from './use-recurring-resource'

export const useRecurringItems = ({ refreshOnMount = false, includeChargeChanges = false } = {}) => useRecurringResource(
  includeChargeChanges ? recurringChargesEndpoint : recurringItemsEndpoint,
  (epoch) => includeChargeChanges ? [...recurringItemsKey(epoch), 'changes'] : recurringItemsKey(epoch),
  refreshOnMount,
)
