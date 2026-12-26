import { CookingPot, House, Navigation, type LucideIcon } from "lucide-react";

import { useTranslations } from "@/lib/reactTranslations";
import { usePreviewFormat } from "@/lib/usePreviewFormat";

import { PreviewBar, PreviewBarNote, PreviewCard, PreviewLead, PreviewRow, PreviewRows, type PreviewSize } from "./previewParts";

interface SampleCategory {
	nameKey: string;
	icon: LucideIcon;
	tile: string;
	spent: number;
	planned: number;
}

// Icons follow the app's seeded categories (`CategorySeeder`).
const SAMPLE_CATEGORIES: SampleCategory[] = [
	{ nameKey: "preview.categories.housing", icon: House, tile: "bg-chart-1/10 text-chart-1", spent: 1200, planned: 1500 },
	{ nameKey: "preview.categories.food", icon: CookingPot, tile: "bg-chart-2/10 text-chart-2", spent: 320, planned: 400 },
	{ nameKey: "preview.categories.transport", icon: Navigation, tile: "bg-chart-5/10 text-chart-5", spent: 85, planned: 150 },
];

/** The sample month is January (`preview.budgets.leftLine` names it), read on its 20th so a static build stays deterministic. */
const TODAY = 20;
const DAYS_IN_MONTH = 31;

/** Spent 1,605 of 2,050 planned: 445 left, which is what the three categories have left (300 + 80 + 65). */
const SPENT = SAMPLE_CATEGORIES.reduce((total, category) => total + category.spent, 0);
const PLANNED = SAMPLE_CATEGORIES.reduce((total, category) => total + category.planned, 0);

/** The app's budget month (`BudgetLead` and `BudgetTable` in `apps/web/components/budget`), as on a phone. */
export default function BudgetsPreview({ size = "compact" }: { size?: PreviewSize }) {
	const { t } = useTranslations();
	const fmt = usePreviewFormat();
	const share = (part: number, whole: number) => fmt.pct((part / whole) * 100, { decimals: 0 });
	const monthPassed = (TODAY / DAYS_IN_MONTH) * 100;

	return (
		<PreviewCard size={size} title={t("preview.budgets.title")}>
			<PreviewLead
				size={size}
				figure={fmt.money(PLANNED - SPENT)}
				stats={[
					{ label: t("preview.budgets.spent"), value: fmt.money(SPENT) },
					{ label: t("preview.budgets.planned"), value: fmt.money(PLANNED) },
				]}
			>
				{t("preview.budgets.leftLine", { days: DAYS_IN_MONTH - TODAY })}
			</PreviewLead>

			{/* The mark is where today falls in the month: spending short of it is slower than the calendar. */}
			<div className="relative mt-5 pt-8">
				<PreviewBar percent={(SPENT / PLANNED) * 100} />
				<div className="absolute -bottom-1 top-0" style={{ left: `${monthPassed}%` }}>
					<span
						className="absolute top-0 whitespace-nowrap rounded-sm bg-foreground px-2 py-0.5 text-xs font-medium text-background"
						style={{ transform: `translateX(-${monthPassed}%)` }}
					>
						{t("preview.budgets.today", { day: TODAY })}
					</span>
					<span aria-hidden="true" className="absolute bottom-0 top-6 w-px bg-foreground" />
				</div>
			</div>
			<PreviewBarNote
				className="mt-3"
				start={t("preview.budgets.planSpent", { share: share(SPENT, PLANNED) })}
				end={t("preview.budgets.monthPassed", { share: fmt.pct(monthPassed, { decimals: 0 }) })}
			/>

			<PreviewRows>
				{SAMPLE_CATEGORIES.map((category) => (
					<PreviewRow
						key={category.nameKey}
						icon={category.icon}
						tile={category.tile}
						name={t(category.nameKey)}
						note={t("preview.budgets.spentOf", {
							spent: fmt.money(category.spent),
							planned: fmt.money(category.planned),
						})}
						figure={fmt.money(category.planned - category.spent)}
						figureNote={t("preview.budgets.left")}
					>
						<div className="flex items-center gap-2">
							<PreviewBar percent={(category.spent / category.planned) * 100} className="flex-1" />
							<span className="min-w-10 text-right font-mono text-xs text-muted-foreground">
								{share(category.spent, category.planned)}
							</span>
						</div>
					</PreviewRow>
				))}
			</PreviewRows>
		</PreviewCard>
	);
}
