import { WritersOnly } from '@/features/household/writers-only'
import { PortfolioCreateRoute } from '@/features/portfolios/portfolio-create-route'
export default function PortfolioCreatePage() { return <WritersOnly elsewhere="/portfolio"><PortfolioCreateRoute /></WritersOnly> }
