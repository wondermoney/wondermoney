/**
 * This oracle owns the amount an imported row gets from the text a bank or budgeting file
 * wrote: `row.normalized.amount` from the OFX, CAMT.053, QIF, Actual and YNAB import adapters'
 * `parse`, or the row's refusal. It owns the functions that read those amounts.
 *
 * ```ts
 * ofxImportAdapter.parse(file)     // <TRNAMT>-1.250,00 in a file whose amounts use a comma for decimals → -1250
 * camt053ImportAdapter.parse(file) // <Amt Ccy="KWD">12.345</Amt> with <CdtDbtInd>DBIT                → -12.345
 * qifImportAdapter.parse(file)     // T1.000, and nothing in the file says which mark is decimal          → refused
 * actualImportAdapter.parse(file)  // -0.123456                                                          → -0.1235
 * ynabImportAdapter.parse(file)    // Outflow 1,234.50, Inflow empty                                       → -1234.5
 * actualImportAdapter.parse(file)  // 1,234,567 and 0,50                                                 → mixed_number_formats
 * ynabImportAdapter.parse(file)    // Outflow 1,234,56 beside valid amounts                             → unreadable row
 * ynabImportAdapter.parse(file)    // Outflow Rs.45.000, and nothing in the file says which mark is decimal → -45000
 * ```
 *
 * `1.250,00` is twelve hundred and fifty in every convention, and `1.000` is one or one
 * thousand depending on the file. A reader that settles each amount on its own gets the
 * first right and the second wrong a thousand times over; a reader that drops the comma it
 * does not expect turns `1.250,00` into 1.25.
 *
 * Two parts decide every amount. The file's decimal mark is the one its unambiguous amounts
 * state; an amount states it when it has both marks (the last one is decimal), repeats one
 * (that one groups thousands), or has one that is not followed by exactly three digits after
 * one to three leading digits (that one is decimal). The written value is then the amount
 * read with that mark, the other mark grouping thousands, with the file's sign.
 *
 * The laws:
 *
 * - Amount as written. For every OFX, CAMT.053, QIF, Actual and YNAB file and every amount it
 *   writes in one consistent convention (a dot or comma for decimals, optionally the other
 *   mark grouping thousands, a minus sign, brackets in a register, CAMT's CdtDbtInd, or
 *   YNAB's Outflow and Inflow with the other cell empty), the imported amount is the exact
 *   decimal written, with that sign, rounded only past four decimals, once, half away from
 *   zero; a register cell with no digits is refused as an unreadable amount. A currency beside
 *   a register amount (`$`, `Rs.`, `kr.`, `KWD`) is not part of the number, and neither are the
 *   dots of its abbreviation.
 *   `@wondermoney/shared/decimal`: "1.234,56" and "1,234.56" are 1234.56 in every locale;
 *   `lib/import/register-csv.ts`: "A minus sign or brackets make a cell negative", "an empty
 *   cell is zero, one with no digits is unreadable". Decision by nip10 (GitHub nip10),
 *   2026-12-04: an imported amount keeps the decimals the file states, up to the four the
 *   money columns store.
 * - Separator decided once per file, never guessed. For every file, the decimal mark is the
 *   one its unambiguous amounts state; when none states one, OFX and CAMT.053 use the dot
 *   their specifications define, Actual the dot its reader documents, and a QIF amount that
 *   could be read either way (`1.000`, `1,234`) is refused as an unreadable amount. In a YNAB
 *   register the one mark its amounts use groups thousands (issue #1740: `$45.000` is 45000),
 *   except that the dot stays the decimal when both marks appear, and in a currency with three
 *   decimals: the file's own when what it writes settles that (`$`, `KWD`), else the account's
 *   (no currency, or one several countries write, such as `﷼`). The decimal
 *   module: "Only '1,234' / '1.234' … is ambiguous … Without either, it is rejected." Decision
 *   by nip10 (GitHub nip10), 2026-12-04: importers read amounts with those rules, deciding
 *   the separator once per file.
 * - Conflicting register amounts. For every Actual or YNAB register whose unambiguous amounts
 *   indicate different decimal marks, parsing refuses the file with a `mixed_number_formats`
 *   error. Decision by nip10 (GitHub nip10), 2026-12-09.
 * - Malformed register grouping. A row with malformed comma or dot grouping is unreadable.
 *   It supplies no evidence about the file's decimal mark, and valid rows remain importable.
 *   Decision by nip10 (GitHub nip10), 2026-12-09.
 *
 * The model reads each generated amount text with the file's decided mark into an exact
 * decimal and rounds it with integers, never floats; it never calls production. Histories
 * are whole files in one of the five formats, in one convention, with one to eight amounts
 * that vary in size, grouping, decimals (none to six) and sign, a register's with a currency
 * before or after them and an account whose currency has two decimals or three. Constructed histories reach a
 * European OFX file, a three-decimal CAMT.053 amount, a QIF file of whole thousands with
 * nothing deciding, an ambiguous amount the rest of the file settles, and an amount past four
 * decimals. The driver records each row's amount (with -0 read as 0) or its refusal, in file
 * order. Register amounts (Actual and YNAB) are sometimes in brackets or have no digits.
 * For the conflict law, two amounts carry their own source conventions. The model compares the
 * declared marks and the driver observes the rejection code or the complete parsed amounts.
 *
 * Limits. Conflicting conventions and malformed comma or dot grouping are covered for Actual and
 * YNAB. CAMT.053 batch reconciliation is covered in camt-batch-amounts.oracle.ts. The generic
 * CSV importer, Actual's splits and every other field of a row are outside this oracle.
 */

