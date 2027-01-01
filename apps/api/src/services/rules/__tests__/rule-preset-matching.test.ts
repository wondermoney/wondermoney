import { getRulePreset } from '@wondermoney/shared';
import { describe, expect, it } from 'vitest';

import { type EvaluableRule, evaluateRules } from '@service/rules/rule-engine';
import type { RuleCondition } from '@service/rules/rule-schema';

/*
 * A preset rule finds its text anywhere in the bank's line, inside other words too, and cannot ask
 * for a whole word. These lines hold the presets to both sides of that: the shop is recognised as a
 * statement writes it (capitals, no accents), and a surname, a street or an ordinary word that
 * contains a shop's name is left alone.
 */

/** The names of the preset's rules that match a line with this text, money out unless said otherwise. */
function matched(code: string, text: string, direction: 'in' | 'out' = 'out'): string[] {
  const rules = getRulePreset(code)?.rules ?? [];
  const evaluable = rules.map((rule, index): EvaluableRule => ({
    actions: [], active: true, conditions: rule.conditions as RuleCondition[], match: rule.match ?? 'all', ownerAppuserKey: 1, position: index, ruleKey: index, stopProcessing: false, tenantKey: 1,
  }));
  const { matchedRuleKeys } = evaluateRules(evaluable, {
    account: { accountKey: 1, isPrivate: false, ownerAppuserKey: 1 }, amount: direction === 'out' ? -20 : 20, categoryKey: null, currency: 'EUR', description: text, hidden: false, merchant: null, notes: null, rawDescription: text, reviewed: false, tagKeys: [], tenantKey: 1, transactionKey: 1, transactionType: null, userEdited: { category: false, description: false, merchant: false },
  });
  return matchedRuleKeys.map((key) => rules[key]?.name ?? '');
}

describe.each(['fr-FR', 'de-DE'])('%s repayments between people', (code) => {
  it.each(['VIR INST', 'WERO', 'ÜBERWEISUNG', 'UEBERWEISUNG', 'TRANSFER'])('leaves %s alone even with a shop in the memo', (rail) => {
    expect(matched(code, rail + ' ALEX MARTIN NETFLIX')).toEqual([]);
  });
});

describe('the French preset', () => {
  it.each([
    ['CARTE 12/03 CARREFOUR CITY PARIS', 'Carrefour'],
    ['PAIEMENT CB E.LECLERC NANTES', 'E.Leclerc'],
    ['CB E.LECLERC SOMME', 'E.Leclerc'],
    ['CB UBER *EATS', 'Uber Eats'],
    ['CB UBER EATS', 'Uber Eats'],
    ['CARTE INTERMARCHE LYON', 'Intermarché'],
    ['CB AUCHAN DRIVE', 'Auchan'],
    ['CB PICARD SURGELES 0456', 'Picard Surgelés'],
    ['CARTE TOTALENERGIES RELAIS DU LAC', 'TotalEnergies'],
    ['SNCF CONNECT', 'SNCF'],
    ['CB RATP PARIS', 'RATP'],
    ['PRLV SEPA FREE MOBILE', 'Free Mobile'],
    ['PRLV SEPA SFR', 'SFR'],
    ['PRLV SEPA BOUYGUES TELECOM', 'Bouygues Telecom'],
    ['PRLV SEPA EDF CLIENTS PARTICULIERS', 'EDF'],
    ['PRLV SEPA ENGIE', 'Engie'],
    ['PRLV SEPA VEOLIA EAU', 'Veolia'],
    ['CB PHARMACIE DU MARCHE', 'Pharmacie'],
    ['PRLV SEPA MAIF', 'MAIF'],
    ['PRLV SEPA DGFIP IMPOT', 'DGFiP'],
  ])('recognises "%s"', (text, name) => {
    expect(matched('fr-FR', text)).toEqual([name]);
  });

  it('recognises a salary and an unemployment benefit coming in, and neither going out', () => {
    expect(matched('fr-FR', 'VIR SALAIRE MARS', 'in')).toEqual(['Salaire']);
    expect(matched('fr-FR', 'VIR SEPA FRANCE TRAVAIL', 'in')).toEqual(['France Travail']);
    expect(matched('fr-FR', 'VIR SALAIRE NOUNOU')).toEqual([]);
  });

  it.each([
    'VIR SEPA MARIE LECLERC',
    'VIR INST CLAIRE.LECLERC',
    'VIR SEPA ALICE.LECLERC',
    'WERO ALICE.LECLERC',
    'VIREMENT MARIE AUCHANT',
    'VIR SEPA MARIE AUCHANT',
    'VIR INST LEA LIDL',
    'VIR SEPA MME.LECLERC',
    'VIR INST PAUL DURAND BOUSFRPPXXX',
    'VIR SEPA PAUL DURAND BREDFRPPXXX',
    'VIR SEPA M E.LECLERC',
    'VIR SEPA M. E.LECLERC',
    'VIR INST MARIE.LECLERC',
    'VIR INST MME E.LECLERC',
    'VIR SEPA MARC FAUCHAND',
    'VIR SEPA LEA GAUCHAND',
    'VIR SEPA SOPHIE MAIFFRET',
    'HAUSFRAU',
    'ANTRAGSFRIST',
    'VIR INST PAUL KANNENGIESSER',
    'VIR INST PAUL KANNENGIEẞER',
    'VIR SEPA LEA MAIFELD',
    'CB HOTEL GARNAT-SUR-ENGIEVRE',
    'CB THEATER WINTERMÄRCHEN',
    'PRÉLÈVEMENT TOTALENERGIES',
    'CB HOTEL LE CARREFOUR',
    'CB RESTAURANT AU CARREFOUR',
    'CB CARREFOUR DE L EUROPE',
    'CB CARREFOUR STATION SERVICE',
    'CB AUCHAN CARBURANT',
    'CB CARREFOUR VOYAGES',
    'PRLV AUCHAN ASSURANCES',
    'PRLV SEPA TOTALENERGIES',
    'TOTALENERGIES GAZ',
    'VIR SEPA JEAN PICARD',
    'VIR SEPA ROBERT REDFORD',
    'VIR SEPA GERALDINE MARTIN',
    'CB HOTEL BEDFORD',
    'CB RESTAURANT L ORANGE BLEUE',
    'CB BOULANGERIE DU CARREFOUR',
    'PRLV SEPA CARREFOUR BANQUE',
    'CB FRAIS TRANSFRONTALIERS',
    'CB STRATPLAN CONSEIL',
    'PRLV SEPA TOTALENERGIES ELECTRICITE ET GAZ',
    'CB CASINO DE DEAUVILLE',
    'CB TOTAL FREE ACTION',
    'RETRAIT DAB CAFE DE LA POSTE',
  ])('leaves "%s" alone', (text) => {
    expect(matched('fr-FR', text)).toEqual([]);
    expect(matched('fr-FR', text, 'in')).toEqual([]);
  });
});

