import { formatIsoDate } from '@/components/ui/date-field'

/** The earliest target date the API accepts: goals are dated in the future. */
export function tomorrow(): string {
  const now = new Date()
  return formatIsoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1))
}
