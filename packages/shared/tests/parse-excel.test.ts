import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import * as XLSX from 'xlsx';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_SPREADSHEET_LIMITS,
  MAX_TEXT_CHARACTERS,
  parseExcel,
  SpreadsheetLimitError,
  type SpreadsheetLimits,
  UnsupportedSpreadsheetError,
} from '../lib/csv';

// Counts the workbooks SheetJS reads and the rows sheet_to_json builds, so a
// refused file can be shown to have built nothing.
const built = vi.hoisted(() => ({
  options: undefined as unknown,
  reads: 0,
  rows: 0,
}));
vi.mock('xlsx', async (importOriginal) => {
  const actual = await importOriginal<typeof import('xlsx')>();
  return {
    ...actual,
    read: (...args: Parameters<typeof actual.read>) => {
      built.reads++;
      built.options = args[1];
      return actual.read(...args);
    },
    utils: {
      ...actual.utils,
      sheet_to_json: (
        ...args: Parameters<typeof actual.utils.sheet_to_json>
      ) => {
        const rows = actual.utils.sheet_to_json(...args);
        built.rows += rows.length;
        return rows;
      },
    },
  };
});

/*
 * The fixtures were written with SheetJS 0.18.5, which read statements before
 * 0.20, and the expected rows are what 0.18.5 returned for them (in UTC, as the
 * API runs). They pin what the bank and broker importers receive, so a SheetJS
 * upgrade can't quietly change it.
 */
const fixture = (name: string) =>
  readFileSync(join(__dirname, 'fixtures', 'spreadsheets', name));
const parse = (name: string) =>
  parseExcel(fixture(name)) as Promise<unknown[][]>;

// Binary spreadsheets: date serials come back as local dates, and only the
// first sheet is read.
const binaryStatement = () => [
  ['Extrato de conta', null, null, null, null, null],
  [null, null, null, null, null, null],
  ['Conta', '0000000000', null, null, null, null],
  [null, null, null, null, null, null],
  ['Data mov.', 'Data valor', 'Descrição', 'Montante', 'Saldo', 'Nota'],
  [
    new Date(2026, 8, 1),
    new Date(2026, 8, 1),
    'COMPRA CAFE & CIA',
    -2.4,
    1997.6,
    null,
  ],
  [
    new Date(2026, 8, 2),
    new Date(2026, 8, 3),
    'TRF SALARIO',
    1234.5,
    3232.1,
    '1.234,50',
  ],
  [
    new Date(2026, 8, 30, 18),
    new Date(2026, 8, 30),
    'ANUIDADE CARTAO',
    -0.01,
    3232.09,
    '',
  ],
  [null, null, 'Saldo final', null, 3232.09, null],
];