describe('the German preset', () => {
  it.each([
    ['REWE SAGT DANKE 12345', 'REWE'],
    ['EDEKA MUELLER BERLIN', 'EDEKA'],
    ['LIDL SAGT DANKE', 'Lidl'],
    ['ALDI SUED SAGT DANKE', 'Aldi Süd'],
    ['ALDI SÜD SAGT DANKE', 'Aldi Süd'],
    ['ALDI NORD SAGT DANKE', 'Aldi Nord'],
    ['DM DROGERIE MARKT', 'dm'],
    ['DM DROGERIEMARKT', 'dm'],
    ['KAUFLAND STUTTGART', 'Kaufland'],
    ['PENNY MARKT GMBH', 'Penny'],
    ['NETTO MARKEN-DISCOUNT 4711', 'Netto Marken-Discount'],
    ['DM-DROGERIE MARKT SAGT DANKE', 'dm'],
    ['DIRK ROSSMANN GMBH', 'Rossmann'],
    ['ARAL TANKSTELLE SCHMIDT', 'Tankstelle'],
    ['DB VERTRIEB GMBH', 'Deutsche Bahn'],
    ['TELEKOM DEUTSCHLAND GMBH', 'Telekom'],
    ['VODAFONE GMBH', 'Vodafone'],
    ['TELEFONICA GERMANY GMBH + CO. OHG', 'O2'],
    ['E.ON ENERGIE DEUTSCHLAND GMBH', 'E.ON'],
    ['VATTENFALL EUROPE SALES GMBH', 'Vattenfall'],
    ['BEITRAGSNR. 123456789 WWW.RUNDFUNKBEITRAG.DE', 'Rundfunkbeitrag'],
    ['LIEFERANDO.DE', 'Lieferando'],
    ['STERN APOTHEKE', 'Apotheke'],
    ['HUK-COBURG VERSICHERUNG', 'HUK-COBURG'],
    ['FINANZAMT MUENCHEN', 'Finanzamt'],
  ])('recognises "%s"', (text, name) => {
    expect(matched('de-DE', text)).toEqual([name]);
  });

  it('recognises a salary and a child benefit coming in, and neither going out', () => {
    expect(matched('de-DE', 'LOHN/GEHALT MAERZ', 'in')).toEqual(['Gehalt']);
    expect(matched('de-DE', 'BUNDESAGENTUR FUER ARBEIT - FAMILIENKASSE', 'in')).toEqual(['Familienkasse']);
    expect(matched('de-DE', 'GEHALT HAUSHALTSHILFE')).toEqual([]);
  });

  it.each([
    'UEBERWEISUNG PETER DREWES',
    'UEBERWEISUNG ANNA GREWE',
    'UEBERWEISUNG ANNA LIDL',
    'ÜBERWEISUNG ANNA LIDL',
    'WERO MIRA REWE',
    'UEBERWEISUNG JENS REWERTS',
    'UEBERWEISUNG TIM SCHREWE',
    'UEBERWEISUNG ANNA GARIBALDI SUED',
    'BREWERY TAPROOM BERLIN',
    'UEBERWEISUNG SABINE GROSSMANN',
    'UEBERWEISUNG KARL ROSSMANN',
    'UEBERWEISUNG PENNY SCHULZ',
    'UEBERWEISUNG ANNA GARIBALDI',
    'REAL MADRID FANSHOP',
    'RECHNUNG 4711 NETTO 20,00',
    'DEUTSCHE POST AG',
    'DEUTSCHE APOTHEKER- UND AERZTEBANK',
    'UNTERHALT MAERZ',
    'KAUTION EINGEHALTEN DANKE',
    'BELOHNUNG FUNDBUERO',
    'SHOPPE.ONLINE',
  ])('leaves "%s" alone', (text) => {
    expect(matched('de-DE', text)).toEqual([]);
    expect(matched('de-DE', text, 'in')).toEqual([]);
  });
});