import fc from 'fast-check';
import { differs, oracleProperty, pass } from '@tanstack/oracles';

import { actualImportAdapter } from '../lib/import/actual';
import { camt053ImportAdapter } from '../lib/import/camt053';
import { ofxImportAdapter } from '../lib/import/ofx';
import { qifImportAdapter } from '../lib/import/qif';
import { ynabImportAdapter } from '../lib/import/ynab';

type Format = 'ofx' | 'camt053' | 'qif' | 'actual' | 'ynab';
/** How a register (Actual, YNAB) writes the cell: as the amount, its negative in brackets, or text with no digits. */
type Cell = 'plain' | 'brackets' | 'unreadable';
type Amount = { int: number; frac: string; negative: boolean; grouped: boolean; cell: Cell };
/** The currencies a register writes beside its amounts, and whether each has three decimals; several currencies share the last two. */
const THREE_DECIMALS = { '$': false, 'Rs.': false, 'kr. ': false, 'EUR ': false, 'KWD ': true, 'د.ك.\u200f ': true, '﷼ ': 'unknown', 'Din. ': 'unknown' } as const;
type Currency = keyof typeof THREE_DECIMALS | '';
type FileHistory = {
  format: Format;
  comma: boolean;
  amounts: Amount[];
  currency: Currency;
  currencyLast: boolean;
  accountCurrency: '' | 'EUR' | 'KWD';
};
/** A file that names no currency, for an account whose currency is not known. */
const NO_CURRENCY = { currency: '', currencyLast: false, accountCurrency: '' } as const;
type FilePlan = FileHistory & { texts: string[] };
type Expected = Array<number | 'refused'>;

const DIGIT = fc.constantFrom('0', '1', '2', '3', '4', '5', '6', '7', '8', '9');

const amountArb: fc.Arbitrary<Amount> = fc.record({
  int: fc.oneof(fc.integer({ min: 1, max: 999 }), fc.integer({ min: 1, max: 999_999_999 })),
  frac: fc.oneof(fc.string({ unit: DIGIT, maxLength: 3 }), fc.string({ unit: DIGIT, minLength: 4, maxLength: 6 })),
  negative: fc.boolean(),
  grouped: fc.boolean(),
  cell: fc.oneof(
    { weight: 6, arbitrary: fc.constant<Cell>('plain') },
    { weight: 1, arbitrary: fc.constant<Cell>('brackets') },
    { weight: 1, arbitrary: fc.constant<Cell>('unreadable') }
  ),
});

const fileArb: fc.Arbitrary<FileHistory> = fc.record({
  format: fc.constantFrom<Format>('ofx', 'camt053', 'qif', 'actual', 'ynab'),
  comma: fc.boolean(),
  amounts: fc.array(amountArb, { minLength: 1, maxLength: 8 }),
  currency: fc.constantFrom<Currency>('', '$', 'Rs.', 'kr. ', 'EUR ', 'KWD ', 'د.ك.\u200f ', '﷼ ', 'Din. '),
  currencyLast: fc.boolean(),
  accountCurrency: fc.constantFrom<FileHistory['accountCurrency']>('', 'EUR', 'KWD'),
});

// ---------------------------------------------------------------------------------------
// Writing the file.
// ---------------------------------------------------------------------------------------

const marks = (comma: boolean) => (comma ? { decimal: ',', group: '.' } : { decimal: '.', group: ',' });

/** The magnitude as the file writes it, in its convention. */
function magnitudeText(a: Amount, comma: boolean): string {
  const { decimal, group } = marks(comma);
  const int = a.grouped ? String(a.int).replace(/\B(?=(\d{3})+(?!\d))/g, group) : String(a.int);
  return a.frac ? `${int}${decimal}${a.frac}` : int;
}

const day = (i: number) => String(i + 1).padStart(2, '0');

const isRegister = (format: Format) => format === 'actual' || format === 'ynab';

