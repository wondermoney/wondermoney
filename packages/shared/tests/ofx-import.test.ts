import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { isOfxFile, ofxImportAdapter } from '../lib/import/ofx';

/*
 * The OFX/QFX reader: OFX 1.x SGML (unclosed aggregates), OFX 2.x XML, the header's encoding
 * (Windows-1252 here), FITIDs that are empty or repeated, a file with two accounts, and the
 * statements it skips with a warning.
 */
const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures', 'ofx', name));

const parse = (name: string) => ofxImportAdapter.parse(new Uint8Array(fixture(name)), {});

const rowsOf = (result: Awaited<ReturnType<typeof parse>>) =>
  result.rows.map((row) => ({
    amount: row.normalized?.amount,
    date: row.normalized?.date.slice(0, 10),
    description: row.normalized?.description,
    externalId: row.normalized?.externalId,
    merchant: row.normalized?.merchant,
    sourceAccountLabel: row.normalized?.sourceAccountLabel,
    trusted: row.normalized?.externalIdTrusted,
  }));

describe('OFX 1.x (SGML)', () => {
  it('reads every STMTTRN with the sign and date the file states', async () => {
    const result = await parse('statement-sgml.ofx');

    expect(result.sourceAccounts).toEqual([]);
    expect(rowsOf(result)).toEqual([
      { amount: -42.5, date: '2026-09-02', description: 'Groceries', externalId: 'fitid:202609020001', merchant: 'CONTINENTE MATOSINHOS', sourceAccountLabel: undefined, trusted: true },
      { amount: 1500, date: '2026-09-05', description: 'September salary', externalId: 'fitid:202609050002', merchant: 'SALARIO ACME LDA', sourceAccountLabel: undefined, trusted: true },
      { amount: -12.3, date: '2026-09-07', description: 'Pharmacy', externalId: 'fitid:202609070003', merchant: 'FARMACIA CENTRAL', sourceAccountLabel: undefined, trusted: true },
    ]);
  });

  it('takes the merchant from PAYEE/NAME when NAME is nested', async () => {
    const result = await parse('statement-sgml.ofx');

    expect(result.rows[2]?.normalized?.merchant).toBe('FARMACIA CENTRAL');
  });
});

describe('OFX 2.x (XML)', () => {
  it('reads the same rows from a closed-tag document', async () => {
    const result = await parse('statement-xml.ofx');

    expect(rowsOf(result)).toEqual([
      { amount: -7.8, date: '2026-09-03', description: 'Morning coffee', externalId: 'fitid:XML-0001', merchant: 'CAFE BOAVISTA', sourceAccountLabel: undefined, trusted: true },
      { amount: 25, date: '2026-09-11', description: 'Book refund', externalId: 'fitid:XML-0002', merchant: 'LIVRARIA LELLO', sourceAccountLabel: undefined, trusted: true },
    ]);
  });
});

describe('encodings', () => {
  it('keeps accented payee names intact in a Windows-1252 file', async () => {
    const result = await parse('statement-cp1252.ofx');

    expect(result.rows.map((row) => row.normalized?.merchant)).toEqual(['PADARIA SÃO JOÃO', 'MERCEARIA AÇÚCAR']);
    expect(result.rows[0]?.normalized?.description).toBe('Café e pastelaria');
    expect(result.rows[1]?.normalized?.description).toBe('Compra de açúcar');
  });
});

