import { describe, expect, it } from 'vitest';
import { germanWords, italianWords } from './search-tokenizer';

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
