import { describe, expect, it } from 'vitest';
import { italianWords } from './search-tokenizer';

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
