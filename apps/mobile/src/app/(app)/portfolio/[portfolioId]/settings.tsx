import { WritersOnly } from '@/features/household/writers-only'
import { PortfolioSettingsRoute } from '@/features/portfolios/portfolio-settings-route'
export default function PortfolioSettingsPage() { return <WritersOnly elsewhere="/portfolio"><PortfolioSettingsRoute /></WritersOnly> }
