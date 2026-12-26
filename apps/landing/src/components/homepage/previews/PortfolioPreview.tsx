import BrandLogo from "@/components/shared/BrandLogo";
import { useTranslations } from "@/lib/reactTranslations";
import { usePreviewFormat } from "@/lib/usePreviewFormat";
import { cn } from "@/lib/utils";

import { PreviewCard, PreviewLead, PreviewRows, type PreviewSize } from "./previewParts";

/** Made-up positions, largest first, one of them at a loss: an example, not what these securities did. */
const SAMPLE_HOLDINGS = [
	{ ticker: "VWCE", name: "FTSE All-World", value: 11000, cost: 10000, color: "bg-chart-1" },
	{ ticker: "AAPL", name: "Apple Inc.", value: 8000, cost: 7600, color: "bg-chart-2" },
	{ ticker: "MSFT", name: "Microsoft", value: 5000, cost: 5200, color: "bg-chart-3" },
];

/**
 * Worth 24,000 for 22,800 paid: 1,200 not sold yet (1,000 + 400 - 200). Earlier sales made 300
 * on 2,200 paid, so the gain is 1,500 on 25,000, or 6.0%: the app counts what was sold too.
 */
const VALUE = SAMPLE_HOLDINGS.reduce((total, holding) => total + holding.value, 0);
const COST = SAMPLE_HOLDINGS.reduce((total, holding) => total + holding.cost, 0);
const UNREALIZED = VALUE - COST;
const REALIZED = 300;
const COST_OF_SOLD = 2200;
const GAIN = UNREALIZED + REALIZED;

const gainColor = (value: number) => (value < 0 ? "text-destructive-text" : "text-success-text");

/**
 * The app's portfolio page (`PortfolioDashboardSummary` and `PortfolioPositions` in
 * `apps/web/components/portfolio`), its table with the columns a phone shows.
 */
export default function PortfolioPreview({ size = "compact" }: { size?: PreviewSize }) {
	const { t } = useTranslations();
	const fmt = usePreviewFormat();
	const signedMoney = (value: number) => fmt.money(value, { sign: "always" });
	const signedPercent = (value: number) => fmt.pct(value, { decimals: 1, sign: "always" });

	return (
		<PreviewCard size={size} title={t("preview.portfolio.title")}>
			<PreviewLead
				size={size}
				figure={fmt.money(VALUE)}
				stats={[
					{ label: t("preview.portfolio.unrealized"), value: signedMoney(UNREALIZED) },
					{ label: t("preview.portfolio.realized"), value: signedMoney(REALIZED) },
				]}
			>
				<span className={cn("font-mono", gainColor(GAIN))}>
					{signedMoney(GAIN)} {signedPercent((GAIN / (COST + COST_OF_SOLD)) * 100)}
				</span>{" "}
				{t("preview.portfolio.sinceInvested")}
			</PreviewLead>

			<p className="mt-6 text-sm font-medium text-foreground">{t("preview.portfolio.holdings")}</p>
			<div
				role="img"
				aria-label={SAMPLE_HOLDINGS.map(
					(holding) => `${holding.ticker} ${fmt.pct((holding.value / VALUE) * 100)}`,
				).join(", ")}
				className="mt-3 flex h-4 gap-0.5 overflow-hidden rounded-sm"
			>
				{SAMPLE_HOLDINGS.map((holding) => (
					<span
						key={holding.ticker}
						className={holding.color}
						style={{ flexGrow: holding.value, flexBasis: 0 }}
					/>
				))}
			</div>

			<div className="mt-4 flex gap-2 text-xs text-muted-foreground">
				<span className="flex-1">{t("preview.portfolio.asset")}</span>
				<span>{t("preview.portfolio.gainLoss")}</span>
				<span className="w-18 text-right">{t("preview.portfolio.value")}</span>
			</div>
			<PreviewRows className="mt-2">
				{SAMPLE_HOLDINGS.map((holding) => {
					const gain = holding.value - holding.cost;
					return (
						<li key={holding.ticker} className="flex items-center gap-2 py-3">
							<span aria-hidden="true" className={cn("size-3 shrink-0 rounded-sm", holding.color)} />
							<BrandLogo name={holding.ticker} className="size-7" />
							<div className="min-w-0 flex-1">
								<p className="text-sm font-medium text-foreground">{holding.ticker}</p>
								<p className="truncate text-xs text-muted-foreground">{holding.name}</p>
							</div>
							<div className={cn("shrink-0 text-right font-mono", gainColor(gain))}>
								<p className="text-sm">{signedMoney(gain)}</p>
								<p className="text-xs">{signedPercent((gain / holding.cost) * 100)}</p>
							</div>
							<p className="w-18 shrink-0 text-right font-mono text-sm text-foreground">
								{fmt.money(holding.value)}
							</p>
						</li>
					);
				})}
			</PreviewRows>
			<p className="border-t border-border pt-3 text-xs text-muted-foreground">{t("preview.portfolio.example")}</p>
		</PreviewCard>
	);
}
