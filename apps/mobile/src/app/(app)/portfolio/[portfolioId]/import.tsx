import { WritersOnly } from '@/features/household/writers-only'
import { PortfolioImportRoute } from '@/features/portfolios/portfolio-import-route'
export default function PortfolioImportPage() { return <WritersOnly elsewhere="/portfolio"><PortfolioImportRoute /></WritersOnly> }
