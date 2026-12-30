import Big from 'big.js';

import type { MonthlyStoryFacts } from '@service/budget/aggregation-types';
import { type CopyLocale, formatEmailMoney, formatEmailPercent, INTL_LOCALE } from '@utils/account-language';

import { categoryLabel } from './category-label';

export interface NetWorthDriverInput {
  baseline: null | string;
  subject: string;
}

/**
 * The user's requested delivery language, per `fresh.language` in the eligibility check
 * (Task 15's caller). This skeleton is not just an LLM input — it is also the ungated
 * fallback text shipped verbatim when the LLM polish call fails or is guardrail-rejected,
 * so every driver sentence must exist in every language. Never add a driver whose sentence
 * is missing from one. An account in any other language reads English.
 */
export type NarrativeLanguage = CopyLocale;

interface ScoredDriver {
  score: number;
  sentence: string;
}

const MAX_DRIVERS = 4;

// Income moves under 1% of baseline are treated as noise (FX/rounding drift on salary
// deposits), matching the materiality-threshold convention used elsewhere in the
// monthly-story domain (see monthly-story-recurring-changes.ts).
const INCOME_MATERIALITY_THRESHOLD_PERCENT = 1;

const COPY: Record<
  NarrativeLanguage,
  {
    budgetNear: string;
    budgetOver: string;
    categoriesExplain: (names: string, plural: boolean, direction: 'decrease' | 'increase') => string;
    /** How a category's name stands in the sentence; as it is when the language needs nothing around it. */
    categoryName?: (label: string) => string;
    conjunction: string;
    incomeDown: (delta: string) => string;
    incomeUp: (delta: string) => string;
    netWorthDown: (delta: string) => string;
    netWorthUp: (delta: string) => string;
    savingsRateDown: (baseline: string, subject: string) => string;
    savingsRateUp: (baseline: string, subject: string) => string;
    spendingCheaper: (monthLabel: string, delta: string, subjectTotal: string) => string;
    spendingMoreExpensive: (monthLabel: string, delta: string, subjectTotal: string) => string;
  }
