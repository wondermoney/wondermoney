import { describe, expect, it } from 'vitest';

import { counterpartyFromText, findPendingMatch, findPromotablePendingMatch } from '../pending-posted-match.service';

const booked = {
  counterparty: 'acme',
  currencyCode: 'EUR',
  settlementAmount: -20,
  transactionDate: new Date('2026-07-15T00:00:00.000Z'),
};
const pending = (over: Partial<typeof booked> & { counterpartyFromText?: boolean; otherNames?: string[]; transactionKey: number }) => ({ ...booked, ...over });

describe('findPromotablePendingMatch', () => {
  it('promotes the single pending row that matches amount, currency, counterparty and date window', () => {
    const candidate = pending({ transactionDate: new Date('2026-07-13T00:00:00.000Z'), transactionKey: 5 });
    const result = findPromotablePendingMatch(booked, [candidate]);
    expect(result).toEqual({ pending: candidate, status: 'promote' });
  });

  it('does not match when the signed amount differs', () => {
    expect(findPromotablePendingMatch(booked, [pending({ settlementAmount: -21, transactionKey: 5 })]).status).toBe('no_match');
  });

  it('does not match across currencies', () => {
    expect(findPromotablePendingMatch(booked, [pending({ currencyCode: 'USD', transactionKey: 5 })]).status).toBe('no_match');
  });

  it('does not match when the date is outside the ±5 day window', () => {
    expect(findPromotablePendingMatch(booked, [pending({ transactionDate: new Date('2026-07-25T00:00:00.000Z'), transactionKey: 5 })]).status).toBe('no_match');
  });

  it('does not match when the counterparty differs (both present)', () => {
    expect(findPromotablePendingMatch(booked, [pending({ counterparty: 'other', transactionKey: 5 })]).status).toBe('no_match');
  });

  it('matches a pending stored under its remittance text to a booked row that names the creditor', () => {
    const remittanceNamed = pending({ counterparty: 'COMPRA 4321 PINGO DOCE LISBOA', counterpartyFromText: true, transactionKey: 5 });
    expect(findPromotablePendingMatch({ ...booked, counterparty: 'Pingo Doce' }, [remittanceNamed]).status).toBe('promote');
  });

  it.each([
    ['a creditor that is not in the pending\'s text', 'Lidl', { counterparty: 'COMPRA 4321 PINGO DOCE LISBOA', counterpartyFromText: true }],
    ['two creditors that share some words', 'Cafe Central', { counterparty: 'Other Cafe' }],
    ['two creditors, one named within the other', 'Amazon', { counterparty: 'AMAZON PRIME VIDEO', otherNames: ['AMAZON PRIME VIDEO'] }],
    ['two creditors with the same generic description', 'Lidl', { counterparty: 'Continente', otherNames: ['Card payment'] }],
    ['transfers to two people', 'Joao Silva', { counterparty: 'MB WAY para Maria Costa', otherNames: ['MB WAY para Maria Costa'] }],
    ['two creditors, one named within the other, the pending read as a creditor', 'Uber', { counterparty: 'Uber Eats', counterpartyFromText: false, otherNames: ['Uber Eats order'] }],
    ['a generic text naming no merchant', 'Lidl', { counterparty: 'Card payment', counterpartyFromText: true, otherNames: ['Card payment'] }],
  ])('does not match %s', (_label, bookedCounterparty, pendingNames) => {
    expect(findPromotablePendingMatch({ ...booked, counterparty: bookedCounterparty }, [pending({ ...pendingNames, transactionKey: 5 })]).status).toBe('no_match');
  });

  it('treats amounts equal to the currency minor unit as matching (rounds to 2dp)', () => {
    const candidate = pending({ settlementAmount: -20.004, transactionKey: 5 });
    expect(findPromotablePendingMatch(booked, [candidate]).status).toBe('promote');
  });

  it('refuses to promote when more than one pending row matches (ambiguous — never guess with money)', () => {
    const a = pending({ transactionKey: 5 });
    const b = pending({ transactionKey: 6 });
    const result = findPromotablePendingMatch(booked, [a, b]);
    expect(result.status).toBe('ambiguous');
    expect(result.status === 'ambiguous' && result.candidates).toEqual([a, b]);
  });

  it('returns no_match for an empty pending set', () => {
    expect(findPromotablePendingMatch(booked, []).status).toBe('no_match');
  });

  it('honours a custom date window', () => {
    const candidate = pending({ transactionDate: new Date('2026-07-25T00:00:00.000Z'), transactionKey: 5 });
    expect(findPromotablePendingMatch(booked, [candidate], { dateWindowDays: 15 }).status).toBe('promote');
  });
});

