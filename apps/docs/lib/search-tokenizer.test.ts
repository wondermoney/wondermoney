import { describe, expect, it } from 'vitest';
import { frenchWords, germanWords, italianWords } from './search-tokenizer';

describe('italianWords', () => {
  it('finds a word behind an elided article or preposition', () => {
    expect(italianWords("L'archiviazione dell’account, all'ultimo passaggio")).toEqual([
      'archiviazione',
      'account',
      'ultimo',
      'passaggio',
    ]);
  });

  it('folds accents and case', () => {
    expect(italianWords('Novità: perché È così')).toEqual(['novita', 'perche', 'e', 'cosi']);
  });

  it('keeps compounds, codes and names whole', () => {
    expect(italianWords("self-hosting CAMT.053 X-Accel 'po")).toEqual(['self-hosting', 'camt', '053', 'x-accel', 'po']);
    expect(italianWords('')).toEqual([]);
  });
});

describe('germanWords', () => {
  const stem = (word: string) => germanWords(word).join(' ');

  it('gives the forms of a word one stem', () => {
    for (const forms of [
      ['Konto', 'Kontos', 'Konten'],
      ['Saldo', 'Saldos', 'Salden'],
      ['Regel', 'Regeln'],
      ['Kategorie', 'Kategorien'],
      ['Einladung', 'Einladungen'],
      ['Transaktion', 'Transaktionen'],
      ['Passwort', 'Passwörter', 'Passwörtern'],
      ['Anhang', 'Anhänge', 'Anhängen'],
      ['Händler', 'Händlern', 'Händlers'],
      ['Ausweis', 'Ausweise', 'Ausweisen'],
      ['Steuer', 'Steuern'],
      ['geteiltes', 'geteilte', 'geteilten', 'geteiltem'],
      ['Budget', 'Budgets'],
    ]) {
      expect(new Set(forms.map(stem)).size, forms.join(', ')).toBe(1);
    }
  });

  it('keeps different words apart', () => {
    for (const [one, other] of [['Server', 'Service'], ['Konto', 'Kontrolle'], ['Karte', 'Kartei'], ['Steuer', 'Steuerung']]) {
      expect(stem(one!)).not.toBe(stem(other!));
    }
  });

  it('reads umlauts and ß however they are typed', () => {
    for (const forms of [['Übersicht', 'Uebersicht', 'ubersicht'], ['schließen', 'schliessen'], ['Gebühr', 'Gebuehr']]) {
      expect(new Set(forms.map(stem)).size, forms.join(', ')).toBe(1);
    }
    // "ue" and "ae" that are no umlaut stay findable, and distinct from one.
    expect(stem('Steuer')).toBe('steuer');
    expect(stem('Quelle')).toBe('quell');
  });

  it('finds the parts of a word with hyphens', () => {
    expect(germanWords('Enable-Banking-Schlüssel, API-Token')).toEqual(['enabl', 'banking', 'schlussel', 'api', 'tok']);
    expect(germanWords('')).toEqual([]);
  });
});

describe('frenchWords', () => {
  const stem = (word: string) => frenchWords(word).join(' ');

  it('gives the forms of a word one stem', () => {
    for (const forms of [
      ['compte', 'comptes', 'Comptes'],
      ['budget', 'budgets'],
      ['réseau', 'réseaux'],
      ['total', 'totaux', 'totale', 'totales'],
      ['mensuel', 'mensuelle', 'mensuels', 'mensuelles'],
      ['connecté', 'connectée', 'connectés', 'connectées'],
      ['partagé', 'partagée', 'partage'],
      ['catégorie', 'catégories', 'categorie'],
      ['bancaire', 'bancaires'],
      ['action', 'actions'],
    ]) {
      expect(new Set(forms.map(stem)).size, forms.join(', ')).toBe(1);
    }
  });

  it('keeps different words apart', () => {
    for (const [one, other] of [['compte', 'comptable'], ['serveur', 'service'], ['part', 'partage'], ['prêt', 'prévision'], ['cours', 'courtier']]) {
      expect(stem(one!)).not.toBe(stem(other!));
    }
  });

  it('finds a word behind an elided one, with either apostrophe', () => {
    expect(frenchWords("L'autorisation d’un jeton, jusqu’ici aujourd’hui")).toEqual([
      'autorisation',
      'un',
      'jeton',
      'ici',
      'aujourd',
      'hui',
    ]);
  });

  it('finds the parts of a word with hyphens, and reads œ as oe', () => {
    expect(frenchWords('auto-hébergé, e-mail, cœur')).toEqual(['auto', 'heberg', 'e', 'mail', 'coeur']);
    expect(frenchWords('')).toEqual([]);
  });
});