function fileBytes(plan: FilePlan): Uint8Array {
  const signed = (i: number) => `${plan.amounts[i]!.negative ? '-' : ''}${plan.texts[i]}`;
  /** A register cell: brackets for a negative, the text alone when it has no digits. */
  const registerCell = (i: number, magnitude: boolean) => {
    const a = plan.amounts[i]!;
    if (a.cell === 'unreadable') return plan.texts[i];
    const text = plan.currencyLast ? `${plan.texts[i]} ${plan.currency.trim()}` : `${plan.currency}${plan.texts[i]}`;
    if (magnitude || !a.negative) return text;
    return a.cell === 'brackets' ? `(${text})` : `-${text}`;
  };
  let text: string;
  switch (plan.format) {
    case 'ofx':
      text = `OFXHEADER:100\nDATA:OFXSGML\nVERSION:102\n\n<OFX>\n<BANKMSGSRSV1>\n<STMTTRNRS>\n<STMTRS>\n<CURDEF>EUR\n<BANKACCTFROM>\n<BANKID>1\n<ACCTID>2\n<ACCTTYPE>CHECKING\n</BANKACCTFROM>\n<BANKTRANLIST>\n${plan.texts
        .map((_, i) => `<STMTTRN>\n<TRNTYPE>OTHER\n<DTPOSTED>202603${day(i)}\n<TRNAMT>${signed(i)}\n<FITID>F${i}\n<NAME>SHOP ${i}\n</STMTTRN>`)
        .join('\n')}\n</BANKTRANLIST>\n</STMTRS>\n</STMTTRNRS>\n</BANKMSGSRSV1>\n</OFX>\n`;
      break;
    case 'camt053':
      text = `<?xml version="1.0" encoding="UTF-8"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08"><BkToCstmrStmt><GrpHdr><MsgId>M</MsgId><CreDtTm>2026-04-01T05:30:00+02:00</CreDtTm></GrpHdr><Stmt><Id>S</Id><Acct><Id><IBAN>DE89370400440532013000</IBAN></Id><Ccy>EUR</Ccy></Acct>${plan.texts
        .map(
          (t, i) =>
            `<Ntry><NtryRef>E${i}</NtryRef><Amt Ccy="EUR">${t}</Amt><CdtDbtInd>${plan.amounts[i]!.negative ? 'DBIT' : 'CRDT'}</CdtDbtInd><Sts><Cd>BOOK</Cd></Sts><BookgDt><Dt>2026-03-${day(i)}</Dt></BookgDt><AcctSvcrRef>R${i}</AcctSvcrRef></Ntry>`
        )
        .join('')}</Stmt></BkToCstmrStmt></Document>`;
      break;
    case 'qif':
      text = `!Type:Bank\n${plan.texts.map((_, i) => `D2026-03-${day(i)}\nT${signed(i)}\nPSHOP ${i}\n^`).join('\n')}\n`;
      break;
    case 'actual':
      // Quoted, so a comma decimal stays inside its cell.
      text = `Account,Date,Payee,Notes,Category,Amount,Split_Amount,Cleared\n${plan.texts
        .map((_, i) => `Checking,2026-03-${day(i)},Shop ${i},,,"${registerCell(i, false)}",0,Cleared`)
        .join('\n')}\n`;
      break;
    case 'ynab':
      // A negative amount is an outflow, a positive one an inflow; the other cell is empty.
      text = `"Account","Flag","Date","Payee","Category Group/Category","Category Group","Category","Memo","Outflow","Inflow","Cleared"\n${plan.texts
        .map((_, i) => {
          const cell = registerCell(i, true);
          const outflow = plan.amounts[i]!.negative ? cell : '';
          const inflow = plan.amounts[i]!.negative ? '' : cell;
          return `"Checking","","2026-03-${day(i)}","Shop ${i}","","","","","${outflow}","${inflow}","Cleared"`;
        })
        .join('\n')}\n`;
      break;
  }
  return new TextEncoder().encode(text);
}

// ---------------------------------------------------------------------------------------
// The model: the file's decided mark, then each amount read exactly.
// ---------------------------------------------------------------------------------------

type Reading = 'states nothing' | 'ambiguous' | { states: '.' | ',' };

/** What one magnitude says about the decimal mark on its own, by the decimal module's rules. */
function readingOf(text: string): Reading {
  const dots = text.split('.').length - 1;
  const commas = text.split(',').length - 1;
  if (dots === 0 && commas === 0) return 'states nothing';
  if (dots > 0 && commas > 0) return { states: text.lastIndexOf('.') > text.lastIndexOf(',') ? '.' : ',' };
  const mark = dots > 0 ? '.' : ',';
  if (dots + commas > 1) return { states: mark === '.' ? ',' : '.' };
  return /^[1-9]\d{0,2}[.,]\d{3}$/.test(text) ? 'ambiguous' : { states: mark };
}

/** The mark the file's unambiguous amounts state, else the format's default (none for QIF; for YNAB, see the law). */
function decidedMark(plan: FilePlan): '.' | ',' | undefined {
  for (const text of plan.texts) {
    const reading = readingOf(text);
    if (typeof reading === 'object') return reading.states;
  }
  if (plan.format === 'qif') return undefined;
  if (plan.format !== 'ynab') return '.';
  const byFile = plan.currency && written(plan) ? THREE_DECIMALS[plan.currency] : 'unknown';
  const threeDecimals = byFile === 'unknown' ? plan.accountCurrency === 'KWD' : byFile;
  const onlyDots = plan.texts.some((text) => text.includes('.')) && !plan.texts.some((text) => text.includes(','));
  return onlyDots && !threeDecimals ? ',' : '.';
}

/** Whether any cell holds an amount, and so the file's currency: a cell with no digits is written without it. */
const written = (plan: FilePlan) => plan.amounts.some((a) => a.cell !== 'unreadable');

/** The amount read with `mark` as the decimal, rounded once to four decimals, half away from zero. */
function exactAmount(text: string, mark: '.' | ',', negative: boolean): number {
  const group = mark === '.' ? ',' : '.';
  const [int, frac = ''] = text.split(group).join('').split(mark);
  let scaled = BigInt(`${int}${frac.slice(0, 4).padEnd(4, '0')}`);
  if (frac.length > 4 && frac[4]! >= '5') scaled += BigInt(1); // half or more of the fifth decimal: away from zero
  if (scaled === BigInt(0)) return 0;
  const ten4 = BigInt(10_000);
  return Number(`${negative ? '-' : ''}${scaled / ten4}.${String(scaled % ten4).padStart(4, '0')}`);
}

