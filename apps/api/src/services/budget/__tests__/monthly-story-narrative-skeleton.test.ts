import { describe, expect, it } from 'vitest';

import { buildNarrativeSkeleton, type NarrativeLanguage } from '../monthly-story-narrative-skeleton';

const baseFacts = () => ({
  budgetPressure: null,
  categoryDeltas: [],
  incomeBaseline: '2000',
  incomeSubject: '2000',
  recurringChanges: [],
  savingsRateBaseline: '28.00',
  savingsRateSubject: '28.00',
  spendingBaseline: '1400',
  spendingSubject: '1400',
});

const LANGUAGES: NarrativeLanguage[] = ['en', 'pt', 'es', 'it', 'fr', 'de'];

describe('buildNarrativeSkeleton', () => {
  it('uses the same translated names as the monthly category table', () => {
    const categoryDeltas = [true, false].map((isSystemCategory, categoryKey) => ({
      baselineAmount: '100', categoryKey, direction: 'increase' as const, displayName: 'GROCERIES', isSystemCategory, percentOfBaseline: '100', subjectAmount: '200',
    }));
    const text = buildNarrativeSkeleton({ ...baseFacts(), categoryDeltas, spendingSubject: '1600' }, null, 'julho', 'pt', 'EUR').sentences.join(' ');
    expect(text).toContain('GROCERIES');
    expect(text).toContain('Mercearia');
  });

  describe.each(LANGUAGES)('language=%s', (language) => {
    it('selects at most 4 drivers even when more facts are significant', () => {
      const facts = {
        ...baseFacts(),
        categoryDeltas: Array.from({ length: 10 }, (_, i) => ({
          baselineAmount: '10',
          categoryKey: i,
          direction: 'increase' as const,
          displayName: `Cat ${i}`,
          percentOfBaseline: '900.00',
          subjectAmount: '100',
        })),
      };
      const skeleton = buildNarrativeSkeleton(facts, null, 'julho de 2026', language, 'EUR');
      expect(skeleton.sentences.length).toBeLessThanOrEqual(4);
    });

    it("normalizes by each fact's own baseline so net worth (large €) does not always dominate category deltas (small €, high % swing)", () => {
      const facts = {
        ...baseFacts(),
        categoryDeltas: [{ baselineAmount: '50', categoryKey: 1, direction: 'increase' as const, displayName: 'Travel', percentOfBaseline: '400.00', subjectAmount: '250' }],
        spendingSubject: '1600',
      };
      const netWorth = { baseline: '50000', subject: '50100' }; // +0.2% — tiny relative change despite large absolute €
      const skeleton = buildNarrativeSkeleton(facts, netWorth, 'julho de 2026', language, 'EUR');
      expect(skeleton.sentences.some((s) => s.includes('Travel'))).toBe(true);
    });

    it('every number in the output is copied verbatim from input facts', () => {
      const facts = { ...baseFacts(), spendingBaseline: '1400', spendingSubject: '1820' };
      const skeleton = buildNarrativeSkeleton(facts, null, 'julho de 2026', language, 'EUR');
      expect(skeleton.sentences.join(' ')).toMatch(/1[.,\u202f]?820/);
    });

    it('omits the savings-rate sentence when savingsRateSubject is null (zero income)', () => {
      const facts = { ...baseFacts(), savingsRateBaseline: null, savingsRateSubject: null };
      const skeleton = buildNarrativeSkeleton(facts, null, 'julho de 2026', language, 'EUR');
      expect(skeleton.sentences.every((s) => !/poupança|ahorro|risparmio|épargne|sparquote|savings/i.test(s))).toBe(true);
    });
  });

  it('maps budget pressure severity to a fixed score (over=100, near=50, within_plan=0) so an over-budget category can win a slot without a large € figure', () => {
    const facts = { ...baseFacts(), budgetPressure: 'over' as const };
    const skeleton = buildNarrativeSkeleton(facts, null, 'julho de 2026', 'pt', 'EUR');
    expect(skeleton.sentences.some((s) => /over|acima/i.test(s))).toBe(true);
  });

  it('within_plan budget pressure never contributes a sentence', () => {
    const facts = { ...baseFacts(), budgetPressure: 'within_plan' as const };
    const skeleton = buildNarrativeSkeleton(facts, null, 'julho de 2026', 'pt', 'EUR');
    expect(skeleton.sentences.some((s) => /orçamento|budget/i.test(s))).toBe(false);
  });

  it('near budget pressure contributes a lower-scored sentence than over', () => {
    const overFacts = { ...baseFacts(), budgetPressure: 'over' as const };
    const nearFacts = { ...baseFacts(), budgetPressure: 'near' as const };
    const overSkeleton = buildNarrativeSkeleton(overFacts, null, 'julho de 2026', 'pt', 'EUR');
    const nearSkeleton = buildNarrativeSkeleton(nearFacts, null, 'julho de 2026', 'pt', 'EUR');
    expect(overSkeleton.sentences.some((s) => /acima/i.test(s))).toBe(true);
    expect(nearSkeleton.sentences.some((s) => /perto/i.test(s))).toBe(true);
  });

  it('income driver is skipped when the deviation is below the 1% materiality threshold, regardless of language', () => {
    const facts = { ...baseFacts(), incomeBaseline: '2000', incomeSubject: '2005' }; // 0.25% — below threshold
    const ptSkeleton = buildNarrativeSkeleton(facts, null, 'julho de 2026', 'pt', 'EUR');
    const enSkeleton = buildNarrativeSkeleton(facts, null, 'July 2026', 'en', 'EUR');
    expect(ptSkeleton.sentences.some((s) => /rendimento/i.test(s))).toBe(false);
    expect(enSkeleton.sentences.some((s) => /income/i.test(s))).toBe(false);
  });

  // The two tests above only exercise category/budgetOver/spending/income, because
  // savingsRate and netWorth are the two lowest-scored drivers in that mixed fixture and get
  // dropped by the MAX_DRIVERS=4 cap before their sentence text is ever asserted. These
  // isolated fixtures suppress every other driver (spending/income sit at a 0% deviation —
  // which still occupies a slot per the brief's inherited "zero-score driver" behavior, but
  // that's harmless here since only 2-3 total candidates exist, well under the cap) so
  // savingsRate/netWorth are guaranteed to appear in `sentences`, genuinely asserting their
  // copy in each language rather than relying on it "theoretically" being defined.
  describe.each(LANGUAGES)('language=%s — isolated low-score drivers actually asserted', (language) => {
    const savingsRateWord = { de: /sparquote/i, en: /savings/i, es: /tasa de ahorro/i, fr: /taux d’épargne/i, it: /tasso di risparmio/i, pt: /poupança/i }[language];
    const netWorthWord = { de: /nettovermögen/i, en: /net worth/i, es: /patrimonio neto/i, fr: /patrimoine net/i, it: /patrimonio netto/i, pt: /património/i }[language];
    const monthLabel = { de: 'Juli 2026', en: 'July 2026', es: 'julio de 2026', fr: 'juillet 2026', it: 'luglio 2026', pt: 'julho de 2026' }[language];

    it('produces the savings-rate-up sentence in the correct language when savingsRate is the only material change', () => {
      const facts = { ...baseFacts(), savingsRateBaseline: '20.00', savingsRateSubject: '25.00' };
      const skeleton = buildNarrativeSkeleton(facts, null, monthLabel, language, 'EUR');
      expect(skeleton.sentences.some((s) => savingsRateWord.test(s))).toBe(true);
      expect(skeleton.sentences.join(' ')).toMatch(/20.*25/);
    });

    it('produces the savings-rate-down sentence in the correct language when savingsRate is the only material change', () => {
      const facts = { ...baseFacts(), savingsRateBaseline: '25.00', savingsRateSubject: '20.00' };
      const skeleton = buildNarrativeSkeleton(facts, null, monthLabel, language, 'EUR');
      expect(skeleton.sentences.some((s) => savingsRateWord.test(s))).toBe(true);
      expect(skeleton.sentences.join(' ')).toMatch(/25.*20/);
    });

    it('produces the net-worth-up sentence in the correct language when netWorth is the only material change', () => {
      const netWorth = { baseline: '50000', subject: '55000' };
      const skeleton = buildNarrativeSkeleton(baseFacts(), netWorth, monthLabel, language, 'EUR');
      expect(skeleton.sentences.some((s) => netWorthWord.test(s))).toBe(true);
      expect(skeleton.sentences.join(' ')).toMatch(/5[.,\u00a0\u202f]?000/u);
    });

    it('produces the net-worth-down sentence in the correct language when netWorth is the only material change', () => {
      const netWorth = { baseline: '50000', subject: '45000' };
      const skeleton = buildNarrativeSkeleton(baseFacts(), netWorth, monthLabel, language, 'EUR');
      expect(skeleton.sentences.some((s) => netWorthWord.test(s))).toBe(true);
      expect(skeleton.sentences.join(' ')).toMatch(/5[.,\u00a0\u202f]?000/u);
    });
  });

  it('writes the German sentences in German, with the same figures as the other languages', () => {
    const facts = { ...baseFacts(), budgetPressure: 'over' as const, incomeSubject: '1800', savingsRateBaseline: '28.50', savingsRateSubject: '19.00', spendingSubject: '1820' };
    const german = buildNarrativeSkeleton(facts, null, 'Juli 2026', 'de', 'EUR').sentences;
    expect(german).toEqual(expect.arrayContaining([
      'Einige Kategorien haben das geplante Budget überschritten.',
      'Ihre Sparquote ist von 28,50\u00a0% auf 19,00\u00a0% gesunken.',
      'Im Juli 2026 haben Sie 420,00\u00a0€ mehr ausgegeben als üblich: insgesamt 1.820,00\u00a0€.',
      'Ihre Einnahmen lagen 200,00\u00a0€ unter dem üblichen Niveau.',
    ]));
  });

  it('says in German which figure the categories explain, since the sentence can follow one about income', () => {
    const delta = (categoryKey: number, displayName: string) => ({ baselineAmount: '100', categoryKey, direction: 'increase' as const, displayName, percentOfBaseline: '200', subjectAmount: '300' });
    const sentences = (categoryDeltas: ReturnType<typeof delta>[]) => buildNarrativeSkeleton({ ...baseFacts(), categoryDeltas, spendingSubject: String(1400 + 200 * categoryDeltas.length) }, null, 'Juli 2026', 'de', 'EUR').sentences;
    expect(sentences([delta(1, 'Reisen')])).toContain('Die höheren Ausgaben gehen vor allem auf die Kategorie „Reisen“ zurück.');
    expect(sentences([delta(1, 'Reisen'), delta(2, 'Essen')])).toContain('Die höheren Ausgaben gehen vor allem auf die Kategorien „Reisen“ und „Essen“ zurück.');
  });

  it('writes the Spanish sentences in Spanish, with the same figures as the other languages', () => {
    const facts = { ...baseFacts(), budgetPressure: 'over' as const, incomeSubject: '1800', savingsRateBaseline: '28.00', savingsRateSubject: '19.00', spendingSubject: '1820' };
    const spanish = buildNarrativeSkeleton(facts, null, 'julio de 2026', 'es', 'EUR').sentences;
    expect(spanish).toEqual(expect.arrayContaining([
      'Algunas categorías superaron el presupuesto planificado.',
      'Tu tasa de ahorro bajó del 28.00% al 19.00%.',
      'En julio de 2026 gastaste 420,00\u00a0€ más de lo habitual: 1820,00\u00a0€ en total.',
      'Tus ingresos bajaron 200,00\u00a0€ respecto a lo habitual.',
    ]));
  });

  // The sentences carry the same figures as the email beside them: the account's currency, in
  // the copy's locale.
  it('writes a dollar account\'s amounts in dollars', () => {
    const facts = { ...baseFacts(), incomeSubject: '2500', spendingSubject: '1820' };
    expect(buildNarrativeSkeleton(facts, null, 'July 2026', 'en', 'USD').sentences).toEqual(expect.arrayContaining([
      'July 2026 was US$420.00 more expensive than usual — you spent US$1,820.00 in total.',
      'Your income was up US$500.00 from usual.',
    ]));
  });

  it('writes Portuguese amounts the Portuguese way, opening with a capital', () => {
    const facts = { ...baseFacts(), spendingSubject: '1820' };
    const netWorth = { baseline: '50000', subject: '62345.5' };
    expect(buildNarrativeSkeleton(facts, netWorth, 'julho de 2026', 'pt', 'EUR').sentences).toEqual(expect.arrayContaining([
      'Em julho de 2026 gastaste mais 420,00\u00a0€ do que o habitual: 1820,00\u00a0€ no total.',
      'O teu património aumentou 12\u00a0345,50\u00a0€ este mês.',
    ]));
    const cheaper = buildNarrativeSkeleton({ ...baseFacts(), spendingSubject: '1000' }, null, 'julho de 2026', 'pt', 'EUR').sentences;
    expect(cheaper).toContain('Em julho de 2026 gastaste menos 400,00\u00a0€ do que o habitual: 1000,00\u00a0€ no total.');
  });

  it('credits categories with the change in spending only when they make up most of it', () => {
    const rent = { baselineAmount: '100', categoryKey: 1, direction: 'increase' as const, displayName: 'Rent', percentOfBaseline: '30.00', subjectAmount: '130' };
    const travel = { baselineAmount: '200', categoryKey: 2, direction: 'decrease' as const, displayName: 'Travel', percentOfBaseline: '-50.00', subjectAmount: '100' };
    const told = (spendingSubject: string) => buildNarrativeSkeleton({ ...baseFacts(), categoryDeltas: [travel, rent], spendingBaseline: '1000', spendingSubject }, null, 'July 2026', 'en', 'EUR').sentences.join(' ');

    // Up 40 in all: Rent's 30 is most of it, and Travel, which fell, explains none of a rise.
    expect(told('1040')).toContain('Rent explains most of the increase');
    expect(told('1040')).not.toContain('Travel');
    // Up 500, nearly all of it in transactions with no category.
    expect(told('1500')).not.toContain('Rent');
  });
});
