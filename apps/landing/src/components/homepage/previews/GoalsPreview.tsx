import { Landmark, Target } from "lucide-react";

import { useTranslations } from "@/lib/reactTranslations";
import { usePreviewFormat } from "@/lib/usePreviewFormat";

import { PreviewBar, PreviewBarNote, PreviewCard, PreviewLead, PreviewRow, PreviewRows, type PreviewSize } from "./previewParts";

type SampleGoal = { nameKey: string } & (
	| { type: "saveUp"; available: number; target: number; assigned: number; needed: number; paused?: true }
	| { type: "debtPaydown"; owed: number; borrowed: number; payoff: Date }
);

/**
 * `needed` is what a goal missed at the start of the month (its target less what is available
 * now, plus what the month put in) over the months to its date: 4,000 over 8, 32,000 over 64
 * and 2,750 over 11. A paused goal needs nothing.
 */
const SAMPLE_GOALS: SampleGoal[] = [
	{ nameKey: "preview.goals.goal1", type: "saveUp", available: 1300, target: 5000, assigned: 300, needed: 500 },
	{ nameKey: "preview.goals.goal2", type: "saveUp", available: 18500, target: 50000, assigned: 500, needed: 500 },
	{
		nameKey: "preview.goals.goal3",
		type: "debtPaydown",
		owed: 3400,
		borrowed: 5000,
		// 150 a month at 15% a year clears 3,400 in 27 months, counted from January 2027.
		payoff: new Date(Date.UTC(2029, 3, 1)),
	},
	{ nameKey: "preview.goals.goal4", type: "saveUp", available: 0, target: 15000, assigned: 0, needed: 0, paused: true },
	{ nameKey: "preview.goals.goal5", type: "saveUp", available: 7500, target: 10000, assigned: 250, needed: 250 },
];

type Props = {
	size?: PreviewSize;
	/** Show only the first few sample goals (the homepage shows two); the totals are theirs. */
	limit?: number;
};

/** The app's goals page (`GoalsLead` and `GoalCard` in `apps/web/components/goals`), as on a phone. */
export default function GoalsPreview({ size = "compact", limit }: Props) {
	const { t } = useTranslations();
	const fmt = usePreviewFormat();
	const goals = SAMPLE_GOALS.slice(0, limit);
	const percentLabel = (value: number) => fmt.pct(value, { decimals: 0 });

	// A debt counts down, not up, so the app leaves it out of the totals.
	const saving = goals.filter((goal) => goal.type === "saveUp");
	const sum = (key: "available" | "target" | "assigned" | "needed") =>
		saving.reduce((total, goal) => total + goal[key], 0);
	const percent = (sum("available") / sum("target")) * 100;

	return (
		<PreviewCard size={size} title={t("preview.goals.title")}>
			<PreviewLead
				size={size}
				figure={fmt.money(sum("available"))}
				stats={[
					{ label: t("preview.goals.assignedThisMonth"), value: fmt.money(sum("assigned")) },
					{ label: t("preview.goals.neededThisMonth"), value: fmt.money(sum("needed")) },
				]}
			>
				{t("preview.goals.available")}
			</PreviewLead>

			<PreviewBar percent={percent} className="mt-5" />
			<PreviewBarNote
				start={percentLabel(percent)}
				end={
					<>
						{t("preview.goals.target")} <span className="font-mono">{fmt.money(sum("target"))}</span>
					</>
				}
			/>

			<PreviewRows>
				{goals.map((goal) => {
					const isDebt = goal.type === "debtPaydown";
					const progress = isDebt
						? ((goal.borrowed - goal.owed) / goal.borrowed) * 100
						: (goal.available / goal.target) * 100;
					return (
						<PreviewRow
							key={goal.nameKey}
							icon={isDebt ? Landmark : Target}
							name={t(goal.nameKey)}
							note={t(isDebt ? "preview.goals.typeDebtPaydown" : "preview.goals.typeSaveUp")}
							badge={!isDebt && goal.paused ? t("preview.goals.statusPaused") : undefined}
							figure={fmt.money(isDebt ? goal.owed : goal.available)}
							figureNote={t(isDebt ? "preview.goals.remaining" : "preview.goals.available")}
						>
							<PreviewBar percent={progress} />
							<PreviewBarNote
								className="mt-0"
								start={percentLabel(progress)}
								end={
									isDebt
										? `${t("preview.goals.payoffBy")} ${fmt.monthYear(goal.payoff)}`
										: t("preview.goals.ofTarget", { amount: fmt.money(goal.target) })
								}
							/>
						</PreviewRow>
					);
				})}
			</PreviewRows>
		</PreviewCard>
	);
}