describe('parseExcel', () => {
  it.each(['statement.xlsx', 'statement.xls'])(
    'reads %s: dates, formatted numbers, empty cells, first sheet only',
    async (name) => {
      await expect(parse(name)).resolves.toEqual(binaryStatement());
    },
  );

  // Text-cell dates are typed by SheetJS 0.18's guesses, quirks included:
  // ambiguous dates are month first. Numbers stay as the file wrote them, for
  // the importer to read with the file's decimal separator: SheetJS's own
  // guess read "-2,40" as -240 and "1.997,60" as 1.9976.
  it('reads an HTML-table "xls": dates the way 0.18 did, numbers as written', async () => {
    await expect(parse('statement-html.xls')).resolves.toEqual([
      ['Extrato de conta', null, null, null, null],
      ['Data mov.', 'Data valor', 'Descrição', 'Montante', 'Saldo'],
      [
        new Date(2026, 0, 9),
        new Date(2026, 0, 9),
        'COMPRA CAFE & CIA',
        '-2,40',
        '1.997,60',
      ],
      ['13-09-2026', '13/09/2026', 'TRF SALARIO', '1.234,50', '3.232,10'],
      [new Date('2026-09-30'), '30.09.2026', 'ANUIDADE CARTAO', '-0.01', '#N/A'],
      [null, '12:30', 'TOTAL', null, '3.232,09'],
    ]);
  });

  describe('crafted workbooks', () => {
    afterEach(() => {
      delete (Object.prototype as Record<string, unknown>)['c'];
    });

    // CVE-2023-30533: SheetJS before 0.19.3 attached a comment anchored at
    // "__proto__" to Object.prototype, giving every object a `c` property.
    it('keeps a comment anchored at __proto__ off Object.prototype', async () => {
      await expect(parse('proto-comment.xlsx')).resolves.toEqual([
        ['Data', 'Montante'],
        [new Date(2026, 8, 1), 1],
      ]);

      expect(Object.prototype).not.toHaveProperty('c');
      expect(({} as Record<string, unknown>)['c']).toBeUndefined();
    });
  });

  describe('limits', () => {
    beforeEach(() => {
      built.reads = 0;
      built.rows = 0;
    });

    const small = { maxColumns: 10, maxRows: 10 };
    const statementRows = [
      ['Date', 'Description', 'Amount'],
      ['2026-01-02', 'Coffee', -2.4],
    ];
    const zip = (parts: Record<string, string | Uint8Array>) => {
      const container = XLSX.CFB.utils.cfb_new();
      for (const [path, content] of Object.entries(parts))
        XLSX.CFB.utils.cfb_add(
          container,
          path,
          typeof content === 'string' ? Buffer.from(content) : content,
        );
      return XLSX.CFB.write(container, {
        compression: true,
        fileType: 'zip',
        type: 'buffer',
      }) as Buffer;
    };
    const workbook = (
      rows: unknown[][],
      bookType: XLSX.BookType = 'xlsx',
    ): Buffer => {
      const book = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(
        book,
        XLSX.utils.aoa_to_sheet(rows),
        'Sheet1',
      );
      return XLSX.write(book, { bookType, type: 'buffer' }) as Buffer;
    };
    // The statement as an xlsx, its sheet XML rewritten by `edit` and `extra`
    // parts added.
    const xlsxWith = (
      edit: (sheetXml: string) => string = (xml) => xml,
      extra: Record<string, string | Uint8Array> = {},
    ) => {
      const container = XLSX.CFB.read(workbook(statementRows), {
        type: 'buffer',
      });
      const parts: Record<string, string | Uint8Array> = {};
      container.FullPaths.forEach((path: string, index: number) => {
        const entry = container.FileIndex[index];
        if (entry.type !== 2 || path.includes('Sh33tJ5')) return;
        const name = path.replace(/^Root Entry\//, '');
        const content = Buffer.from(entry.content as Uint8Array);
        parts[name] = name.endsWith('sheet1.xml')
          ? edit(content.toString('utf8'))
          : content;
      });
      return zip({ ...parts, ...extra });
    };
    const declaring = (ref: string) =>
      xlsxWith((xml) =>
        xml.replace(/<dimension ref="[^"]*"\/>/, `<dimension ref="${ref}"/>`),
      );
    const withCellAt = (address: string) =>
      xlsxWith((xml) =>
        xml
          .replace(/<dimension ref="[^"]*"\/>/, '')
          .replace(
            '</sheetData>',
            `<row r="${XLSX.utils.decode_cell(address).r + 1}"><c r="${address}" t="inlineStr"><is><t>x</t></is></c></row></sheetData>`,
          ),
      );
    const refusal = (
      file: Uint8Array,
      limits: SpreadsheetLimits = DEFAULT_SPREADSHEET_LIMITS,
    ) =>
      parseExcel(file, limits).then(
        () => undefined,
        (error: unknown) => error,
      );

    it('reads a small xlsx it builds for these tests', async () => {
      await expect(parseExcel(xlsxWith())).resolves.toEqual(statementRows);
    });

    // A declared range costs SheetJS nothing to read, so it is checked on the
    // sheet SheetJS read, before any row is built.
    it.each([
      ['declares the whole sheet', 'A1:XFD1048576', 'rows'],
      ['declares 100,000 rows', 'A1:CV100000', 'rows'],
      [
        'declares two rows at the bottom of the sheet',
        'A1048575:A1048576',
        'rows',
      ],
      ['declares 101 columns', 'A1:CW2', 'columns'],
    ])(
      'refuses an xlsx that %s before building any rows',
      async (_, ref, limit) => {
        const outcome = await refusal(declaring(ref));

        expect(outcome).toBeInstanceOf(SpreadsheetLimitError);
        expect(outcome).toMatchObject({ limit });
        expect(built.rows).toBe(0);
      },
    );

    it('refuses an xlsx with one real cell past the last column', async () => {
      expect(await refusal(withCellAt('XFD1'))).toMatchObject({
        limit: 'columns',
        max: 100,
      });
      expect(built.rows).toBe(0);
    });

    it('refuses an xlsx with one real cell far below the limit, though it declares no range, before SheetJS reads it', async () => {
      expect(await refusal(withCellAt('CV100000'))).toMatchObject({
        limit: 'rows',
      });
      expect(built.reads).toBe(0);
    });

    it('refuses an xlsx whose rows hold more cells than the column limit, whatever range it declares, before SheetJS reads it', async () => {
      const wide = xlsxWith((xml) =>
        xml
          .replace(/<dimension ref="[^"]*"\/>/, '<dimension ref="A1:A1"/>')
          .replace(
            /<sheetData>.*<\/sheetData>/,
            `<sheetData>${`<row>${'<c><v>1</v></c>'.repeat(16_384)}</row>`.repeat(3)}</sheetData>`,
          ),
      );

      expect(await refusal(wide)).toMatchObject({ limit: 'columns' });
      expect(built.reads).toBe(0);
    });

    it('refuses an xlsx whose sheet unpacks past its allowance, before SheetJS reads it', async () => {
      const padded = xlsxWith((xml) =>
        xml.replace('</worksheet>', `${' '.repeat(1_200_000)}</worksheet>`),
      );

      expect(await refusal(padded, small)).toMatchObject({ limit: 'size' });
      expect(built.reads).toBe(0);
    });

    it('refuses an xlsx whose parts together unpack past the zip allowance', async () => {
      // Each part within its own 2 MB, together past two worksheets and the styles.
      const pad = ' '.repeat(1_900_000);
      const padded = xlsxWith(
        undefined,
        Object.fromEntries(
          Array.from({ length: 15 }, (_, index) => [
            `docProps/pad${index}.xml`,
            pad,
          ]),
        ),
      );

      expect(await refusal(padded, small)).toMatchObject({ limit: 'size' });
      expect(built.reads).toBe(0);
    });

    it('refuses an xlsx with a large .bin part, which SheetJS would read as binary cells', async () => {
      const file = xlsxWith(undefined, {
        'xl/printerSettings/printerSettings1.bin': new Uint8Array(300_000),
      });

      expect(await refusal(file)).toMatchObject({ limit: 'size' });
      expect(built.reads).toBe(0);
    });

    it('refuses ODS and any zip SheetJS would read as something other than xlsx', async () => {
      const content = `<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:spreadsheet><table:table table:name="S"><table:table-row table:number-rows-repeated="20000"><table:table-cell office:value-type="string" table:number-columns-repeated="100"><text:p>x</text:p></table:table-cell></table:table-row></table:table></office:spreadsheet></office:body></office:document-content>`;
      const ods = zip({
        mimetype: 'application/vnd.oasis.opendocument.spreadsheet',
        'content.xml': content,
        'META-INF/manifest.xml': '<manifest:manifest/>',
      });
      const both = xlsxWith(undefined, { 'META-INF/manifest.xml': '<m/>' });
      const notAWorkbook = zip({ 'readme.txt': 'hello' });

      for (const file of [ods, both, notAWorkbook])
        expect(await refusal(file)).toBeInstanceOf(UnsupportedSpreadsheetError);
      expect(built.reads).toBe(0);
    });

    it('never gives text to SheetJS, whatever format it would guess', async () => {
      const texts = [
        fixture('statement.csv'),
        Buffer.from('ID;PWXL\nC;Y1;X1;K"Date"\nC;Y2;X1000000000;K"x"\nE\n'), // SYLK
        Buffer.from('TABLE\n0,1\n""\nVECTORS\n0,1\n""\nEOD\n'), // DIF
        Buffer.from('Date      Amount\n2026-01-02  -2.40\n'),
        Buffer.from(
          '<?xml version="1.0"?><html><table><tr><td>x</td></tr></table></html>',
        ),
      ];

      for (const file of texts)
        expect(await refusal(file)).toBeInstanceOf(UnsupportedSpreadsheetError);
      expect(built.reads).toBe(0);
    });

    it('refuses an xls with a row wider than the limit, or rows past it, before SheetJS reads it', async () => {
      const wide = workbook(
        [Array.from({ length: 150 }, (_, cell) => cell)],
        'xls',
      );
      const tall = workbook(
        Array.from({ length: 12 }, (_, row) => [row]),
        'xls',
      );

      expect(await refusal(wide)).toMatchObject({ limit: 'columns' });
      expect(await refusal(tall, small)).toMatchObject({ limit: 'rows' });
      expect(built.reads).toBe(0);
      await expect(parseExcel(workbook(statementRows, 'xls'))).resolves.toEqual(
        statementRows,
      );
    });

    it('refuses an HTML table with a row wider than the limit before SheetJS reads it', async () => {
      const html = Buffer.from(
        `<html><table><tr>${'<td>1</td>'.repeat(101)}</tr></table></html>`,
      );

      expect(await refusal(html)).toMatchObject({ limit: 'columns' });
      expect(built.reads).toBe(0);
    });

    it('refuses real rows past the limit, and reads a sheet exactly at it', async () => {
      const { maxColumns, maxRows } = DEFAULT_SPREADSHEET_LIMITS;
      const column = (count: number) =>
        Array.from({ length: count }, (_, row) => [row]);
      const row = (count: number) => [
        Array.from({ length: count }, (_, cell) => cell),
      ];

      expect(await refusal(workbook(column(maxRows + 1)))).toMatchObject({
        limit: 'rows',
        max: maxRows,
      });
      expect(await refusal(workbook(row(maxColumns + 1)))).toMatchObject({
        limit: 'columns',
        max: maxColumns,
      });
      expect(built.rows).toBe(0);

      await expect(parseExcel(workbook(column(maxRows)))).resolves.toHaveLength(
        maxRows,
      );
      await expect(parseExcel(workbook(row(maxColumns)))).resolves.toEqual(
        row(maxColumns),
      );
    });

    it('takes the limits it is given', async () => {
      const file = xlsxWith();

      expect(await refusal(file, { maxColumns: 3, maxRows: 1 })).toMatchObject({
        limit: 'rows',
        max: 1,
      });
      expect(await refusal(file, { maxColumns: 2, maxRows: 2 })).toMatchObject({
        limit: 'columns',
        max: 2,
      });
      await expect(
        parseExcel(file, { maxColumns: 3, maxRows: 2 }),
      ).resolves.toHaveLength(2);
    });

    describe('inputs that slipped past the earlier checks', () => {
      const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
      const RELS =
        'http://schemas.openxmlformats.org/package/2006/relationships';
      const OFFICE =
        'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
      const sheetXml = (sheetData: string) =>
        `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="${MAIN}"><sheetData>${sheetData}</sheetData></worksheet>`;
      const parts = (
        sheet: string | Buffer = sheetXml(
          '<row r="1"><c r="A1" t="inlineStr"><is><t>Date</t></is></c></row>',
        ),
        extraTypes = '',
      ): Record<string, string | Buffer> => ({
        '[Content_Types].xml': `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>${extraTypes}</Types>`,
        '_rels/.rels': `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="${RELS}"><Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
        'xl/_rels/workbook.xml.rels': `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="${RELS}"><Relationship Id="rId1" Type="${OFFICE}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
        'xl/workbook.xml': `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="${MAIN}" xmlns:r="${OFFICE}"><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>`,
        'xl/worksheets/sheet1.xml': sheet,
      });
      // A zip written header by header, so its declared sizes can lie.
      const rawZip = (
        files: Record<string, string | Buffer>,
        declared: Record<string, number> = {},
      ) => {
        const locals: Buffer[] = [];
        const central: Buffer[] = [];
        let offset = 0;
        for (const [name, content] of Object.entries(files)) {
          const raw = Buffer.from(content);
          const data = deflateRawSync(raw);
          const size = declared[name] ?? raw.length;
          const nameBytes = Buffer.from(name, 'latin1');
          const local = Buffer.alloc(30);
          local.writeUInt32LE(0x04034b50, 0);
          local.writeUInt16LE(20, 4);
          local.writeUInt16LE(8, 8);
          local.writeUInt32LE(data.length, 18);
          local.writeUInt32LE(size, 22);
          local.writeUInt16LE(nameBytes.length, 26);
          const entry = Buffer.alloc(46);
          entry.writeUInt32LE(0x02014b50, 0);
          entry.writeUInt16LE(20, 4);
          entry.writeUInt16LE(20, 6);
          entry.writeUInt16LE(8, 10);
          entry.writeUInt32LE(data.length, 20);
          entry.writeUInt32LE(size, 24);
          entry.writeUInt16LE(nameBytes.length, 28);
          entry.writeUInt32LE(offset, 42);
          locals.push(local, nameBytes, data);
          central.push(entry, nameBytes);
          offset += 30 + nameBytes.length + data.length;
        }
        const directory = Buffer.concat(central);
        const end = Buffer.alloc(22);
        end.writeUInt32LE(0x06054b50, 0);
        end.writeUInt16LE(central.length / 2, 8);
        end.writeUInt16LE(central.length / 2, 10);
        end.writeUInt32LE(directory.length, 12);
        end.writeUInt32LE(offset, 16);
        return Buffer.concat([...locals, directory, end]);
      };

      it('reads the hand-written zip these tests change', async () => {
        await expect(parseExcel(rawZip(parts()))).resolves.toEqual([['Date']]);
      });

      it('refuses a zip that declares a part larger than it may be, or of another size than it is', async () => {
        for (const size of [0xfffffff0, 1_000_000_000])
          expect(
            await refusal(
              rawZip(parts(), { 'xl/worksheets/sheet1.xml': size }),
            ),
          ).toMatchObject({ limit: 'size' });
        expect(
          await refusal(rawZip(parts(), { 'xl/workbook.xml': 500_000_000 })),
        ).toMatchObject({ limit: 'size' });
        expect(
          await refusal(rawZip(parts(), { 'xl/worksheets/sheet1.xml': 10 })),
        ).toBeInstanceOf(UnsupportedSpreadsheetError);
        expect(built.reads).toBe(0);
      });

      it('refuses a binary workbook, even beside an xl/workbook.xml, and a sheet named .bin', async () => {
        const book = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(
          book,
          XLSX.utils.aoa_to_sheet(statementRows),
          'S',
        );
        const xlsb = XLSX.CFB.read(
          XLSX.write(book, { bookType: 'xlsb', type: 'buffer' }) as Buffer,
          { type: 'buffer' },
        );
        const files: Record<string, Buffer> = {};
        xlsb.FullPaths.forEach((path: string, index: number) => {
          const entry = xlsb.FileIndex[index];
          if (entry.type === 2 && !path.includes('Sh33tJ5'))
            files[path.replace(/^Root Entry\//, '')] = Buffer.from(
              entry.content as Uint8Array,
            );
        });
        const withStub = rawZip({ ...files, 'xl/workbook.xml': '<x/>' });
        const binSheet = parts();
        binSheet['xl/_rels/workbook.xml.rels'] = String(
          binSheet['xl/_rels/workbook.xml.rels'],
        ).replace('worksheets/sheet1.xml', 'worksheets/sheet1.bin');

        for (const file of [withStub, rawZip(binSheet)])
          expect(await refusal(file)).toBeInstanceOf(
            UnsupportedSpreadsheetError,
          );
        expect(built.reads).toBe(0);
      });

      it('refuses styles past their allowance, and shared strings or comments past the cell budget', async () => {
        const styles = parts(
          undefined,
          '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>',
        );
        styles['xl/styles.xml'] =
          `<styleSheet xmlns="${MAIN}"><cellXfs>${'<xf/>'.repeat(500_000)}</cellXfs></styleSheet>`;
        const strings = parts();
        strings['xl/sharedStrings.xml'] =
          `<sst xmlns="${MAIN}">${'<si><t>x</t></si>'.repeat(101)}</sst>`;
        const comments = parts();
        comments['xl/comments1.xml'] =
          `<comments xmlns="${MAIN}"><commentList>${'<comment ref="A1" authorId="0"><text><t>x</t></text></comment>'.repeat(101)}</commentList></comments>`;

        expect(await refusal(rawZip(styles))).toMatchObject({ limit: 'size' });
        for (const file of [strings, comments])
          expect(await refusal(rawZip(file), small)).toMatchObject({
            limit: 'rows',
          });
        expect(built.reads).toBe(0);
      });

      it('refuses text that opens with a table tag but SheetJS reads as delimited text or SpreadsheetML', async () => {
        const texts = [
          '<table ;>\n1,2,3\n4,5,6\n',
          `<table><!--${'é'.repeat(600)}--><?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"></Workbook>`,
        ];

        for (const text of texts)
          expect(await refusal(Buffer.from(text))).toBeInstanceOf(
            UnsupportedSpreadsheetError,
          );
        expect(built.reads).toBe(0);
      });

      it('counts cells under any namespace prefix, and refuses a part that is not UTF-8', async () => {
        const prefixed = sheetXml(
          `<row>${'<1:c><1:v>1</1:v></1:c>'.repeat(101)}</row>`,
        );
        const utf16 = Buffer.concat([
          Buffer.from([0xff, 0xfe]),
          Buffer.from(sheetXml('<row><c><v>1</v></c></row>'), 'utf16le'),
        ]);

        expect(await refusal(rawZip(parts(prefixed)))).toMatchObject({
          limit: 'columns',
        });
        expect(await refusal(rawZip(parts(utf16)))).toBeInstanceOf(
          UnsupportedSpreadsheetError,
        );
        expect(built.reads).toBe(0);
      });

      it('refuses an HTML table with more merged cells than SheetJS can check cheaply', async () => {
        const merged = Buffer.from(
          `<html><table>${`<tr>${'<td rowspan="2">1</td>'.repeat(50)}</tr>`.repeat(5)}</table></html>`,
        );

        expect(await refusal(merged)).toBeInstanceOf(
          UnsupportedSpreadsheetError,
        );
        expect(built.reads).toBe(0);
      });

      // Array formulas cost SheetJS time for each pair of formula cells; the
      // values are all an import needs.
      it('asks SheetJS for the first sheet and its values only', async () => {
        const arrayFormulas = sheetXml(
          `<row>${'<c><f t="array" ref="A1:A1">1</f><v>1</v></c>'.repeat(3)}</row>`,
        );

        await expect(parseExcel(rawZip(parts(arrayFormulas)))).resolves.toEqual(
          [[1, 1, 1]],
        );
        expect(built.options).toMatchObject({
          cellFormula: false,
          cellHTML: false,
          cellStyles: false,
          sheets: 0,
        });
      });

      const withSharedStrings = (sheetData: string, strings: string[]) => {
        const files = parts(
          sheetXml(sheetData),
          '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>',
        );
        files['xl/_rels/workbook.xml.rels'] = String(
          files['xl/_rels/workbook.xml.rels'],
        ).replace(
          '</Relationships>',
          `<Relationship Id="rId2" Type="${OFFICE}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
        );
        files['xl/sharedStrings.xml'] =
          `<sst xmlns="${MAIN}">${strings.map((text) => `<si>${text}</si>`).join('')}</sst>`;
        return rawZip(files);
      };
      const namingFirstString = (rows: number, columns: number) =>
        Array.from(
          { length: rows },
          (_, row) =>
            `<row r="${row + 1}">${'<c t="s"><v>0</v></c>'.repeat(columns)}</row>`,
        ).join('');

      it('refuses a shared or inline string longer than an Excel cell holds, and reads one at the limit', async () => {
        const over = 'é'.repeat(32_768);
        const files = [
          withSharedStrings(namingFirstString(1, 1), [`<t>${over}</t>`]),
          withSharedStrings(namingFirstString(1, 1), [
            `<r><t>${'a'.repeat(20_000)}</t></r><r><t>${'b'.repeat(20_000)}</t></r>`,
          ]),
          rawZip(
            parts(
              sheetXml(
                `<row r="1"><c r="A1" t="inlineStr"><is><t>${over}</t></is></c></row>`,
              ),
            ),
          ),
          // CDATA may hold `<`, so the text runs on to `]]>`.
          withSharedStrings(namingFirstString(1, 1), [
            `<t><![CDATA[a<b ${over}]]></t>`,
          ]),
        ];

        for (const file of files)
          expect(await refusal(file)).toMatchObject({
            limit: 'text',
            max: 32_767,
          });
        expect(built.reads).toBe(0);
        const rows = (await parseExcel(
          withSharedStrings(namingFirstString(1, 1), [
            `<t>${'é'.repeat(32_767)}</t>`,
          ]),
        )) as string[][];
        expect(rows[0]?.[0]).toHaveLength(
          DEFAULT_SPREADSHEET_LIMITS.maxFieldLength,
        );
      });

      it('cuts each text cell to the field length, and refuses rows past the text they may hold in all', async () => {
        const thousand = `<t>${'a'.repeat(1_000)}</t>`;

        await expect(
          parseExcel(withSharedStrings(namingFirstString(2, 3), [thousand]), {
            ...DEFAULT_SPREADSHEET_LIMITS,
            maxFieldLength: 10,
          }),
        ).resolves.toEqual([
          ['aaaaaaaaaa', 'aaaaaaaaaa', 'aaaaaaaaaa'],
          ['aaaaaaaaaa', 'aaaaaaaaaa', 'aaaaaaaaaa'],
        ]);
        // 34,000 cells naming one 1,000-character string: 34 million characters.
        expect(
          await refusal(
            withSharedStrings(namingFirstString(340, 100), [thousand]),
          ),
        ).toMatchObject({ limit: 'text', max: MAX_TEXT_CHARACTERS });
      });

      it('reads past unclosed comments and tags without rescanning the rest of the file', async () => {
        const comments = Buffer.from(
          `<html><table><tr><td>1</td></tr></table>${'<!--'.repeat(1_200_000)}`,
        );
        const unclosed = rawZip(parts(sheetXml('<c '.repeat(1_000_000))));

        await expect(parseExcel(comments)).resolves.toEqual([['1']]);
        expect(await refusal(unclosed)).toMatchObject({ limit: 'columns' });
      });

      // xls records written by hand into a SheetJS-written workbook stream.
      const xlsWithRecords = (records: Buffer[]) => {
        const book = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([[7]]), 'S');
        const container = XLSX.CFB.read(
          XLSX.write(book, { bookType: 'xls', type: 'buffer' }) as Buffer,
          { type: 'buffer' },
        );
        const entry = XLSX.CFB.find(container, '/Workbook');
        const stream = Buffer.from(entry.content as Uint8Array);
        let at = 0;
        let sheets = 0;
        while (at + 4 <= stream.length) {
          const type = stream.readUInt16LE(at);
          at += 4 + stream.readUInt16LE(at + 2);
          if (type === 0x0809) sheets++;
          if (sheets === 2 && (type === 0x0203 || type === 0x027e)) break;
        }
        entry.content = Buffer.concat([
          stream.subarray(0, at),
          ...records,
          stream.subarray(at),
        ]);
        entry.size = entry.content.length;
        return XLSX.CFB.write(container, { type: 'buffer' }) as Buffer;
      };
      const record = (type: number, data: Buffer) => {
        const head = Buffer.alloc(4);
        head.writeUInt16LE(type, 0);
        head.writeUInt16LE(data.length, 2);
        return Buffer.concat([head, data]);
      };

      it('counts BIFF2 cells, and a MULRK whose columns run on into a CONTINUE record', async () => {
        const integers = Array.from({ length: 101 }, (_, column) => {
          const data = Buffer.alloc(9);
          data.writeUInt16LE(1, 0);
          data.writeUInt16LE(column, 2);
          data.writeUInt16LE(1, 7);
          return record(0x0002, data);
        });
        const mulrkHead = Buffer.alloc(10);
        mulrkHead.writeUInt16LE(1, 0);
        mulrkHead.writeUInt16LE(1, 2);
        mulrkHead.writeUInt16LE(15, 4);
        mulrkHead.writeUInt32LE(0x00010002, 6);
        const rest = Buffer.alloc(150 * 6 + 2);
        rest.writeUInt16LE(151, rest.length - 2);

        expect(await refusal(xlsWithRecords(integers))).toMatchObject({
          limit: 'columns',
        });
        expect(
          await refusal(
            xlsWithRecords([record(0x00bd, mulrkHead), record(0x003c, rest)]),
          ),
        ).toMatchObject({ limit: 'columns' });
        expect(built.reads).toBe(0);
      });

      it('refuses an xls shared string longer than an Excel cell holds, read on through CONTINUE records', async () => {
        // Two strings: 20,000 characters across three records, then one of 40,000.
        const first = Buffer.alloc(8 + 3 + 8_000);
        first.writeUInt32LE(2, 0);
        first.writeUInt32LE(2, 4);
        first.writeUInt16LE(20_000, 8);
        const continued = (characters: number) =>
          Buffer.concat([Buffer.from([0]), Buffer.alloc(characters, 0x61)]);
        const second = Buffer.concat([
          continued(4_000),
          Buffer.from([0x40, 0x9c, 0]),
        ]);

        expect(
          await refusal(
            xlsWithRecords([
              record(0x00fc, first),
              record(0x003c, continued(8_000)),
              record(0x003c, second),
            ]),
          ),
        ).toMatchObject({ limit: 'text', max: 32_767 });
        expect(built.reads).toBe(0);
      });
    });
  });
});