describe('the charset the header declares', () => {
  const NAME = 'Café Ñandú';
  /** An SGML statement whose one payee is the given bytes. */
  const merchantOf = async (header: string, name: Uint8Array) => {
    const file = Buffer.concat([
      Buffer.from(`${header}\n\n<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>EUR<BANKTRANLIST><STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260115<TRNAMT>-100.00<FITID>a<NAME>`),
      name,
      Buffer.from('</STMTTRN></BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>'),
    ]);
    const result = await ofxImportAdapter.parse(new Uint8Array(file), {});
    expect(result.rows[0]?.normalized).toMatchObject({ amount: -100, externalId: 'fitid:a' });
    return result.rows[0]?.normalized?.merchant;
  };
  const sgml = (charset: string, encoding = 'USASCII') => `OFXHEADER:100\nDATA:OFXSGML\nENCODING:${encoding}\nCHARSET:${charset}`;
  const latin1 = Buffer.from(NAME, 'latin1');
  const utf8 = Buffer.from(NAME, 'utf8');

  it.each(['850', 'CP850', 'cp-850', 'IBM850'])('reads code page 850 (%s)', async (charset) => {
    expect(await merchantOf(sgml(charset), Buffer.from([0x43, 0x61, 0x66, 0x82, 0x20, 0xa5, 0x61, 0x6e, 0x64, 0xa3]))).toBe(NAME);
    expect(await merchantOf(sgml(charset), Buffer.from([0x80, 0xc7, 0xd5, 0xe4, 0xfd]))).toBe('ÇÃıõ²');
  });

  it.each(['437', 'CP437', 'cp-437', 'IBM437'])('reads code page 437 (%s)', async (charset) => {
    expect(await merchantOf(sgml(charset), Buffer.from([0x43, 0x61, 0x66, 0x82, 0x20, 0xa5, 0x61, 0x6e, 0x64, 0xa3]))).toBe(NAME);
    // Where it parts from code page 850: 0x9b is the cent sign, 0xe1 the sharp s.
    expect(await merchantOf(sgml(charset), Buffer.from([0x9b, 0x9d, 0xe1, 0xfd]))).toBe('¢¥ß²');
  });

  it.each(['1252', 'CP1252', 'WINDOWS-1252', '8859-1', 'ISO-8859-1', 'ISO8859-1', 'LATIN1', 'LATIN-1', '28591'])('reads Western European text (%s)', async (charset) => {
    expect(await merchantOf(sgml(charset), latin1)).toBe(NAME);
  });

  it.each(['8859-15', 'ISO-8859-15', 'ISO8859-15', '28605'])('reads ISO-8859-15 with its euro sign (%s)', async (charset) => {
    expect(await merchantOf(sgml(charset), Buffer.concat([latin1, Buffer.from([0x20, 0xa4])]))).toBe(`${NAME} €`);
  });

  it('reads the other Windows code pages', async () => {
    expect(await merchantOf(sgml('1250'), Buffer.from([0xa3, 0xf3, 0x64, 0xbc]))).toBe('ŁódĽ');
  });

  it.each([
    ['874', [0xa1, 0xd2], 'กา'],
    ['WINDOWS-874', [0xa1, 0xd2], 'กา'],
    ['949', [0xb0, 0xa1], '가'],
    ['CP949', [0xb0, 0xa1], '가'],
    ['932', [0x82, 0xa0], 'あ'],
    ['936', [0xd6, 0xd0], '中'],
    ['950', [0xa4, 0xa4], '中'],
    ['CP866', [0x80], 'А'],
  ])('reads the Asian and Cyrillic code pages (%s)', async (charset, bytes, text) => {
    expect(await merchantOf(sgml(charset), Buffer.from(bytes))).toBe(text);
    expect(await merchantOf(`<?xml version="1.0" encoding="${charset}"?>`, Buffer.from(bytes))).toBe(text);
  });

  it.each(['1252', '850', 'UTF-16'])('reads a file with a UTF-8 byte-order mark as UTF-8, whatever it declares (%s)', async (charset) => {
    expect(await merchantOf(`\ufeff${sgml(charset)}`, utf8)).toBe(NAME);
  });

  it.each(['65001', 'UTF-8', 'UTF8'])('reads UTF-8 (%s)', async (charset) => {
    expect(await merchantOf(sgml(charset), utf8)).toBe(NAME);
  });

  it.each(['NONE', '', 'ASCII', '99999', 'UTF-16', 'UTF-7', 'made up!'])('reads a charset that names no decoder (%s) as UTF-8 when it is valid, else Windows-1252', async (charset) => {
    expect(await merchantOf(sgml(charset), utf8)).toBe(NAME);
    expect(await merchantOf(sgml(charset), latin1)).toBe(NAME);
  });

  it('reads the encoding an XML document declares the same way', async () => {
    expect(await merchantOf('<?xml version="1.0" encoding="ISO-8859-15"?>', Buffer.from([0xa4]))).toBe('€');
    expect(await merchantOf('<?xml version="1.0" encoding="cp850"?>', Buffer.from([0x82]))).toBe('é');
    expect(await merchantOf('<?xml version="1.0" encoding="unheard-of"?>', utf8)).toBe(NAME);
  });
});