describe('findPendingMatch — loose pass', () => {
  const base = { currencyCode: 'EUR', transactionDate: new Date('2026-07-15T00:00:00.000Z') };
  const candidate = (counterparty: string, settlementAmount: number, transactionKey = 5) => ({ ...base, counterparty, settlementAmount, transactionKey });

  it.each([
    ['a tip added', 'CAFE CENTRAL LISBOA', -20, 'Cafe Central', -22, 2],
    ['an FX settlement', 'Hotel ABC', -100, 'Hotel ABC', -103.5, 3.5],
    ['AMZN Mktp to Amazon', 'AMZN Mktp US', -15, 'Amazon', -16.2, 1.2],
    ['a small absolute margin', 'Corner Shop', -2, 'Corner Shop', -2.5, 0.5],
  ])('promotes on %s', (_name, pendingCounterparty, pendingAmount, bookedCounterparty, bookedAmount, difference) => {
    const result = findPendingMatch(
      { ...base, counterparty: bookedCounterparty, settlementAmount: bookedAmount },
      [candidate(pendingCounterparty, pendingAmount)],
    );
    expect(result).toMatchObject({ amountDifference: difference, pass: 'loose', status: 'promote' });
  });

  it('compares counterparties only, never a description or a pending\'s text', () => {
    const result = findPendingMatch(
      { ...base, counterparty: 'Lidl', otherNames: ['Card payment'], settlementAmount: -23.1 },
      [{ ...candidate('Continente', -25), otherNames: ['Card payment'] }, { ...candidate('COMPRA 4321 LIDL', -25, 6), counterpartyFromText: true }],
    );
    expect(result.status).toBe('no_match');
  });

  it.each([
    ['a different merchant (amount alone is never enough)', 'Other Cafe', 'Cafe Central', -20, -22],
    ['a merchant named only in part', 'COMPRA 4321 PINGO DOCE LISBOA', 'Pingo Doce', -20, -22],
    ['an amount beyond 20% and the absolute margin', 'Cafe Central', 'Cafe Central', -20, -25],
    ['an opposite sign', 'Cafe Central', 'Cafe Central', -20, 22],
  ])('does not promote on %s', (_name, pendingCounterparty, bookedCounterparty, pendingAmount, bookedAmount) => {
    const result = findPendingMatch(
      { ...base, counterparty: bookedCounterparty, settlementAmount: bookedAmount },
      [candidate(pendingCounterparty, pendingAmount)],
    );
    expect(result.status).toBe('no_match');
  });

  it('does not promote across currencies', () => {
    const result = findPendingMatch(
      { ...base, counterparty: 'Cafe Central', currencyCode: 'USD', settlementAmount: -22 },
      [candidate('Cafe Central', -20)],
    );
    expect(result.status).toBe('no_match');
  });

  it('does not promote when the date is outside the window', () => {
    const result = findPendingMatch(
      { ...base, counterparty: 'Cafe Central', settlementAmount: -22, transactionDate: new Date('2026-07-25T00:00:00.000Z') },
      [candidate('Cafe Central', -20)],
    );
    expect(result.status).toBe('no_match');
  });

  it('refuses two loose candidates instead of guessing', () => {
    const result = findPendingMatch(
      { ...base, counterparty: 'Cafe Central', settlementAmount: -22 },
      [candidate('CAFE CENTRAL LISBOA', -20, 5), candidate('CAFE CENTRAL PORTO', -21, 6)],
    );
    expect(result).toMatchObject({ pass: 'loose', status: 'ambiguous' });
  });

  it('prefers the exact pass when the amount matches', () => {
    const result = findPendingMatch(
      { ...base, counterparty: 'Cafe Central', settlementAmount: -20 },
      [candidate('CAFE CENTRAL LISBOA', -20)],
    );
    expect(result).toMatchObject({ amountDifference: 0, pass: 'exact', status: 'promote' });
  });

  it('does not fall through to the loose pass when the exact pass is ambiguous', () => {
    const result = findPendingMatch(
      { ...base, counterparty: 'Cafe Central', settlementAmount: -20 },
      [candidate('CAFE CENTRAL LISBOA', -20, 5), candidate('CAFE CENTRAL PORTO', -20, 6)],
    );
    expect(result).toMatchObject({ pass: 'exact', status: 'ambiguous' });
  });
});

describe('counterpartyFromText', () => {
  it.each([
    ['a remittance line stored as the merchant', 'COMPRA 4321 PINGO DOCE LISBOA', 'COMPRA 4321 PINGO DOCE LISBOA', true],
    ['a creditor with a remittance line beside it', 'Continente', 'Card payment', false],
    ['a creditor the description fell back to', 'AMAZON PRIME VIDEO', 'AMAZON PRIME VIDEO', false],
    ['a remittance line whose description was dropped as bank filler', 'COMPRA 4321 PINGO DOCE', undefined, true],
    ['a creditor with no description', 'Uber Eats', undefined, false],
    ['an MB WAY line', 'MB WAY 912345678 JOAO', 'MB WAY 912345678 JOAO', true],
    ['an MB WAY line written as one word', 'MBWAY 912345678 JOAO', 'MBWAY 912345678 JOAO', true],
    ['a Bizum line', 'BIZUM 600123123 ANA', 'BIZUM 600123123 ANA', true],
    ['a service payment line', 'PAG SERV 21312 EDP COMERCIAL', undefined, true],
    ['a direct debit line', 'DD 123456 EDP COMERCIAL', undefined, true],
    ['a SEPA line', 'SEPA CT VODAFONE', undefined, true],
    ['a creditor whose name has a number', '7-Eleven', '7-ELEVEN', false],
    ['a creditor whose name starts with a number', '24 Horas', '24 HORAS', false],
    ['a creditor whose name has one-letter words', 'C&A', 'C&A', false],
    ['a creditor whose name ends with "way"', 'Milky Way', 'MILKY WAY', false],
  ])('reads %s', (_label, merchant, description, expected) => {
    expect(counterpartyFromText(merchant, description)).toBe(expected);
  });
});
