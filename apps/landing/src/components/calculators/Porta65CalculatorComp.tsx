import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, CircleHelp, X } from "lucide-react";
import CalculatorInput from "./CalculatorInput";
import CalculatorLayout from "./CalculatorLayout";
import CalculatorNextSteps from "./CalculatorNextSteps";
import CalculatorResult from "./CalculatorResult";
import ResultSaveCard from "./ResultSaveCard";
import { FieldMessage } from "@/components/ui/fieldMessage";
import { SelectField } from "@/components/ui/selectField";
import {
	PORTA65_EXAMPLE,
	PORTA65_INPUT_LIMITS,
	PORTA65_LIMITS,
	PORTA65_MUNICIPALITIES,
	PORTA65_TYPOLOGIES,
	computePorta65,
	type Porta65ConditionStatus,
	type Porta65Field,
	type Porta65Input,
	PORTA65_YEARS,
	referenceRentUpdateBp,
	type Porta65Year,
} from "@/lib/calculators/porta65";
import { RMMG_CENTS } from "@/lib/calculators/data/minimumWage";
import { PORTA65_REFERENCE_RENTS_SOURCE } from "@/lib/calculators/data/porta65ReferenceRents";
import { buildPorta65BudgetHandoff } from "@/lib/calculatorHandoff";
import { getPageType, pushGtmEvent } from "@/lib/gtm";
import type { Lang } from "@/lib/i18nLocale";
import { formatMoney, formatNumber, formatPercent } from "@/lib/numberFormat";
import { ReactTranslationsProvider, useTranslations } from "@/lib/reactTranslations";

const k = (key: string) => `tools.porta65.${key}`;

export default function Porta65CalculatorComp({ locale }: { locale: Lang }) {
	return (
		<ReactTranslationsProvider locale={locale}>
			<Porta65Calculator />
		</ReactTranslationsProvider>
	);
}

/** The mark and colour of one condition's status: colour is never the only cue. */
const STATUS_STYLE: Record<Porta65ConditionStatus, { Icon: typeof Check; className: string }> = {
	met: { Icon: Check, className: "text-success-text" },
	unmet: { Icon: X, className: "text-destructive-text" },
	warning: { Icon: AlertTriangle, className: "text-warning-text" },
	check: { Icon: CircleHelp, className: "text-muted-foreground" },
};

/** The municipality list with the manual entry at the top of the alphabetical order. */
const MANUAL = "";