> = {
  de: {
    budgetNear: 'Einige Kategorien haben das geplante Budget fast erreicht.',
    budgetOver: 'Einige Kategorien haben das geplante Budget überschritten.',
    categoriesExplain: (names, plural, direction) => `Die ${direction === 'increase' ? 'höheren' : 'niedrigeren'} Ausgaben gehen vor allem auf ${plural ? 'die Kategorien' : 'die Kategorie'} ${names} zurück.`,
    categoryName: (label) => `„${label}“`,
    conjunction: ' und ',
    incomeDown: (delta) => `Ihre Einnahmen lagen ${delta} unter dem üblichen Niveau.`,
    incomeUp: (delta) => `Ihre Einnahmen lagen ${delta} über dem üblichen Niveau.`,
    netWorthDown: (delta) => `Ihr Nettovermögen ist im Laufe des Monats um ${delta} gesunken.`,
    netWorthUp: (delta) => `Ihr Nettovermögen ist im Laufe des Monats um ${delta} gestiegen.`,
    savingsRateDown: (baseline, subject) => `Ihre Sparquote ist von ${baseline} auf ${subject} gesunken.`,
    savingsRateUp: (baseline, subject) => `Ihre Sparquote ist von ${baseline} auf ${subject} gestiegen.`,
    spendingCheaper: (monthLabel, delta, subjectTotal) => `Im ${monthLabel} haben Sie ${delta} weniger ausgegeben als üblich: insgesamt ${subjectTotal}.`,
    spendingMoreExpensive: (monthLabel, delta, subjectTotal) => `Im ${monthLabel} haben Sie ${delta} mehr ausgegeben als üblich: insgesamt ${subjectTotal}.`,
  },
  en: {
    budgetNear: 'Some categories ended up close to their planned budget.',
    budgetOver: 'Some categories went over the planned budget.',
    categoriesExplain: (names, plural, direction) => `${names} ${plural ? 'explain' : 'explains'} most of the ${direction === 'increase' ? 'increase' : 'decrease'}.`,
    conjunction: ' and ',
    incomeDown: (delta) => `Your income was down ${delta} from usual.`,
    incomeUp: (delta) => `Your income was up ${delta} from usual.`,
    netWorthDown: (delta) => `Your net worth decreased by ${delta} this month.`,
    netWorthUp: (delta) => `Your net worth increased by ${delta} this month.`,
    savingsRateDown: (baseline, subject) => `Your savings rate dropped from ${baseline} to ${subject}.`,
    savingsRateUp: (baseline, subject) => `Your savings rate rose from ${baseline} to ${subject}.`,
    spendingCheaper: (monthLabel, delta, subjectTotal) => `${monthLabel} was ${delta} cheaper than usual — you spent ${subjectTotal} in total.`,
    spendingMoreExpensive: (monthLabel, delta, subjectTotal) => `${monthLabel} was ${delta} more expensive than usual — you spent ${subjectTotal} in total.`,
  },
  es: {
    budgetNear: 'Algunas categorías quedaron cerca del importe fijado en el presupuesto.',
    budgetOver: 'Algunas categorías superaron el presupuesto planificado.',
    categoriesExplain: (names, plural, direction) => `${names} ${plural ? 'explican' : 'explica'} la mayor parte del ${direction === 'increase' ? 'aumento' : 'descenso'}.`,
    conjunction: ' y ',
    incomeDown: (delta) => `Tus ingresos bajaron ${delta} respecto a lo habitual.`,
    incomeUp: (delta) => `Tus ingresos subieron ${delta} respecto a lo habitual.`,
    netWorthDown: (delta) => `Tu patrimonio neto bajó ${delta} este mes.`,
    netWorthUp: (delta) => `Tu patrimonio neto aumentó ${delta} este mes.`,
    savingsRateDown: (baseline, subject) => `Tu tasa de ahorro bajó del ${baseline} al ${subject}.`,
    savingsRateUp: (baseline, subject) => `Tu tasa de ahorro subió del ${baseline} al ${subject}.`,
    spendingCheaper: (monthLabel, delta, subjectTotal) => `En ${monthLabel} gastaste ${delta} menos de lo habitual: ${subjectTotal} en total.`,
    spendingMoreExpensive: (monthLabel, delta, subjectTotal) => `En ${monthLabel} gastaste ${delta} más de lo habitual: ${subjectTotal} en total.`,
  },
  fr: {
    budgetNear: 'Certaines catégories ont presque atteint le budget prévu.',
    budgetOver: 'Certaines catégories ont dépassé le budget prévu.',
    categoriesExplain: (names, plural, direction) => `L’essentiel de la ${direction === 'increase' ? 'hausse' : 'baisse'} vient ${plural ? 'des catégories' : 'de la catégorie'} ${names}.`,
    categoryName: (label) => `«\u202f${label}\u202f»`,
    conjunction: ' et ',
    incomeDown: (delta) => `Vos revenus ont été inférieurs de ${delta} à votre niveau habituel.`,
    incomeUp: (delta) => `Vos revenus ont été supérieurs de ${delta} à votre niveau habituel.`,
    netWorthDown: (delta) => `Votre patrimoine net a diminué de ${delta} sur le mois.`,
    netWorthUp: (delta) => `Votre patrimoine net a augmenté de ${delta} sur le mois.`,
    savingsRateDown: (baseline, subject) => `Votre taux d’épargne est passé de ${baseline} à ${subject}.`,
    savingsRateUp: (baseline, subject) => `Votre taux d’épargne est passé de ${baseline} à ${subject}.`,
    spendingCheaper: (monthLabel, delta, subjectTotal) => `En ${monthLabel}, vous avez dépensé ${delta} de moins que d’habitude\u202f: ${subjectTotal} au total.`,
    spendingMoreExpensive: (monthLabel, delta, subjectTotal) => `En ${monthLabel}, vous avez dépensé ${delta} de plus que d’habitude\u202f: ${subjectTotal} au total.`,
  },
  it: {
    budgetNear: 'Alcune categorie si sono avvicinate al budget previsto.',
    budgetOver: 'Alcune categorie hanno superato il budget previsto.',
    categoriesExplain: (names, plural, direction) => `${names} ${plural ? 'spiegano' : 'spiega'} gran parte ${direction === 'increase' ? "dell'aumento" : 'del calo'}.`,
    conjunction: ' e ',
    incomeDown: (delta) => `Le tue entrate sono scese di ${delta} rispetto al solito.`,
    incomeUp: (delta) => `Le tue entrate sono salite di ${delta} rispetto al solito.`,
    netWorthDown: (delta) => `Il tuo patrimonio netto è diminuito di ${delta} questo mese.`,
    netWorthUp: (delta) => `Il tuo patrimonio netto è aumentato di ${delta} questo mese.`,
    savingsRateDown: (baseline, subject) => `Il tuo tasso di risparmio è sceso da ${baseline} a ${subject}.`,
    savingsRateUp: (baseline, subject) => `Il tuo tasso di risparmio è salito da ${baseline} a ${subject}.`,
    spendingCheaper: (monthLabel, delta, subjectTotal) => `A ${monthLabel} hai speso ${delta} in meno del solito: ${subjectTotal} in totale.`,
    spendingMoreExpensive: (monthLabel, delta, subjectTotal) => `A ${monthLabel} hai speso ${delta} in più del solito: ${subjectTotal} in totale.`,
  },
  pt: {
    budgetNear: 'Algumas categorias ficaram perto do valor definido no orçamento.',
    budgetOver: 'Algumas categorias ficaram acima do orçamento planeado.',
    categoriesExplain: (names, plural, direction) => `${names} ${plural ? 'explicam' : 'explica'} a maior parte da ${direction === 'increase' ? 'subida' : 'descida'}.`,
    conjunction: ' e ',
    incomeDown: (delta) => `O teu rendimento desceu ${delta} face ao habitual.`,
    incomeUp: (delta) => `O teu rendimento subiu ${delta} face ao habitual.`,
    netWorthDown: (delta) => `O teu património diminuiu ${delta} este mês.`,
    netWorthUp: (delta) => `O teu património aumentou ${delta} este mês.`,
    savingsRateDown: (baseline, subject) => `A tua taxa de poupança desceu de ${baseline} para ${subject}.`,
    savingsRateUp: (baseline, subject) => `A tua taxa de poupança subiu de ${baseline} para ${subject}.`,
    spendingCheaper: (monthLabel, delta, subjectTotal) => `Em ${monthLabel} gastaste menos ${delta} do que o habitual: ${subjectTotal} no total.`,
    spendingMoreExpensive: (monthLabel, delta, subjectTotal) => `Em ${monthLabel} gastaste mais ${delta} do que o habitual: ${subjectTotal} no total.`,
  },
};