function expectedAmounts(plan: FilePlan): Expected {
  const mark = decidedMark(plan);
  return plan.texts.map((text, i) => {
    if (plan.amounts[i]!.cell === 'unreadable') return 'refused';
    if (mark === undefined && readingOf(text) === 'ambiguous') return 'refused';
    return exactAmount(text, mark ?? '.', plan.amounts[i]!.negative);
  });
}

// ---------------------------------------------------------------------------------------
// The driver.
// ---------------------------------------------------------------------------------------

const ADAPTERS = {
  ofx: ofxImportAdapter,
  camt053: camt053ImportAdapter,
  qif: qifImportAdapter,
  actual: actualImportAdapter,
  ynab: ynabImportAdapter,
} as const;

// ---------------------------------------------------------------------------------------
// One property per law, over the same files.
// ---------------------------------------------------------------------------------------

const AS_WRITTEN = 'amount as written';
const SEPARATOR = 'separator decided once per file';

const base = (g: FileHistory) => g.amounts[0]!.int;
const amount = (int: number, frac: string, negative: boolean, grouped: boolean, cell: Cell = 'plain'): Amount => ({ int, frac, negative, grouped, cell });

const constructed = [
  {
    name: 'plain two-decimal amounts',
    enters: ['two decimals'],
    build: (g: FileHistory): FileHistory => ({
      ...NO_CURRENCY,
      format: 'ofx',
      comma: false,
      amounts: [amount(1000 + (base(g) % 9000), '50', true, false), amount(1 + (base(g) % 999), '05', false, false)],
    }),
  },
  {
    name: 'European OFX',
    enters: ['comma decimals', 'grouped thousands', 'ofx'],
    build: (g: FileHistory): FileHistory => ({
      ...NO_CURRENCY,
      format: 'ofx',
      comma: true,
      amounts: [amount(1000 + (base(g) % 9_000_000), '00', true, true)],
    }),
  },
  {
    name: 'three decimals in CAMT.053',
    enters: ['three decimals', 'negative', 'camt053'],
    build: (g: FileHistory): FileHistory => ({
      ...NO_CURRENCY,
      format: 'camt053',
      comma: false,
      amounts: [amount(10 + (base(g) % 90), '345', true, false)],
    }),
  },
  {
    name: 'QIF whole thousands, nothing decides',
    enters: ['ambiguous, nothing decides', 'qif'],
    build: (g: FileHistory): FileHistory => ({
      ...NO_CURRENCY,
      format: 'qif',
      comma: false,
      amounts: [amount(1 + (base(g) % 999), '000', false, false)],
    }),
  },
  {
    name: 'ambiguous, settled by the file',
    enters: ['ambiguous, decided by the file', 'qif'],
    build: (g: FileHistory): FileHistory => ({
      ...NO_CURRENCY,
      format: 'qif',
      comma: true,
      amounts: [amount(1 + (base(g) % 999), '500', true, false), amount(1 + (base(g) % 99), '5', false, false)],
    }),
  },
  {
    name: 'past four decimals in Actual',
    enters: ['more than four decimals', 'negative', 'actual'],
    build: (g: FileHistory): FileHistory => ({
      ...NO_CURRENCY,
      format: 'actual',
      comma: false,
      amounts: [amount(1 + (base(g) % 999), '12345', true, false)],
    }),
  },
  {
    name: 'YNAB outflow and inflow',
    enters: ['ynab', 'negative', 'grouped thousands'],
    build: (g: FileHistory): FileHistory => ({
      ...NO_CURRENCY,
      format: 'ynab',
      comma: false,
      amounts: [amount(1000 + (base(g) % 9000), '50', true, true), amount(1 + (base(g) % 999), '25', false, false)],
    }),
  },
  {
    name: 'Actual three decimals, nothing decides',
    enters: ['ambiguous, nothing decides', 'actual'],
    build: (g: FileHistory): FileHistory => ({
      ...NO_CURRENCY,
      format: 'actual',
      comma: false,
      amounts: [amount(1 + (base(g) % 999), '234', true, false)],
    }),
  },
  {
    name: 'YNAB whole thousands with dots, nothing decides',
    enters: ['ynab dots group thousands', 'abbreviated currency'],
    build: (g: FileHistory): FileHistory => ({
      ...NO_CURRENCY,
      format: 'ynab',
      comma: true,
      amounts: [amount(1000 + (base(g) % 900_000), '', true, true), amount(1 + (base(g) % 999), '', false, false)],
      currency: 'Rs.',
    }),
  },
  {
    name: 'YNAB three-decimal currency in the file',
    enters: ['ynab three-decimal currency'],
    build: (g: FileHistory): FileHistory => ({
      ...NO_CURRENCY,
      format: 'ynab',
      comma: false,
      amounts: [amount(1 + (base(g) % 999), '234', true, false)],
      currency: 'KWD ',
      accountCurrency: 'EUR',
    }),
  },
  {
    name: 'YNAB three-decimal account currency',
    enters: ['ynab three-decimal currency'],
    build: (g: FileHistory): FileHistory => ({
      ...NO_CURRENCY,
      format: 'ynab',
      comma: false,
      amounts: [amount(1 + (base(g) % 999), '234', true, false), amount(1, '', false, false, 'unreadable')],
      accountCurrency: 'KWD',
    }),
  },
  {
    name: 'YNAB shared currency sign, the account decides',
    enters: ['ynab three-decimal currency', 'currency the account settles'],
    build: (g: FileHistory): FileHistory => ({
      ...NO_CURRENCY,
      format: 'ynab',
      comma: false,
      amounts: [amount(1 + (base(g) % 999), '234', true, false)],
      currency: '﷼ ',
      accountCurrency: 'KWD',
    }),
  },
  {
    name: 'YNAB file currency over the account currency',
    enters: ['ynab dots group thousands'],
    build: (g: FileHistory): FileHistory => ({
      ...NO_CURRENCY,
      format: 'ynab',
      comma: true,
      amounts: [amount(1000 + (base(g) % 900_000), '', true, true)],
      currency: '$',
      accountCurrency: 'KWD',
    }),
  },
  {
    name: 'YNAB ISO code over the account currency',
    enters: ['ynab dots group thousands'],
    build: (g: FileHistory): FileHistory => ({
      ...NO_CURRENCY,
      format: 'ynab',
      comma: true,
      amounts: [amount(1000 + (base(g) % 900_000), '', true, true)],
      currency: 'EUR ',
      accountCurrency: 'KWD',
    }),
  },
  {
    name: 'YNAB abbreviation over the account currency',
    enters: ['ynab dots group thousands'],
    build: (g: FileHistory): FileHistory => ({
      ...NO_CURRENCY,
      format: 'ynab',
      comma: true,
      amounts: [amount(1000 + (base(g) % 900_000), '', true, true)],
      currency: 'Rs.',
      accountCurrency: 'KWD',
    }),
  },
  {
    name: 'YNAB both marks before three digits',
    enters: ['ynab both marks, nothing decides'],
    build: (g: FileHistory): FileHistory => ({
      ...NO_CURRENCY,
      format: 'ynab',
      comma: false,
      amounts: [amount(1 + (base(g) % 999), '234', true, false), amount(1000 + (base(g) % 900_000), '', false, true)],
    }),
  },
  {
    name: 'register cells in brackets and without digits',
    enters: ['brackets', 'no digits', 'actual'],
    build: (g: FileHistory): FileHistory => ({
      ...NO_CURRENCY,
      format: 'actual',
      comma: false,
      amounts: [amount(1 + (base(g) % 999), '50', true, false, 'brackets'), amount(1 + (base(g) % 99), '10', false, false, 'unreadable')],
    }),
  },
];