describe('the currency of an amount', () => {
  const USD = '<CURRENCY><CURRATE>0.92<CURSYM>USD';
  const ORIGINAL = '<ORIGCURRENCY><CURRATE>0.92<CURSYM>USD';
  /** The currency each row reads in, from an SGML and an XML statement in euros, a plain row after the given one. */
  const currenciesOf = async (extra: string, fitId = '<FITID>a') => {
    const row = (more: string, id: string) => `<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260115<TRNAMT>-10.00${id}<NAME>Shop${more}</STMTTRN>`;
    const sgml = `<OFX><STMTRS><CURDEF>EUR<BANKTRANLIST>${row(extra, fitId)}${row('', '<FITID>b')}</BANKTRANLIST></STMTRS></OFX>`;
    const xml = sgml.replace(/<(CURRATE|CURSYM|TRNTYPE|DTPOSTED|TRNAMT|FITID|NAME|CURDEF)>([^<]*)/g, '<$1>$2</$1>').replace(/<(CURRENCY|ORIGCURRENCY)>(.*?)<\/STMTTRN>/, '<$1>$2</$1></STMTTRN>');
    const results = await Promise.all([sgml, xml].map((text) => ofxImportAdapter.parse(new Uint8Array(Buffer.from(text)), {})));
    const rows = results.map((result) => result.rows.map(({ normalized }) => [normalized?.amount, normalized?.currency, normalized?.externalId]));
    expect(rows[1]).toEqual(rows[0]);
    return rows[0];
  };

  it('is the one its CURRENCY aggregate names, for that row only, under the id it always had', async () => {
    expect(await currenciesOf(USD)).toEqual([[-10, 'USD', 'fitid:a'], [-10, 'EUR', 'fitid:b']]);
    expect(await currenciesOf(USD, '')).toEqual([[-10, 'USD', 'ofx-fp:2026-01-15|-10.00|0'], [-10, 'EUR', 'fitid:b']]);
  });

  it('stays the statement\'s when the bank already converted the amount (ORIGCURRENCY), or names no currency', async () => {
    expect(await currenciesOf(ORIGINAL)).toEqual([[-10, 'EUR', 'fitid:a'], [-10, 'EUR', 'fitid:b']]);
    expect(await currenciesOf('<CURRENCY><CURRATE>1<CURSYM>?')).toEqual([[-10, 'EUR', 'fitid:a'], [-10, 'EUR', 'fitid:b']]);
  });
});

it.each([
  ['0.92', [-9.2, 'EUR']],
  ['1.0', [undefined, undefined]],
  ['0', [undefined, undefined]],
  ['?', [undefined, undefined]],
])('keeps what the account was charged for an amount in another currency at the CURRATE %s', async (rate, expected) => {
  const text = `<OFX><STMTRS><CURDEF>EUR<BANKTRANLIST><STMTTRN><DTPOSTED>20260115<TRNAMT>-10.00<FITID>a<CURRENCY><CURRATE>${rate}<CURSYM>USD</STMTTRN></BANKTRANLIST></STMTRS></OFX>`;
  const { rows: [row] } = await ofxImportAdapter.parse(new Uint8Array(Buffer.from(text)), {});
  expect([row?.normalized?.originalAmount, row?.normalized?.originalCurrency]).toEqual(expected);
});

describe('FITIDs', () => {
  it('trusts a unique FITID and falls back to a date+amount fingerprint for empty or repeated ones', async () => {
    const result = await parse('statement-empty-fitids.ofx');
    const rows = result.rows.map((row) => row.normalized!);

    expect(rows.map((row) => row.externalIdTrusted)).toEqual([false, false, false, true]);
    expect(rows[3]?.externalId).toBe('fitid:UNIQUE-1');
    expect(rows.slice(0, 3).every((row) => row.externalId.startsWith('ofx-fp:'))).toBe(true);
    expect(new Set(rows.slice(0, 3).map((row) => row.externalId)).size).toBe(3);
  });

  it('gives the same fingerprints when the same file is read again', async () => {
    const first = await parse('statement-empty-fitids.ofx');
    const second = await parse('statement-empty-fitids.ofx');

    expect(second.rows.map((row) => row.normalized?.externalId)).toEqual(first.rows.map((row) => row.normalized?.externalId));
  });
});

describe('a file with several accounts', () => {
  it('names each STMTRS/CCSTMTRS block by its ACCTID and labels its rows', async () => {
    const result = await parse('statement-two-accounts.ofx');

    expect(result.sourceAccounts).toEqual([
      { currency: 'EUR', label: '111111111', rowCount: 2 },
      { currency: 'EUR', label: '222222222', rowCount: 1 },
    ]);
    expect(result.rows.map((row) => row.normalized?.sourceAccountLabel)).toEqual(['111111111', '111111111', '222222222']);
  });
});

describe('statements it does not import', () => {
  it('skips a balance-only statement with a warning', async () => {
    const result = await parse('statement-balance-only.ofx');

    expect(result.rows).toEqual([]);
    expect(result.warnings).toContainEqual(expect.objectContaining({ code: 'balance_only' }));
  });

  it('skips an investment statement with a warning', async () => {
    const result = await parse('statement-investment.ofx');

    expect(result.rows).toEqual([]);
    expect(result.warnings).toContainEqual(expect.objectContaining({ code: 'investment_statement_skipped' }));
  });
});

