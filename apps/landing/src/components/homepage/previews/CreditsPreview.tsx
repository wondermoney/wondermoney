import { Car, GraduationCap, House, UserRound, type LucideIcon } from "lucide-react";

import { useTranslations } from "@/lib/reactTranslations";
import { usePreviewFormat, type PreviewFormat } from "@/lib/usePreviewFormat";
import { cn } from "@/lib/utils";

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

function RepaidBar({ percent, className }: { percent: number; className?: string }) {
	return (
		<div className={cn("h-2 overflow-hidden rounded bg-border", className)}>
			<div className="h-full rounded bg-primary" style={{ width: `${percent}%` }} />
		</div>
	);
}

type Props = { size?: "compact" | "hero" };

/**
 * The app's loans page (`LoansLead` and `LoansTable` in `apps/web/components/loan`), with its
 * loans stacked as on a phone: the card is as narrow as one.
 */
export default function CreditsPreview({ size = "compact" }: Props) {
	const { locale, t } = useTranslations();
	const fmt = usePreviewFormat();
	const isHero = size === "hero";

	const borrowed = sum((loan) => loan.borrowed);
	const outstanding = sum((loan) => loan.outstanding);
	const percent = repaidPercent(borrowed, outstanding);
	const repaidLabel = (value: number) =>
		t("preview.credits.repaid", { percent: fmt.pct(value, { decimals: 0 }) });

	const stats = [
		{ labelKey: "preview.credits.monthlyRepayments", value: fmt.money(sum((loan) => loan.monthlyPayment)) },
		{ labelKey: "preview.credits.interestAndFees", value: fmt.money(INTEREST_THIS_MONTH) },
	];

	return (
		<div
			className={cn(
				"border border-border bg-card",
				isHero ? "rounded-3xl p-6 sm:p-8" : "rounded-2xl px-5 py-6",
			)}
		>
			<p className={cn("font-medium text-foreground", isHero ? "text-base" : "text-sm")}>
				{t("preview.credits.title")}
			</p>

			<p
				className={cn(
					"mt-4 font-mono font-medium leading-tight tracking-tight text-foreground",
					isHero ? "text-4xl sm:text-5xl" : "text-3xl",
				)}
			>
				{fmt.money(outstanding)}
			</p>
			<p className="mt-1 text-sm text-muted-foreground">{t("preview.credits.outstandingDebt")}</p>

			<dl className="mt-5 flex flex-wrap gap-x-8 gap-y-3">
				{stats.map((stat) => (
					<div key={stat.labelKey} className="min-w-0">
						<dt className="text-xs text-muted-foreground">{t(stat.labelKey)}</dt>
						<dd className="mt-1 font-mono text-base text-foreground">{stat.value}</dd>
					</div>
				))}
			</dl>

			<div className="mt-5">
				<RepaidBar percent={percent} />
				<div className="mt-2 flex flex-wrap justify-between gap-x-4 gap-y-1 text-xs text-muted-foreground">
					<span>{repaidLabel(percent)}</span>
					<span className="font-mono">
						{t("preview.credits.repaidOf", {
							repaid: fmt.money(borrowed - outstanding),
							borrowed: fmt.money(borrowed),
						})}
					</span>
				</div>
			</div>

			<ul className="mt-6 divide-y divide-border border-t border-border">
				{SAMPLE_LOANS.map((loan) => {
					const loanPercent = repaidPercent(loan.borrowed, loan.outstanding);
					const Icon = loan.icon;
					return (
						<li key={loan.nameKey} className="flex flex-col gap-2 py-3 last:pb-0">
							<div className="flex items-center gap-3">
								<span
									aria-hidden="true"
									className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"
								>
									<Icon className="size-4" />
								</span>
								<div className="min-w-0 flex-1">
									<p className="truncate text-sm font-medium text-foreground">{t(loan.nameKey)}</p>
									<p className="truncate text-xs text-muted-foreground">{t(loan.typeKey)}</p>
								</div>
								<p className="shrink-0 font-mono text-sm text-foreground">{fmt.money(loan.outstanding)}</p>
							</div>
							<div className="flex items-center gap-2">
								<RepaidBar percent={loanPercent} className="flex-1" />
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
						</li>
					);
				})}
			</ul>
		</div>
	);
}