const STATES = [
  'two decimals',
  'comma decimals',
  'grouped thousands',
  'three decimals',
  'more than four decimals',
  'negative',
  'ambiguous, nothing decides',
  'ambiguous, decided by the file',
  'ofx',
  'camt053',
  'qif',
  'actual',
  'ynab',
  'brackets',
  'no digits',
  'ynab dots group thousands',
  'ynab three-decimal currency',
  'ynab both marks, nothing decides',
  'abbreviated currency',
  'currency the account settles',
];

function reached(plan: FilePlan): string[] {
  const states = new Set<string>([plan.format]);
  const readings = plan.texts.map(readingOf);
  const decides = readings.some((r) => typeof r === 'object');
  plan.amounts.forEach((a, i) => {
    if (a.frac.length === 2) states.add('two decimals');
    if (a.frac.length === 3) states.add('three decimals');
    if (a.frac.length > 4) states.add('more than four decimals');
    if (a.frac && plan.comma) states.add('comma decimals');
    if (a.grouped && a.int >= 1000) states.add('grouped thousands');
    if (a.negative) states.add('negative');
    if (readings[i] === 'ambiguous') states.add(decides ? 'ambiguous, decided by the file' : 'ambiguous, nothing decides');
    if (a.cell === 'brackets' && a.negative) states.add('brackets');
    if (a.cell === 'unreadable') states.add('no digits');
  });
  if (plan.currency.includes('.') && written(plan)) states.add('abbreviated currency');
  if (plan.format === 'ynab' && !decides && readings.includes('ambiguous')) {
    const dots = plan.texts.some((text) => text.includes('.'));
    const commas = plan.texts.some((text) => text.includes(','));
    if (plan.currency && written(plan) && THREE_DECIMALS[plan.currency] === 'unknown') states.add('currency the account settles');
    if (dots && commas) states.add('ynab both marks, nothing decides');
    else if (dots) states.add(decidedMark(plan) === ',' ? 'ynab dots group thousands' : 'ynab three-decimal currency');
  }
  return [...states];
}

/** Registers alone write brackets, a currency or text with no digits; other formats write every amount plainly. */
const resolve = (h: FileHistory): FilePlan => {
  const amounts = h.amounts.map((a) => (isRegister(h.format) ? a : { ...a, cell: 'plain' as const }));
  const currency = isRegister(h.format) ? h.currency : '';
  return { ...h, amounts, currency, texts: amounts.map((a) => (a.cell === 'unreadable' ? 'n/a' : magnitudeText(a, h.comma))) };
};

const driver = async (plan: FilePlan, observe: (checkpoint: string, value: unknown) => void) => {
  try {
    const result = await ADAPTERS[plan.format].parse(fileBytes(plan), plan.accountCurrency ? { accountCurrency: plan.accountCurrency } : {});
    observe(
      'amounts',
      result.rows.map((row) => {
        const value = row.normalized?.amount;
        return typeof value === 'number' ? (value === 0 ? 0 : value) : 'refused';
      })
    );
  } catch (error) {
    observe('amounts', { threw: error instanceof Error ? `${error.name}: ${error.message}` : String(error) });
  }
};

