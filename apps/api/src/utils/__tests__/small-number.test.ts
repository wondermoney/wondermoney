import { describe, expect, it } from 'vitest';

import { isSmallNumber } from '../small-number';

describe('isSmallNumber', () => {
  it.each(['0', '1', '001', '1.0', '1,00', '1.', '1)', '#1', 'n.º 7', '1,000', '12.345', '1 048 576', '88213'])('takes %j for a number a count of rows gives', (value) => { expect(isSmallNumber(value)).toBe(true); });
  it.each(['', '1048577', '20260102', '0000000123', 'A1', '1-2', '1.5', '-1', 'TX 1', '3f2a'])('takes %j for an id of the source', (value) => { expect(isSmallNumber(value)).toBe(false); });
});
