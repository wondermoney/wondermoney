import { Car, GraduationCap, House, UserRound, type LucideIcon } from "lucide-react";

import { useTranslations } from "@/lib/reactTranslations";
import { usePreviewFormat, type PreviewFormat } from "@/lib/usePreviewFormat";

import {
	PreviewBar,
	PreviewBarNote,
	PreviewCard,
	PreviewLead,
	PreviewRow,
	PreviewRows,
	type PreviewSize,
} from "./previewParts";

interface SampleLoan {
	nameKey: string;
	typeKey: string;
	icon: LucideIcon;
	borrowed: number;
	outstanding: number;
	monthlyPayment: number;
	/** Day of January its next payment is due, fixed so a static build stays deterministic. */
	nextPaymentDay: number;
}

const SAMPLE_LOANS: SampleLoan[] = [
	{
		nameKey: "preview.credits.loan1",
		typeKey: "preview.credits.type.mortgage",
		icon: House,
		borrowed: 185000,
		outstanding: 142500,
		monthlyPayment: 820,
		nextPaymentDay: 2,
	},
	{
		nameKey: "preview.credits.loan2",
		typeKey: "preview.credits.type.auto",
		icon: Car,
		borrowed: 17500,
		outstanding: 8200,
		monthlyPayment: 285,
		nextPaymentDay: 8,
	},
	{
		nameKey: "preview.credits.loan3",
		typeKey: "preview.credits.type.student",
		icon: GraduationCap,
		borrowed: 20000,
		outstanding: 12300,
		monthlyPayment: 142,
		nextPaymentDay: 15,
	},
	{
		nameKey: "preview.credits.loan4",
		typeKey: "preview.credits.type.personal",
		icon: UserRound,
		borrowed: 5000,
		outstanding: 1847,
		monthlyPayment: 165,
		nextPaymentDay: 20,
	},
];

/** The four loans' interest for one month, at 3.2%, 5.9%, 4.5% and 8.9% a year. */
const INTEREST_THIS_MONTH = 480;

const sum = (pick: (loan: SampleLoan) => number) =>
	SAMPLE_LOANS.reduce((total, loan) => total + pick(loan), 0);

const repaidPercent = (borrowed: number, outstanding: number) => ((borrowed - outstanding) / borrowed) * 100;

/** "2 Jan". Composed, because Intl's day-month pattern differs between Node and browsers. */
const dayMonth = (fmt: PreviewFormat, locale: string, day: number) =>
	`${day}${locale === "de" ? "." : ""} ${fmt.month(new Date(Date.UTC(2027, 0, day)))}`;

/**
 * The app's loans page (`LoansLead` and `LoansTable` in `apps/web/components/loan`), with its
 * loans stacked as on a phone: the card is as narrow as one.
 */
export default function CreditsPreview({ size = "compact" }: { size?: PreviewSize }) {
	const { locale, t } = useTranslations();
	const fmt = usePreviewFormat();

	const borrowed = sum((loan) => loan.borrowed);
	const outstanding = sum((loan) => loan.outstanding);
	const percent = repaidPercent(borrowed, outstanding);
	const repaidLabel = (value: number) =>
		t("preview.credits.repaid", { percent: fmt.pct(value, { decimals: 0 }) });

	const stats = [
		{ label: t("preview.credits.monthlyRepayments"), value: fmt.money(sum((loan) => loan.monthlyPayment)) },
		{ label: t("preview.credits.interestAndFees"), value: fmt.money(INTEREST_THIS_MONTH) },
	];

	return (
		<PreviewCard size={size} title={t("preview.credits.title")}>
			<PreviewLead size={size} figure={fmt.money(outstanding)} stats={stats}>
				{t("preview.credits.outstandingDebt")}
			</PreviewLead>

			<PreviewBar percent={percent} className="mt-5" />
			<PreviewBarNote
				start={repaidLabel(percent)}
				end={
					<span className="font-mono">
						{t("preview.credits.repaidOf", {
							repaid: fmt.money(borrowed - outstanding),
							borrowed: fmt.money(borrowed),
						})}
					</span>
				}
			/>

			<PreviewRows>
				{SAMPLE_LOANS.map((loan) => {
					const loanPercent = repaidPercent(loan.borrowed, loan.outstanding);
					return (
						<PreviewRow
							key={loan.nameKey}
							icon={loan.icon}
							name={t(loan.nameKey)}
							note={t(loan.typeKey)}
							figure={fmt.money(loan.outstanding)}
						>
							<div className="flex items-center gap-2">
								<PreviewBar percent={loanPercent} className="flex-1" />
								<span className="min-w-16 text-right text-xs text-muted-foreground">
									{repaidLabel(loanPercent)}
								</span>
							</div>
							<p className="flex justify-between gap-3 text-xs text-muted-foreground">
								<span>
									{t("preview.credits.nextPayment")} {dayMonth(fmt, locale, loan.nextPaymentDay)}
								</span>
								<span className="font-mono">{fmt.money(loan.monthlyPayment)}</span>
							</p>
						</PreviewRow>
					);
				})}
			</PreviewRows>
		</PreviewCard>
	);
}