const histories = {
  arbitrary: fileArb,
  runs: 60,
  fixedSeeds: [1, 2, 3],
  states: [...STATES],
  constructed,
};

const shiftFirstAmount = (trace: ReadonlyArray<{ checkpoint: string; value: unknown }>) =>
  trace.map((o) =>
    Array.isArray(o.value) && typeof o.value[0] === 'number'
      ? { ...o, value: [o.value[0] * 1000, ...o.value.slice(1)] }
      : o
  );

oracleProperty<FileHistory, Expected, FilePlan>({
  id: 'import amounts: amount as written',
  law: {
    statement:
      'For every OFX, CAMT.053, QIF, Actual and YNAB file and every amount it writes in one consistent convention (dot or comma decimals, optionally the other mark grouping thousands, a minus sign, brackets in a register, CdtDbtInd, or YNAB Outflow and Inflow with the other cell empty), the imported amount is the exact decimal written, with that sign, rounded only past four decimals, once, half away from zero; a register cell with no digits is refused as an unreadable amount. A currency beside a register amount is not part of the number, and neither are the dots of its abbreviation.',
    authority:
      'lib/decimal/index.ts module comment ("1.234,56" and "1,234.56" are 1234.56 in every locale); OFX TRNAMT and CAMT.053 Amt with CdtDbtInd; lib/import/register-csv.ts ("A minus sign or brackets make a cell negative"; "an empty cell is zero, one with no digits is unreadable"). Decision by nip10 (GitHub nip10), 2026-12-04: an imported amount keeps the decimals the file states, up to the four the money columns store. Issue #1740: Rs.500 is 500 and kr. 1.234,50 is 1234.50.',
    limits:
      'Each file uses one convention, so a register mark that repeats is not judged. The decimal mark of a file in which no amount states one is the next law; this law reads every amount with the file\'s decided mark. CAMT.053 transaction details, Actual splits and generic CSV are outside.',
  },
  owns: [
    'lib/import/amount.ts#fileDecimalSeparator',
    'lib/import/amount.ts#parseImportAmount',
    'lib/import/amount.ts#roundImportAmount',
    'lib/import/register-csv.ts#decimalSeparatorOf',
    'lib/import/register-csv.ts#parseRegisterAmount',
    'lib/import/register-csv.ts#withoutCurrencyDots',
    'lib/import/amount.ts#roundAmount',
  ],
  histories,
  resolve,
  model: (plan) => expectedAmounts(plan),
  reached: (plan) => reached(plan),
  driver,
  check: (_plan, observations, expected) => {
    const seen = observations.find((o) => o.checkpoint === 'amounts')?.value;
    // Refusing an ambiguous amount is the next law's; refusing a cell with no digits is this one's.
    const owed = expected.map((e, i) => (e === 'refused' && _plan.amounts[i]!.cell !== 'unreadable' && Array.isArray(seen) ? seen[i] : e));
    return differs('amounts', AS_WRITTEN, seen, owed) ?? pass;
  },
  calibrations: [
    {
      name: 'a thousand times off',
      law: AS_WRITTEN,
      history: { constructed: 'plain two-decimal amounts' },
      corrupt: shiftFirstAmount,
    },
  ],
});

oracleProperty<FileHistory, Expected, FilePlan>({
  id: 'import amounts: separator decided once per file',
  law: {
    statement:
      'For every file, the decimal mark is the one its unambiguous amounts state; when none states one, OFX, CAMT.053 and Actual use the dot, and a QIF amount that could be read either way (1.000, 1,234) is refused as an unreadable amount, never guessed. In a YNAB register the one mark its amounts use groups thousands, except that the dot stays the decimal when both marks appear, and in a currency with three decimals: the file\'s when the currency it writes settles that, else the account\'s.',
    authority:
      'lib/decimal/index.ts module comment: "Only \'1,234\' / \'1.234\' (one separator followed by exactly three digits) is ambiguous … Without either, it is rejected"; the OFX and CAMT.053 specifications\' decimal point; lib/import/register-csv.ts decimalSeparatorOf\'s documented default. Decision by nip10 (GitHub nip10), 2026-12-04: importers decide the separator once per file and refuse rather than guess. Issue #1740: a YNAB register whose every mark sits before exactly three digits groups thousands ($45.000 is 45000), three-decimal currencies apart.',
    limits: 'Each file uses one convention, so amounts never state different marks.',
  },
  owns: [
    'lib/import/amount.ts#fileDecimalSeparator',
    'lib/import/amount.ts#parseImportAmount',
    'lib/import/amount.ts#roundImportAmount',
    'lib/import/register-csv.ts#decimalSeparatorOf',
    'lib/import/register-csv.ts#parseRegisterAmount',
    'lib/import/register-csv.ts#undecidedBudgetSeparator',
    'lib/import/amount.ts#roundAmount',
  ],
  histories,
  resolve,
  model: (plan) => expectedAmounts(plan),
  reached: (plan) => reached(plan),
  driver,
  check: (plan, observations, expected) => {
    const seen = observations.find((o) => o.checkpoint === 'amounts')?.value;
    // This law decides which amounts are refused, and the reading of every ambiguous amount.
    const ambiguous = plan.texts.map((t) => readingOf(t) === 'ambiguous');
    const pick = (values: unknown) =>
      Array.isArray(values) ? values.map((v, i) => (ambiguous[i] || v === 'refused' ? v : 'read')) : values;
    return differs('amounts', SEPARATOR, pick(seen), pick(expected)) ?? pass;
  },
  calibrations: [
    {
      name: 'an unambiguous amount refused',
      law: SEPARATOR,
      history: { constructed: 'plain two-decimal amounts' },
      corrupt: (trace) => trace.map((o) => (Array.isArray(o.value) ? { ...o, value: o.value.map(() => 'refused') } : o)),
    },
  ],
});

