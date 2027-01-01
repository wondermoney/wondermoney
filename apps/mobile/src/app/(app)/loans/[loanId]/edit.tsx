import { WritersOnly } from '@/features/household/writers-only'
import { LoanEditRoute } from '@/features/loans/loan-edit-route'
export default function LoanEditPage() { return <WritersOnly elsewhere="/loans"><LoanEditRoute /></WritersOnly> }