/**
 * Builds a deterministic "narrative skeleton" — one plain-language sentence per material
 * driver of the month, ranked by a normalized score so incompatible fact types (€ deltas,
 * percentage-point savings-rate swings, categorical budget severity) can compete for the
 * same limited set of slots. Consumed by Task 15's narrative service, which sends the
 * skeleton to an LLM for tone-polish in `language` — and falls back to these sentences
 * verbatim if that call fails or is guardrail-rejected. That fallback path is why `language`
 * is a required parameter here rather than PT-only: a PT-only fallback would silently ship
 * Portuguese text to an English-speaking user whenever the LLM step fails.
 *
 * Drivers are scored by their own relative magnitude (percent deviation from baseline, or a
 * fixed severity score for categorical facts) rather than by absolute €, so a large but
 * relatively small net-worth wobble does not automatically drown out a small but
 * proportionally large category swing.
 */
export function buildNarrativeSkeleton(facts: MonthlyStoryFacts, netWorth: NetWorthDriverInput | null, monthLabel: string, language: NarrativeLanguage, currencyCode: string): { sentences: string[] } {
  const copy = COPY[language];
  // Amounts as the email's figures show them: the account's currency, in the copy's locale.
  const money = (value: Big) => formatEmailMoney(value.toFixed(2), currencyCode, INTL_LOCALE[language]);
  const drivers: ScoredDriver[] = [];

  const spendingDeltaPercent = pctDeviation(facts.spendingBaseline, facts.spendingSubject);
  if (spendingDeltaPercent != null) {
    const isIncrease = spendingDeltaPercent >= 0;
    const delta = isIncrease ? new Big(facts.spendingSubject).minus(facts.spendingBaseline) : new Big(facts.spendingBaseline).minus(facts.spendingSubject);
    drivers.push({
      score: Math.abs(spendingDeltaPercent),
      sentence: isIncrease
        ? copy.spendingMoreExpensive(monthLabel, money(delta), money(new Big(facts.spendingSubject)))
        : copy.spendingCheaper(monthLabel, money(delta), money(new Big(facts.spendingSubject))),
    });
  }

  const incomeDeltaPercent = pctDeviation(facts.incomeBaseline, facts.incomeSubject);
  if (incomeDeltaPercent != null && Math.abs(incomeDeltaPercent) >= INCOME_MATERIALITY_THRESHOLD_PERCENT) {
    const isIncrease = incomeDeltaPercent >= 0;
    const delta = isIncrease ? new Big(facts.incomeSubject).minus(facts.incomeBaseline) : new Big(facts.incomeBaseline).minus(facts.incomeSubject);
    drivers.push({
      score: Math.abs(incomeDeltaPercent),
      sentence: isIncrease ? copy.incomeUp(money(delta)) : copy.incomeDown(money(delta)),
    });
  }

  const topCategories = categoriesBehindTheChange(facts);
  if (topCategories.length > 0) {
    const names = topCategories
      .map((c) => categoryLabel(c.displayName, c.isSystemCategory, language))
      .map((label) => copy.categoryName?.(label) ?? label)
      .join(copy.conjunction);
    drivers.push({
      score: Math.max(...topCategories.map((c) => Math.abs(Number(c.percentOfBaseline ?? '0')))),
      sentence: copy.categoriesExplain(names, topCategories.length > 1, topCategories[0]!.direction),
    });
  }

  if (facts.savingsRateSubject != null && facts.savingsRateBaseline != null) {
    const pointsDelta = Number(facts.savingsRateSubject) - Number(facts.savingsRateBaseline);
    const baseline = formatEmailPercent(facts.savingsRateBaseline, language);
    const subject = formatEmailPercent(facts.savingsRateSubject, language);
    drivers.push({
      score: Math.abs(pointsDelta),
      sentence: pointsDelta >= 0 ? copy.savingsRateUp(baseline, subject) : copy.savingsRateDown(baseline, subject),
    });
  }

  if (facts.budgetPressure != null && facts.budgetPressure !== 'within_plan') {
    const severity: Record<'near' | 'over', number> = { near: 50, over: 100 };
    drivers.push({
      score: severity[facts.budgetPressure],
      sentence: facts.budgetPressure === 'over' ? copy.budgetOver : copy.budgetNear,
    });
  }

  if (netWorth?.baseline != null) {
    const netWorthDeltaPercent = pctDeviation(netWorth.baseline, netWorth.subject);
    if (netWorthDeltaPercent != null) {
      const delta = new Big(netWorth.subject).minus(netWorth.baseline);
      drivers.push({
        score: Math.abs(netWorthDeltaPercent),
        sentence: delta.gte(0) ? copy.netWorthUp(money(delta)) : copy.netWorthDown(money(delta.abs())),
      });
    }
  }

  const sentences = drivers
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_DRIVERS)
    .map((d) => d.sentence);
  return { sentences };
}

/**
 * The up to two categories that explain most of the month's change in spending: they moved the same
 * way as the total and make up over half of its change. None when no two do, as when most of the
 * change is in uncategorized transactions, which count in the total and have no row here.
 */
function categoriesBehindTheChange(facts: MonthlyStoryFacts): MonthlyStoryFacts['categoryDeltas'] {
  const change = new Big(facts.spendingSubject).minus(facts.spendingBaseline);
  if (change.eq(0)) return [];
  const moved = (delta: MonthlyStoryFacts['categoryDeltas'][number]) => new Big(delta.subjectAmount).minus(delta.baselineAmount).times(change.s);
  const candidates = facts.categoryDeltas.filter((delta) => moved(delta).gt(0)).sort((left, right) => moved(right).cmp(moved(left))).slice(0, 2);
  const explained = candidates.reduce((sum, delta) => sum.plus(moved(delta)), new Big(0));
  return explained.times(2).gt(change.abs()) ? candidates : [];
}

function pctDeviation(baseline: string, subject: string): null | number {
  const baselineValue = new Big(baseline);
  if (baselineValue.eq(0)) return null;
  return Number(new Big(subject).minus(baselineValue).div(baselineValue).times(100));
}