const CONFLICTING_FORMATS = 'conflicting register formats are refused';
type RegisterFormats = {
  firstComma: boolean;
  format: 'actual' | 'ynab';
  groupedWhole: boolean;
  major: number;
  minor: number;
  secondComma: boolean;
};
type RegisterFormatResult = (number | undefined)[] | { errorCode: string };

function renderRegisterAmounts(history: RegisterFormats): Uint8Array {
  // Even the smallest grouped whole has two separators and states its convention.
  const first = amount(history.major, history.groupedWhole ? '' : '25', false, history.groupedWhole);
  const second = amount(0, String(history.minor).padStart(2, '0'), false, false);
  const texts = [magnitudeText(first, history.firstComma), magnitudeText(second, history.secondComma)];
  return fileBytes({ ...NO_CURRENCY, amounts: [first, second], comma: history.firstComma, format: history.format, texts });
}

oracleProperty<RegisterFormats, RegisterFormatResult>({
  id: 'import amounts: conflicting register formats are refused',
  law: {
    statement: 'For every Actual or YNAB register whose unambiguous amounts indicate different decimal marks, parsing refuses the file with a mixed_number_formats error. A register whose amounts agree about the mark imports its stated values.',
    authority: 'Decision by nip10 (GitHub nip10), 2026-12-09: reject a register with conflicting amount formats and explain why. The existing amount-as-written law applies to consistent registers.',
    limits: 'Actual and YNAB registers. Amounts state a decimal mark with two fractional digits or a grouping mark with two thousands separators. Malformed cells and split transactions are outside this property.',
  },
  owns: ['lib/import/register-csv.ts#decimalSeparatorOf'],
  histories: {
    arbitrary: fc.record({
      firstComma: fc.boolean(),
      format: fc.constantFrom<RegisterFormats['format']>('actual', 'ynab'),
      groupedWhole: fc.boolean(),
      major: fc.integer({ min: 1_000_000, max: 999_999_999 }),
      minor: fc.integer({ min: 1, max: 99 }),
      secondComma: fc.boolean(),
    }),
    runs: 40,
    fixedSeeds: [1, 2, 3],
    states: ['conflicting Actual amounts', 'conflicting YNAB amounts', 'conflicting grouping mark', 'consistent comma', 'consistent point'],
    constructed: [
      {
        name: 'conflicting Actual amounts',
        enters: ['conflicting Actual amounts', 'conflicting grouping mark'],
        build: (base): RegisterFormats => ({ ...base, firstComma: false, format: 'actual', groupedWhole: true, secondComma: true }),
      },
      {
        name: 'conflicting YNAB amounts',
        enters: ['conflicting YNAB amounts'],
        build: (base): RegisterFormats => ({ ...base, firstComma: true, format: 'ynab', groupedWhole: false, secondComma: false }),
      },
      {
        name: 'consistent comma',
        enters: ['consistent comma'],
        build: (base): RegisterFormats => ({ ...base, firstComma: true, secondComma: true }),
      },
      {
        name: 'consistent point',
        enters: ['consistent point'],
        build: (base): RegisterFormats => ({ ...base, firstComma: false, secondComma: false }),
      },
    ],
  },
  // Use the source conventions and amounts, independent of how production reads their text.
  model: (plan) => plan.firstComma === plan.secondComma
    ? [plan.major + (plan.groupedWhole ? 0 : 0.25), plan.minor / 100]
    : { errorCode: 'mixed_number_formats' },
  reached: (plan) => {
    if (plan.firstComma === plan.secondComma) return [plan.firstComma ? 'consistent comma' : 'consistent point'];
    const format = plan.format === 'actual' ? 'conflicting Actual amounts' : 'conflicting YNAB amounts';
    return plan.groupedWhole ? [format, 'conflicting grouping mark'] : [format];
  },
  driver: async (plan, observe) => {
    try {
      const result = await ADAPTERS[plan.format].parse(renderRegisterAmounts(plan), {});
      observe('file result', result.rows.map((row) => row.normalized?.amount));
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? String(error.code) : 'unrecognized error';
      observe('file result', { errorCode: code });
    }
  },
  check: (_plan, observations, expected) =>
    differs('file result', CONFLICTING_FORMATS, observations.find((o) => o.checkpoint === 'file result')?.value, expected) ?? pass,
  calibrations: [
    {
      name: 'falls back to point on a conflicting file',
      law: CONFLICTING_FORMATS,
      history: { constructed: 'conflicting Actual amounts' },
      corrupt: (trace, plan) => trace.map((o) => ({ ...o, value: [plan.major, plan.minor] })),
    },
    {
      name: 'rejects a consistent file',
      law: CONFLICTING_FORMATS,
      history: { constructed: 'consistent comma' },
      corrupt: (trace) => trace.map((o) => ({ ...o, value: { errorCode: 'mixed_number_formats' } })),
    },
  ],
});

