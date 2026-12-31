import { WritersOnly } from '@/features/household/writers-only'
import { PortfolioTransactionCreateRoute } from '@/features/portfolios/portfolio-transaction-create-route'
export default function PortfolioTransactionCreatePage() { return <WritersOnly elsewhere="/portfolio"><PortfolioTransactionCreateRoute /></WritersOnly> }
