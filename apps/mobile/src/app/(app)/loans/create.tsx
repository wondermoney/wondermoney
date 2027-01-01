import { WritersOnly } from '@/features/household/writers-only'
import { LoanCreateRoute } from '@/features/loans/loan-create-route'
export default function LoanCreatePage() { return <WritersOnly elsewhere="/loans"><LoanCreateRoute /></WritersOnly> }