function Porta65Calculator() {
	const { t, locale } = useTranslations();
	const [input, setInput] = useState<Porta65Input>(PORTA65_EXAMPLE);
	const used = useRef(false);
	const calculation = computePorta65(input);
	const valid = calculation.ok;
	const errors = calculation.ok ? {} : calculation.errors;
	const result = calculation.ok ? calculation.result : null;

	useEffect(() => {
		if (input === PORTA65_EXAMPLE || !valid || used.current) return;
		used.current = true;
		// Metadata only: never the income, the ages, the rent or the result.
		pushGtmEvent({ event: "tool_used", tool: "porta65", page_type: getPageType() });
	}, [input, valid]);

	const update = <Key extends keyof Porta65Input>(key: Key, value: Porta65Input[Key]) =>
		setInput((current) => ({ ...current, [key]: value }));
	const setOtherAge = (index: number, value: number) =>
		setInput((current) => ({
			...current,
			otherAges: current.otherAges.map((age, position) => (position === index ? value : age)),
		}));
	const addPerson = () => setInput((current) => ({ ...current, otherAges: [...current.otherAges, 18] }));
	const removePerson = (index: number) =>
		setInput((current) => ({
			...current,
			otherAges: current.otherAges.filter((_, position) => position !== index),
		}));

	const act = locale === "pt" ? PORTA65_REFERENCE_RENTS_SOURCE.act : PORTA65_REFERENCE_RENTS_SOURCE.actNumber;
	const money = (cents: number, decimals = 2) => formatMoney(locale, cents / 100, { decimals });
	const percent = (basisPoints: number, decimals = 1) =>
		formatPercent(locale, basisPoints / 100, { decimals });
	const err = (field: Porta65Field, params: Record<string, string> = {}) =>
		errors[field] ? t(k(`errors.${errors[field]}`), params) : undefined;
	const typologyLabel = (typology: number) => t(k(`typologies.t${typology}`));
	const municipality = input.municipality ?? t(k("municipalities.manual"));

	// The figures and words the result panel and the conditions' lines share.
	const values: Record<string, string> = result
		? {
				municipality,
				typology: typologyLabel(result.typology),
				maxTypology: typologyLabel(result.maxTypology),
				rent: money(result.rentCents),
				referenceRent: money(result.referenceRentCents),
				subsidyBase: money(result.subsidyBaseCents),
				subsidy: money(result.subsidyCents ?? 0),
				outOfPocket: money(result.outOfPocketCents),
				income: money(result.monthlyIncomeCents),
				correctedIncome: money(result.correctedIncomeCents),
				scale: formatNumber(locale, result.scale, 2),
				effortRate: result.effortRateBp === null ? "—" : percent(result.effortRateBp),
				effortLimit: percent(result.effortRateLimitBp, 0),
				effortLimitAmount: money(result.effortLimitCents),
				incomeRmmgLimit: money(result.incomeLimitRmmgCents),
				incomeReferenceLimit: money(result.incomeLimitReferenceCents),
				rmmgMultiple: String(PORTA65_LIMITS.incomeRmmgMultiple),
				referenceMultiple: String(PORTA65_LIMITS.incomeReferenceMultiple),
				rmmg: money(RMMG_CENTS[input.year]),
				monthsPerApplication: String(PORTA65_LIMITS.monthsPerApplication),
				maxMonths: String(PORTA65_LIMITS.maxMonths),
				score: formatNumber(locale, result.score.totalPoints, 1),
				percentage: percent(result.percentageBp, 0),
				band: t(k(`bands.${result.band}`)),
				minAge: String(PORTA65_LIMITS.minAge),
				maxAge: String(PORTA65_LIMITS.maxAge),
				coupleMaxAge: String(PORTA65_LIMITS.coupleMaxAge),
				members: String(result.household.members),
				year: String(input.year),
				date: new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(new Date(PORTA65_REFERENCE_RENTS_SOURCE.readOn)),
				act,
				update: percent(referenceRentUpdateBp(input.year), 2),
			}
		: {};

	return (
		<CalculatorLayout>
			<div className="space-y-6 rounded-card border border-border bg-background p-6 lg:sticky lg:top-24 lg:max-h-[calc(100vh-8rem)] lg:overflow-y-auto">
				<SelectField
					id="porta65-year"
					label={t(k("fields.year"))}
					value={String(input.year)}
					options={PORTA65_YEARS.map((value) => ({ value: String(value), label: String(value) }))}
					onChange={(value) => update("year", Number(value) as Porta65Year)}
					help={t(k("help.year"))}
				/>
				<fieldset className="space-y-4">
					<legend className="mb-1 text-lg font-semibold text-foreground">{t(k("household.title"))}</legend>
					<CalculatorInput
						id="porta65-applicantAge"
						label={t(k("fields.applicantAge"))}
						value={input.applicantAge}
						onChange={(value) => update("applicantAge", value)}
						min={1}
						max={PORTA65_INPUT_LIMITS.age}
						step={1}
						suffix={t(k("years"))}
						helpText={t(k("help.applicantAge"))}
						error={err("applicantAge", { max: String(PORTA65_INPUT_LIMITS.age) })}
					/>
					<ul className="space-y-4">
						{input.otherAges.map((age, index) => (
							<li key={index} className="space-y-1.5">
								<CalculatorInput
									id={`porta65-otherAge-${index}`}
									label={t(k("household.person"), { index: String(index + 1) })}
									value={age}
									onChange={(value) => setOtherAge(index, value)}
									min={0}
									max={PORTA65_INPUT_LIMITS.age}
									step={1}
									suffix={t(k("years"))}
									error={err("otherAges", { max: String(PORTA65_INPUT_LIMITS.age) })}
								/>
								<div className="flex flex-wrap items-center justify-between gap-2">
									<FieldMessage>
										{age >= PORTA65_LIMITS.minAge
											? age <= PORTA65_LIMITS.maxAge
												? t(k("household.roleCandidate"))
												: t(k("household.roleOther"))
											: t(k("household.roleDependent"))}
									</FieldMessage>
									<button
										type="button"
										onClick={() => removePerson(index)}
										aria-label={t(k("household.remove"), { index: String(index + 1) })}
										className="inline-flex min-h-10 items-center rounded-md border border-input bg-background px-2.5 py-1 text-sm font-medium text-foreground transition-colors hover:bg-accent"
									>
										{t(k("household.removeLabel"))}
									</button>
								</div>
							</li>
						))}
					</ul>
					<button
						type="button"
						onClick={addPerson}
						className="inline-flex min-h-10 items-center rounded-md border border-input bg-background px-3 py-1 text-sm font-medium text-foreground transition-colors hover:bg-accent"
					>
						{t(k("household.add"))}
					</button>
					<FieldMessage>{t(k("help.household"))}</FieldMessage>
				</fieldset>

				<div className="border-t border-border pt-5">
					<CalculatorInput
						id="porta65-monthlyIncome"
						label={t(k("fields.monthlyIncome"))}
						value={input.monthlyIncome}
						onChange={(value) => update("monthlyIncome", value)}
						min={0}
						max={PORTA65_INPUT_LIMITS.monthlyIncome}
						kind="amount"
						step={50}
						prefix="€"
						helpText={t(k("help.monthlyIncome"))}
						error={err("monthlyIncome", { max: String(PORTA65_INPUT_LIMITS.monthlyIncome) })}
					/>
				</div>

				<div className="space-y-4 border-t border-border pt-5">
					<SelectField<string>
						id="porta65-municipality"
						label={t(k("fields.municipality"))}
						value={input.municipality ?? MANUAL}
						options={[
							{ value: MANUAL, label: t(k("municipalities.manualOption")) },
							...PORTA65_MUNICIPALITIES.map((name) => ({ value: name, label: name })),
						]}
						onChange={(value) => update("municipality", value === MANUAL ? null : value)}
						help={t(k("help.municipality"), { act })}
					/>
					{input.municipality === null && (
						<CalculatorInput
							id="porta65-manualReferenceRent"
							label={t(k("fields.referenceRent"))}
							value={input.manualReferenceRent}
							onChange={(value) => update("manualReferenceRent", value)}
							min={0}
							max={PORTA65_INPUT_LIMITS.referenceRent}
							kind="amount"
							step={10}
							prefix="€"
							helpText={t(k("help.referenceRent"))}
							error={err("manualReferenceRent", { max: String(PORTA65_INPUT_LIMITS.referenceRent) })}
						/>
					)}
					<SelectField<string>
						id="porta65-typology"
						label={t(k("fields.typology"))}
						value={String(input.typology)}
						options={PORTA65_TYPOLOGIES.map((typology) => ({
							value: String(typology),
							label: typologyLabel(typology),
						}))}
						onChange={(value) => update("typology", Number(value))}
						help={t(k("help.typology"), {
							maxTypology: result ? typologyLabel(result.maxTypology) : typologyLabel(2),
						})}
					/>
					<CalculatorInput
						id="porta65-rent"
						label={t(k("fields.rent"))}
						value={input.rent}
						onChange={(value) => update("rent", value)}
						min={0}
						max={PORTA65_INPUT_LIMITS.rent}
						kind="amount"
						step={10}
						prefix="€"
						helpText={t(k("help.rent"))}
						error={err("rent", { max: String(PORTA65_INPUT_LIMITS.rent) })}
					/>
					{err("municipality") && <FieldMessage tone="error">{err("municipality")}</FieldMessage>}
				</div>
			</div>

			<div className="space-y-6 rounded-card border border-border bg-background p-6">
				{result ? (
					<>
						<CalculatorResult
							items={[
								{
									label: result.eligible ? t(k("result.subsidy")) : t(k("result.subsidyNone")),
									value: money(result.subsidyCents ?? 0),
									highlight: true,
									text: !result.eligible,
									id: "porta65-subsidy",
								},
								{
									label: t(k("result.outOfPocket")),
									value: money(result.outOfPocketCents),
									id: "porta65-outOfPocket",
								},
								{ label: t(k("result.subsidyBase")), value: money(result.subsidyBaseCents) },
								{
									label: t(k("result.referenceRent"), { typology: values.typology }),
									value: money(result.referenceRentCents),
								},
								{ label: t(k("result.effortRate")), value: values.effortRate },
								{ label: t(k("result.correctedIncome")), value: money(result.correctedIncomeCents) },
								{
									label: t(k("result.score")),
									value: `${values.score} / ${formatNumber(locale, 240)}`,
								},
								{ label: t(k("result.band")), value: `${values.band} · ${values.percentage}`, text: true },
							]}
						/>

						<ResultSaveCard
							handoff={buildPorta65BudgetHandoff(locale, result)}
							variant={result.eligible ? undefined : "rentWhole"}
							topic="budget"
						/>
						<section aria-labelledby="porta65-conditions-title">
							<h2 id="porta65-conditions-title" className="text-base font-semibold text-foreground">
								{t(k("conditions.title"))}
							</h2>
							<p className="mt-1 text-sm text-muted-foreground">{t(k("conditions.note"))}</p>
							<ul className="mt-3 space-y-3">
								{result.conditions.map((condition) => {
									const style = STATUS_STYLE[condition.status];
									return (
										<li
											key={condition.id}
											id={`porta65-condition-${condition.id}`}
											className="flex items-start gap-3 border-t border-border pt-3 first:border-t-0 first:pt-0"
										>
											<style.Icon aria-hidden="true" className={`mt-0.5 h-4 w-4 shrink-0 ${style.className}`} />
											<div>
												<p className="text-sm font-medium text-foreground">
													{t(k(`conditions.${condition.id}.label`), values)}
												</p>
												<p className={`text-sm ${style.className}`}>
													{t(k(`conditions.${condition.id}.${condition.status}`), values)}
												</p>
											</div>
										</li>
									);
								})}
							</ul>
						</section>

						<div className="space-y-2">
							<p id="porta65-reference-source" className="text-xs text-muted-foreground">
								{result.referenceSource === "table"
									? t(k(input.year === 2026 ? "result.tableNote" : "result.tableNoteUpdated"), values)
									: t(k("result.manualNote"), values)}
							</p>
							<p className="text-xs text-muted-foreground">{t(k("result.periodNote"), values)}</p>
							<p className="text-sm text-muted-foreground">{t(k("result.coverage"), values)}</p>
						</div>

						<CalculatorNextSteps routeId="toolPorta65" />
					</>
				) : (
					<p className="text-sm text-muted-foreground">{t(k("errors.summary"))}</p>
				)}
				<p className="sr-only" aria-live="polite" aria-atomic="true">
					{result?.eligible ? `${t(k("result.subsidy"))}: ${money(result.subsidyCents ?? 0)}` : ""}
				</p>
			</div>
		</CalculatorLayout>
	);
}