type MalformedGrouping = 'short group' | 'short group before decimals' | 'trailing group mark' | 'trailing opposite mark' | 'repeated decimal mark';
type GroupingHistory = {
  comma: boolean;
  first: number;
  format: 'actual' | 'ynab';
  last: number;
  malformed: MalformedGrouping;
  middle: number;
  negative: boolean;
};
type GroupingResult = (number | 'Unreadable amount')[];

const MALFORMED_GROUPING = 'malformed register grouping is unreadable';

function registerWithMalformedGrouping(h: GroupingHistory): Uint8Array {
  const { decimal, group } = marks(h.comma);
  const grouped = `${h.first}${group}${String(h.middle).padStart(3, '0')}${group}${h.last}`;
  const malformed = {
    'short group': `${h.first}${group}${h.middle}${group}${h.last}`,
    'short group before decimals': `${h.first}${group}${h.middle}${decimal}50`,
    'trailing group mark': `${grouped}${group}`,
    'trailing opposite mark': `${grouped.split(group).join(decimal)}${decimal}`,
    'repeated decimal mark': `${h.first}${group}${h.last}${decimal}5${decimal}0`,
  }[h.malformed];
  return fileBytes({
    ...NO_CURRENCY,
    amounts: [amount(0, '', h.negative, false), amount(0, '', false, false), amount(0, '', false, false), amount(0, '', false, false)],
    comma: h.comma,
    format: h.format,
    texts: [malformed, `00${grouped}`, `0${decimal}50`, `$0007${decimal}`],
  });
}

oracleProperty<GroupingHistory, GroupingResult>({
  id: 'import amounts: malformed register grouping is unreadable',
  law: {
    statement: 'For every Actual or YNAB register with a malformed dot or comma group in a transaction amount beside valid amounts in one convention, that row has an unreadable amount. It cannot determine the convention, and the valid rows retain their stated amounts.',
    authority: 'Decision by nip10 (GitHub nip10), 2026-12-09: flag the row as unreadable and let valid rows import. lib/decimal/index.ts: thousands groups must be well formed.',
    limits: 'Grouping by dots or commas in Actual and YNAB transaction amounts. This property excludes split transactions and grouping by spaces or apostrophes.',
  },
  owns: ['lib/import/register-csv.ts#parseRegisterAmount', 'lib/import/register-csv.ts#decimalSeparatorOf', 'lib/import/register-csv.ts#numberPart'],
  histories: {
    arbitrary: fc.record({
      comma: fc.boolean(),
      first: fc.integer({ min: 1, max: 9 }),
      format: fc.constantFrom<GroupingHistory['format']>('actual', 'ynab'),
      last: fc.integer({ min: 100, max: 999 }),
      malformed: fc.constantFrom<MalformedGrouping>('short group', 'short group before decimals', 'trailing group mark', 'trailing opposite mark', 'repeated decimal mark'),
      middle: fc.integer({ min: 10, max: 99 }),
      negative: fc.boolean(),
    }),
    constructed: [
      { name: 'malformed Actual outflow', enters: ['actual', 'short group'], build: (h) => ({ ...h, comma: true, format: 'actual', malformed: 'short group', negative: true }) },
      { name: 'malformed YNAB outflow', enters: ['ynab', 'short group before decimals'], build: (h) => ({ ...h, comma: false, format: 'ynab', malformed: 'short group before decimals', negative: true }) },
      { name: 'empty group at end of amount', enters: ['trailing group mark'], build: (h) => ({ ...h, malformed: 'trailing group mark' }) },
      { name: 'bad trailing mark cannot decide the file', enters: ['trailing opposite mark'], build: (h) => ({ ...h, malformed: 'trailing opposite mark' }) },
      { name: 'two decimal marks', enters: ['repeated decimal mark'], build: (h) => ({ ...h, malformed: 'repeated decimal mark' }) },
    ],
    fixedSeeds: [1, 2, 3],
    runs: 40,
    states: ['actual', 'ynab', 'short group', 'short group before decimals', 'trailing group mark', 'trailing opposite mark', 'repeated decimal mark'],
  },
  reached: (h) => [h.format, h.malformed],
  model: (h) => ['Unreadable amount', h.first * 1_000_000 + h.middle * 1000 + h.last, 0.5, 7],
  driver: async (h, observe) => {
    const result = await ADAPTERS[h.format].parse(registerWithMalformedGrouping(h), {});
    observe('rows', result.rows.map((row) => row.normalized?.amount ?? row.error));
  },
  check: (_h, observations, expected) =>
    differs('rows', MALFORMED_GROUPING, observations.find((o) => o.checkpoint === 'rows')?.value, expected) ?? pass,
  calibrations: [
    {
      name: 'turns an unreadable amount into a payment',
      law: MALFORMED_GROUPING,
      history: { constructed: 'malformed Actual outflow' },
      corrupt: (trace, h) => trace.map((o) => Array.isArray(o.value) ? { ...o, value: [-Number(`${h.first}${h.middle}${h.last}`), ...o.value.slice(1)] } : o),
    },
  ],
});