describe('isOfxFile', () => {
  it('recognises both header styles and refuses anything else', () => {
    expect(isOfxFile(new Uint8Array(fixture('statement-sgml.ofx')))).toBe(true);
    expect(isOfxFile(new Uint8Array(fixture('statement-xml.ofx')))).toBe(true);
    expect(isOfxFile(new Uint8Array(Buffer.from('date,amount\n2026-09-01,-1\n')))).toBe(false);
  });
});

describe('tag syntax and markup edge cases', () => {
  const parseText = (text: string) => ofxImportAdapter.parse(new TextEncoder().encode(text), {});

  it('handles XML attributes, self-closing tags, whitespace inside tags, comments, PIs and doctypes', async () => {
    const doc = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<OFX version="2.2">',
      '  <!DOCTYPE OFX SYSTEM "ofx.dtd">',
      '  <!-- statement comment -->',
      '  <?OFX OFXHEADER="200" VERSION="220"?>',
      '  <BANKMSGSRSV1>',
      '    <STMTTRNRS>',
      '      <STMTRS>',
      '        <CURDEF>EUR</CURDEF>',
      '        <BANKTRANLIST>',
      '          < STMTTRN  id="tx-1" >',
      '            <TRNTYPE>DEBIT</TRNTYPE>',
      '            <DTPOSTED>20260915</DTPOSTED>',
      '            <TRNAMT>-19.99</TRNAMT>',
      '            <FITID>ATTR-1</FITID>',
      '            <NAME lang="en" >BOOKSHOP &amp; CAFE</ NAME >',
      '            <MEMO attr="empty" />ignored trailing text',
      '          < / STMTTRN >',
      '          <STMTTRN>',
      '            <DTPOSTED>20260916</DTPOSTED>',
      '            <TRNAMT>10.00</TRNAMT>',
      '            <FITID>ATTR-2</FITID>',
      '            <NAME>CAFE</NAME>',
      '            <MEMO/>',
      '            <MEMO>Note with <1+2> and stray < before tag</MEMO>',
      '          </STMTTRN>',
      '        </BANKTRANLIST>',
      '      </STMTRS>',
      '    </STMTTRNRS>',
      '  </BANKMSGSRSV1>',
      '</OFX>',
    ].join('\n');

    const result = await parseText(doc);

    expect(rowsOf(result)).toEqual([
      { amount: -19.99, date: '2026-09-15', description: 'BOOKSHOP & CAFE', externalId: 'fitid:ATTR-1', merchant: 'BOOKSHOP & CAFE', sourceAccountLabel: undefined, trusted: true },
      { amount: 10, date: '2026-09-16', description: 'Note with <1+2> and stray < before tag', externalId: 'fitid:ATTR-2', merchant: 'CAFE', sourceAccountLabel: undefined, trusted: true },
    ]);
  });
});

describe('adversarial inputs (linear-time scanning)', () => {
  const parseText = (text: string) => ofxImportAdapter.parse(new TextEncoder().encode(text), {});

  it('finishes in linear time on unclosed tags and long runs of whitespace or angle brackets', async () => {
    const cases = [
      `<OFX><A${' '.repeat(40_000)}`,
      `<OFX><A${' '.repeat(200_000)}`,
      `<OFX><${' '.repeat(100_000)}`,
      `<OFX>${'<A '.repeat(40_000)}`,
      `<OFX>${'<'.repeat(100_000)}>`,
    ];

    for (const payload of cases) {
      const start = performance.now();
      const result = await parseText(payload);
      const elapsedMs = performance.now() - start;

      expect(result.rows).toEqual([]);
      expect(elapsedMs).toBeLessThan(200);
    }
  });

  it('finishes in linear time on repeated unclosed comments, processing instructions and doctypes', async () => {
    const cases = [
      `<OFX>${'<!--'.repeat(50_000)}`,
      `<OFX>${'<?'.repeat(50_000)}`,
      `<OFX>${'<!DOCTYPE'.repeat(50_000)}`,
    ];

    for (const payload of cases) {
      const start = performance.now();
      const result = await parseText(payload);
      const elapsedMs = performance.now() - start;

      expect(result.rows).toEqual([]);
      expect(elapsedMs).toBeLessThan(200);
    }
  });
});

it.each(['UTF-16LE', 'UTF-16BE'])('recognizes and reads an OFX XML statement encoded as %s', async (encoding) => {
  const xml = fixture('statement-xml.ofx').toString('utf8').replace('UTF-8', 'UTF-16').replace('CAFE BOAVISTA', 'CAFÉ BOAVISTA');
  const file = Buffer.from('\ufeff' + xml, 'utf16le');
  if (encoding === 'UTF-16BE') file.swap16();

  expect(isOfxFile(file)).toBe(true);
  const result = await ofxImportAdapter.parse(file, {});
  expect(result.rows[0]?.normalized).toMatchObject({ amount: -7.8, merchant: 'CAFÉ BOAVISTA' });
});
