import Big from 'big.js';

import type { DecimalSeparator } from '../decimal';

import { fileDecimalSeparator, parseImportAmount, parseImportDecimal, roundImportAmount } from './amount';
import type { ImportAdapter, ImportParseResult, ImportSourceAccount, ImportWarning, NormalizedImportRow, ParsedImportRow } from './types';

/**
 * OFX/QFX (Open Financial Exchange) statement reader, for the staged import session.
 *
 * It reads both OFX 1.x (SGML, where aggregate tags may never close) and OFX 2.x (XML), and
 * decodes the file by the header's `ENCODING`/`CHARSET` (or the XML declaration): UTF-8, the
 * Windows and ISO-8859 code pages and code pages 437 and 850. A byte-order mark wins over the header. A
 * file that declares no charset, or one with no decoder, is read as UTF-8 when it is valid UTF-8,
 * else as Windows-1252. Every `STMTTRN` becomes a row: `DTPOSTED` is the date, `TRNAMT` the signed amount, `NAME`/`PAYEE` the merchant, `MEMO` the description and `FITID` the id.
 *
 * An amount is in the statement's currency (`CURDEF`), unless its `STMTTRN` has a `CURRENCY`: then it
 * was not converted and is in that aggregate's `CURSYM`. Its `CURRATE` (`CURDEF` to `CURSYM`) gives what
 * the account was charged, kept as the row's original amount. An `ORIGCURRENCY` says the opposite, that
 * the amount was already converted to `CURDEF`, so it changes nothing.
 *
 * A `FITID` is trusted only when it is non-empty and unique inside its statement. Empty or
 * repeated ids fall back to a date+amount fingerprint, marked `externalIdTrusted: false` so the
 * commit stores it as a fingerprint and not as a provider's unique id. Each `STMTRS`/`CCSTMTRS`
 * block is a source account labelled by `ACCTID`; a file with more than one asks for a mapping.
 * Balance-only statements and investment statements (`INVSTMTRS`) are skipped with a warning.
 */

export interface OfxAdapterOptions {
  /** The currency of a row whose statement names none: the target account's. Unused: a row with no currency takes the account's. */
  accountCurrency?: string;
}

/** The file is not an OFX document at all. */
export class OfxUnreadableError extends Error {
  constructor(readonly code: 'not_ofx' | 'unreadable' = 'unreadable') {
    super(code === 'not_ofx' ? 'This file is not an OFX document' : 'Could not read the OFX file');
    this.name = 'OfxUnreadableError';
  }
}

/** Whether the bytes look like an OFX document (either version), by its header or first element. */
export function isOfxFile(input: Uint8Array): boolean {
  const head = new TextDecoder(utf16BomEncoding(input) ?? 'latin1').decode(input.subarray(0, 4096));
  return /^[ \t\r]*OFXHEADER[ \t]*:/im.test(head) || /<\?OFX[\s>]/i.test(head) || /<OFX[\s>]/i.test(head);
}

export const ofxImportAdapter: ImportAdapter<OfxAdapterOptions> = {
  format: 'ofx',
  async parse(input) {
    const body = extractBody(decodeOfx(input));
    const tokens = tokenize(body);
    if (tokens.length === 0) throw new OfxUnreadableError('unreadable');
    const { statements, warnings } = scan(tokens);
    return buildResult(statements, warnings);
  },
};

// ---------------------------------------------------------------------------------------------
// Decoding
// ---------------------------------------------------------------------------------------------

function utf16BomEncoding(input: Uint8Array): 'utf-16be' | 'utf-16le' | undefined {
  if (input[0] === 0xff && input[1] === 0xfe) return 'utf-16le';
  if (input[0] === 0xfe && input[1] === 0xff) return 'utf-16be';
  return undefined;
}

function decodeOfx(input: Uint8Array): string {
  const utf16 = utf16BomEncoding(input);
  if (utf16) return new TextDecoder(utf16).decode(input);
  const bytes = stripBom(input);
  if (bytes !== input) return new TextDecoder('utf-8').decode(bytes);
  const label = headerCharset(new TextDecoder('latin1').decode(bytes.subarray(0, 4096)));
  const dosUpper = DOS_CODE_PAGES.get(label ?? '');
  if (dosUpper) return decodeDos(bytes, dosUpper);
  const declared = label === undefined ? undefined : decoderOf(label);
  if (declared) return declared.decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** The decoder of a charset label, or undefined when there is none, or it cannot be the one the header itself was read in (UTF-16). */
function decoderOf(label: string): TextDecoder | undefined {
  try {
    const decoder = new TextDecoder(label);
    return decoder.encoding.startsWith('utf-16') ? undefined : decoder;
  } catch {
    return undefined;
  }
}

/** The DOS code pages banks still write, which `TextDecoder` does not have, from 0x80 up; below it they are ASCII. */
const DOS_CODE_PAGES: ReadonlyMap<string, string> = new Map([
  // United States.
  ['cp437', 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0'],
  // Western European.
  ['cp850', 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´\u00ad±‗¾¶§÷¸°¨·¹³²■\u00a0'],
]);

function decodeDos(bytes: Uint8Array, upper: string): string {
  let text = '';
  for (const byte of bytes) text += byte < 0x80 ? String.fromCharCode(byte) : upper[byte - 0x80];
  return text;
}

function stripBom(input: Uint8Array): Uint8Array {
  return input.length >= 3 && input[0] === 0xef && input[1] === 0xbb && input[2] === 0xbf ? input.subarray(3) : input;
}

/**
 * The charset the file declares: the OFX 1.x `ENCODING`/`CHARSET` header fields, or the OFX 2.x
 * XML declaration / `<?OFX?>` processing instruction. Undefined when it declares none.
 */
function headerCharset(header: string): string | undefined {
  const fields = new Map<string, string>();
  for (const line of header.split(/\r?\n/)) {
    const match = /^\s*([A-Z0-9_]+)\s*:\s*(.*?)\s*$/.exec(line);
    if (match) fields.set(match[1]!.toUpperCase(), match[2]!);
  }
  const xmlEncoding = /<\?xml[^>]*\bencoding\s*=\s*["']([^"']+)["']/i.exec(header)?.[1];
  const ofxPi = /<\?OFX([^>]*)>/i.exec(header)?.[1] ?? '';
  const piField = (name: string) => new RegExp(`\\b${name}\\s*=\\s*["']([^"']+)["']`, 'i').exec(ofxPi)?.[1];
  return charsetLabel(fields.get('ENCODING') ?? piField('ENCODING'), fields.get('CHARSET') ?? piField('CHARSET') ?? xmlEncoding);
}

function charsetLabel(encoding: string | undefined, charset: string | undefined): string | undefined {
  const enc = encoding?.trim().toUpperCase();
  const cs = charset?.trim().toUpperCase();
  if (enc === 'UTF-8' || enc === 'UTF8' || enc === 'UNICODE' || cs === 'UTF-8' || cs === 'UTF8') return 'utf-8';
  // `NONE` and ASCII say nothing about the bytes above ASCII, if there are any.
  if (!cs || cs === 'NONE' || cs === 'USASCII' || cs === 'US-ASCII' || cs === 'ASCII') return undefined;
  if (cs === 'LATIN-1') return 'iso-8859-1';
  const iso = /^(?:ISO[-_ ]?)?8859[-_](\d{1,2})$/.exec(cs)?.[1];
  if (iso) return `iso-8859-${iso}`;
  const codePage = /^(?:WINDOWS|CP|IBM)?[-_ ]?(\d+)$/.exec(cs)?.[1];
  if (codePage) return codePageLabel(Number(codePage));
  return cs.toLowerCase();
}

/** The code pages whose `TextDecoder` label is neither `windows-<number>` for 1250 to 1258 nor `cp<number>`. */
const CODE_PAGE_LABELS: ReadonlyMap<number, string> = new Map([
  [850, 'cp850'],
  [874, 'windows-874'],
  [932, 'shift_jis'],
  [936, 'gbk'],
  [949, 'windows-949'],
  [950, 'big5'],
  [65001, 'utf-8'],
]);

/** The label of a Windows code page number; 28591 to 28606 are the ISO-8859 parts. */
function codePageLabel(codePage: number): string {
  const label = CODE_PAGE_LABELS.get(codePage);
  if (label) return label;
  if (codePage > 28590 && codePage <= 28606) return `iso-8859-${codePage - 28590}`;
  return codePage >= 1250 && codePage <= 1258 ? `windows-${codePage}` : `cp${codePage}`;
}

/** The document from its `<OFX>` element on, without comments, processing instructions or doctype. */
function extractBody(text: string): string {
  const index = text.search(/<OFX[\s>]/i);
  if (index < 0) throw new OfxUnreadableError('not_ofx');
  let body = text.slice(index);
  body = stripDelimited(body, '<!--', '-->');
  body = stripDelimited(body, '<?', '?>');
  body = stripDelimited(body, /<!DOCTYPE/gi, '>');
  return body;
}

/**
 * Remove every non-overlapping `open ... close` span in one linear pass. Once `close` is absent
 * from the remainder, no later `open` can match either, avoiding quadratic rescanning on unclosed
 * comments, processing instructions or doctypes.
 */
function stripDelimited(text: string, open: RegExp | string, close: string): string {
  let chunks: string[] | undefined;
  let cursor = 0;
  while (cursor < text.length) {
    let openIndex: number;
    let openLength: number;
    if (typeof open === 'string') {
      openIndex = text.indexOf(open, cursor);
      openLength = open.length;
    } else {
      open.lastIndex = cursor;
      const match = open.exec(text);
      if (!match) break;
      openIndex = match.index;
      openLength = match[0].length;
    }
    if (openIndex < 0) break;
    const closeIndex = text.indexOf(close, openIndex + openLength);
    if (closeIndex < 0) break;
    chunks ??= [];
    chunks.push(text.slice(cursor, openIndex));
    cursor = closeIndex + close.length;
  }
  if (!chunks) return text;
  chunks.push(text.slice(cursor));
  return chunks.join('');
}

// ---------------------------------------------------------------------------------------------
// Tokenizing
// ---------------------------------------------------------------------------------------------

interface OfxToken {
  closing: boolean;
  /** The line in the file the tag starts on, 1-based. */
  line: number;
  name: string;
  selfClosing: boolean;
  /** The text after the tag and before the next one: a leaf's value, or whitespace. */
  value: string;
}

/**
 * One pass over the document. SGML leaves values unclosed (`<NAME>CONTINENTE`), XML closes them
 * (`<NAME>CONTINENTE</NAME>`); either way a tag's value is the text up to the next tag, so the
 * scanner below can treat both versions the same.
 *
 * Uses an index scan rather than a regex over tag attributes so unclosed tags and long runs of
 * whitespace always complete in O(n) time.
 */
function tokenize(body: string): OfxToken[] {
  const tokens: OfxToken[] = [];
  let lastToken: OfxToken | undefined;
  let valueStart = 0;
  let line = 1;
  let lt = body.indexOf('<');
  let gt = -1;
  while (lt !== -1) {
    if (gt <= lt) {
      gt = body.indexOf('>', lt + 1);
      if (gt === -1) break;
    }
    const nextLt = body.indexOf('<', lt + 1);
    if (nextLt !== -1 && nextLt < gt) {
      lt = nextLt;
      continue;
    }
    const parsed = parseTagInner(body, lt + 1, gt);
    if (parsed) {
      const before = body.slice(valueStart, lt);
      if (lastToken && !lastToken.closing && !lastToken.selfClosing) lastToken.value = decodeEntities(before.trim());
      line += countNewlines(before);
      const token: OfxToken = {
        closing: parsed.closing,
        line,
        name: parsed.name.toUpperCase(),
        selfClosing: parsed.selfClosing,
        value: '',
      };
      tokens.push(token);
      lastToken = token;
      valueStart = gt + 1;
    }
    lt = nextLt;
  }
  if (lastToken && !lastToken.closing && !lastToken.selfClosing) lastToken.value = decodeEntities(body.slice(valueStart).trim());
  return tokens;
}

/**
 * Parse the contents between `<` and `>` (guaranteed to contain neither): optional leading `/`,
 * tag name `[A-Za-z0-9_.:-]+`, optional whitespace-separated attributes, and optional trailing `/`,
 * in O(end - start) time without backtracking.
 */
function parseTagInner(body: string, start: number, end: number): { closing: boolean; name: string; selfClosing: boolean } | undefined {
  let i = skipWhitespace(body, start, end);
  let closing = false;
  if (i < end && body.charCodeAt(i) === 0x2f /* '/' */) {
    closing = true;
    i = skipWhitespace(body, i + 1, end);
  }
  const nameStart = i;
  while (i < end && isTagNameChar(body.charCodeAt(i))) i++;
  if (i === nameStart) return undefined;
  const name = body.slice(nameStart, i);

  let selfClosing = false;
  if (i < end) {
    if (isWhitespace(body, i)) {
      let tail = end;
      while (tail > i && isWhitespace(body, tail - 1)) tail--;
      selfClosing = tail > i && body.charCodeAt(tail - 1) === 0x2f /* '/' */;
    } else if (body.charCodeAt(i) === 0x2f /* '/' */ && skipWhitespace(body, i + 1, end) === end) {
      selfClosing = true;
    } else {
      return undefined;
    }
  }
  return { closing, name, selfClosing };
}

function skipWhitespace(text: string, start: number, end: number): number {
  let i = start;
  while (i < end && isWhitespace(text, i)) i++;
  return i;
}

function isWhitespace(text: string, index: number): boolean {
  const code = text.charCodeAt(index);
  if (code === 0x20 || (code >= 0x09 && code <= 0x0d)) return true;
  return code >= 0xa0 && /\s/.test(text[index]!);
}

function isTagNameChar(code: number): boolean {
  return (
    (code >= 0x41 && code <= 0x5a) || // A-Z
    (code >= 0x61 && code <= 0x7a) || // a-z
    (code >= 0x30 && code <= 0x39) || // 0-9
    code === 0x5f || // _
    code === 0x2e || // .
    code === 0x3a || // :
    code === 0x2d // -
  );
}

/** XML escapes its values; SGML files may carry the same entities, and decoding them is harmless. */
function decodeEntities(value: string): string {
  return value.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi, (entity, name: string) => {
    switch (name.toLowerCase()) {
      case 'amp':
        return '&';
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      case 'quot':
        return '"';
      case 'apos':
        return "'";
      default: {
        const code = name.startsWith('#x') || name.startsWith('#X') ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10);
        return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
      }
    }
  });
}

function countNewlines(value: string): number {
  let count = 0;
  for (const char of value) if (char === '\n') count++;
  return count;
}

// ---------------------------------------------------------------------------------------------
// Scanning
// ---------------------------------------------------------------------------------------------

interface OfxTransaction {
  amount?: string;
  /** The `CURSYM` of a `CURRENCY` aggregate: what the amount is in when it is not the statement's currency. */
  currency?: string;
  /** The `CURRATE` beside it: how much of the statement's currency one unit of that one is. */
  currencyRate?: string;
  datePosted?: string;
  fitId?: string;
  line: number;
  memo?: string;
  name?: string;
  type?: string;
}

interface OfxStatement {
  accountId?: string;
  currency?: string;
  hasBalance: boolean;
  investment: boolean;
  line: number;
  transactions: OfxTransaction[];
}

function scan(tokens: OfxToken[]): { statements: OfxStatement[]; warnings: ImportWarning[] } {
  const statements: OfxStatement[] = [];
  const warnings: ImportWarning[] = [];
  let current: OfxStatement | undefined;
  let transaction: OfxTransaction | undefined;
  /** Which currency aggregate a `CURSYM` belongs to; SGML may never close it. */
  let currencyOf: 'amount' | 'original' | undefined;

  const finishTransaction = () => {
    currencyOf = undefined;
    if (!transaction) return;
    if (current && !current.investment) current.transactions.push(transaction);
    transaction = undefined;
  };
  const finishStatement = () => {
    if (!current) return;
    finishTransaction();
    if (current.investment) {
      warnings.push({ code: 'investment_statement_skipped', detail: current.accountId ?? 'INVSTMTRS', sourceRow: current.line });
      statements.push(current);
    } else if (current.transactions.length === 0) {
      if (current.hasBalance) warnings.push({ code: 'balance_only', detail: current.accountId ?? 'statement', sourceRow: current.line });
    } else {
      statements.push(current);
    }
    current = undefined;
  };
  const startStatement = (line: number, investment: boolean) => {
    finishStatement();
    current = { hasBalance: false, investment, line, transactions: [] };
  };

  for (const token of tokens) {
    const { name } = token;
    if (token.closing) {
      if (name === 'STMTRS' || name === 'CCSTMTRS' || name === 'INVSTMTRS') finishStatement();
      else if (name === 'STMTTRN') finishTransaction();
      else if (name === 'STMTTRNRS' || name === 'CCSTMTTRNRS' || name === 'INVSTMTTRNRS') finishStatement();
      else if (name === 'CURRENCY' || name === 'ORIGCURRENCY') currencyOf = undefined;
      continue;
    }
    switch (name) {
      case 'STMTRS':
      case 'CCSTMTRS':
        startStatement(token.line, false);
        break;
      case 'INVSTMTRS':
        startStatement(token.line, true);
        break;
      case 'STMTTRNRS':
      case 'CCSTMTTRNRS':
      case 'INVSTMTTRNRS':
        finishStatement();
        break;
      case 'STMTTRN':
        if (current && !current.investment) {
          finishTransaction();
          transaction = { line: token.line };
        }
        break;
      case 'ACCTID':
        if (current && current.accountId === undefined) current.accountId = token.value;
        break;
      case 'CURDEF':
        if (current) current.currency = token.value;
        break;
      case 'CURRENCY':
        currencyOf = 'amount';
        break;
      case 'ORIGCURRENCY':
        currencyOf = 'original';
        break;
      case 'CURSYM':
        if (transaction && currencyOf === 'amount') transaction.currency = token.value;
        break;
      case 'CURRATE':
        if (transaction && currencyOf === 'amount') transaction.currencyRate = token.value;
        break;
      case 'LEDGERBAL':
      case 'AVAILBAL':
      case 'BALAMT':
        if (current) current.hasBalance = true;
        break;
      case 'DTPOSTED':
        if (transaction) transaction.datePosted = token.value;
        break;
      case 'TRNAMT':
        if (transaction) transaction.amount = token.value;
        break;
      case 'FITID':
        if (transaction) transaction.fitId = token.value;
        break;
      case 'NAME':
        if (transaction) transaction.name = token.value;
        break;
      case 'MEMO':
        if (transaction) transaction.memo = token.value;
        break;
      case 'TRNTYPE':
        if (transaction) transaction.type = token.value;
        break;
      default:
        break;
    }
  }
  finishStatement();
  return { statements, warnings };
}

// ---------------------------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------------------------

interface StatementGroup {
  accountId?: string;
  currency?: string;
  label: string;
  transactions: OfxTransaction[];
}

function buildResult(statements: OfxStatement[], warnings: ImportWarning[]): ImportParseResult {
  const groups = groupStatements(statements.filter((statement) => !statement.investment));
  // OFX writes a decimal point; a file whose amounts state a comma (a bank that breaks the spec) is read with it.
  const decimal = fileDecimalSeparator(groups.flatMap((group) => group.transactions.map((transaction) => transaction.amount ?? '')), '.');
  const multiple = groups.length > 1;
  const rows: ParsedImportRow[] = [];
  const sourceAccounts: ImportSourceAccount[] = [];
  for (const group of groups) {
    const fitIds = new Map<string, number>();
    for (const transaction of group.transactions) {
      const fitId = transaction.fitId?.trim();
      if (fitId) fitIds.set(fitId, (fitIds.get(fitId) ?? 0) + 1);
    }
    const occurrences = new Map<string, number>();
    const groupRows = group.transactions.map((transaction) => rowFor(transaction, { currency: group.currency, decimal, fitIds, label: multiple ? group.label : undefined, occurrences }));
    rows.push(...groupRows);
    if (multiple) sourceAccounts.push({ ...(group.currency ? { currency: group.currency } : {}), label: group.label, rowCount: groupRows.length });
  }
  return { rows, sourceAccounts, warnings };
}

/** Statements of the same account (two periods in one file) are one source account. */
function groupStatements(statements: OfxStatement[]): StatementGroup[] {
  const groups = new Map<string, StatementGroup>();
  let anonymous = 0;
  for (const statement of statements) {
    const accountId = statement.accountId?.trim();
    const key = accountId ? `id:${accountId}` : `anonymous:${anonymous++}`;
    const existing = groups.get(key);
    if (existing) {
      existing.transactions.push(...statement.transactions);
      if (existing.currency === undefined) existing.currency = normalizeCurrency(statement.currency);
    } else {
      groups.set(key, {
        accountId,
        currency: normalizeCurrency(statement.currency),
        label: accountId || `Account ${groups.size + 1}`,
        transactions: [...statement.transactions],
      });
    }
  }
  return [...groups.values()];
}

interface RowContext {
  currency?: string;
  decimal: DecimalSeparator | undefined;
  fitIds: Map<string, number>;
  label?: string;
  occurrences: Map<string, number>;
}

function rowFor(transaction: OfxTransaction, context: RowContext): ParsedImportRow {
  const raw = {
    amount: transaction.amount ?? '',
    date: transaction.datePosted ?? '',
    description: transaction.memo ?? '',
    fitid: transaction.fitId ?? '',
    merchant: transaction.name ?? '',
    type: transaction.type ?? '',
  };
  const date = parseOfxDate(transaction.datePosted ?? '');
  const amount = parseImportAmount(transaction.amount ?? '', context.decimal);
  if (!date) return { error: 'Unreadable date', raw, sourceRow: transaction.line };
  if (amount === undefined) return { error: 'Unreadable amount', raw, sourceRow: transaction.line };

  const currency = normalizeCurrency(transaction.currency) ?? context.currency;
  const charged = currency === context.currency ? undefined : chargedAmount(amount, transaction.currencyRate);
  const merchant = clean(transaction.name, 255);
  const description = clean(transaction.memo, 500) ?? merchant ?? clean(transaction.type, 50) ?? (amount < 0 ? 'Payment' : 'Deposit');
  const fitId = transaction.fitId?.trim();
  const trusted = fitId !== undefined && fitId !== '' && context.fitIds.get(fitId) === 1;
  let externalId: string;
  if (trusted) {
    externalId = `fitid:${fitId.slice(0, 240)}`;
  } else {
    const key = `${date.toISOString().slice(0, 10)}|${amount.toFixed(2)}`;
    const occurrence = context.occurrences.get(key) ?? 0;
    context.occurrences.set(key, occurrence + 1);
    externalId = `ofx-fp:${key}|${occurrence}`;
  }
  const normalized: NormalizedImportRow = {
    amount,
    date: date.toISOString(),
    description,
    externalId,
    externalIdTrusted: trusted,
    ...(currency ? { currency } : {}),
    ...(charged !== undefined && context.currency ? { originalAmount: charged, originalCurrency: context.currency } : {}),
    ...(merchant ? { merchant } : {}),
    ...(context.label ? { sourceAccountLabel: context.label } : {}),
  };
  return { normalized, raw, sourceRow: transaction.line };
}

/** A foreign amount at the rate the file states, or undefined with none. A rate of exactly 1 is a filler, not a rate. */
function chargedAmount(amount: number, rate: string | undefined): number | undefined {
  const decimal = parseImportDecimal(rate ?? '', '.');
  if (decimal === null) return undefined;
  const value = new Big(decimal);
  return value.lte(0) || value.eq(1) ? undefined : roundImportAmount(new Big(amount).times(value).toFixed());
}

function clean(value: string | undefined, maxLength: number): string | undefined {
  const text = value?.replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, maxLength) : undefined;
}

/** `YYYYMMDD`, optionally followed by a time and a timezone: the local posting date is the date. */
function parseOfxDate(value: string): Date | undefined {
  const match = /^(\d{4})(\d{2})(\d{2})/.exec(value.trim());
  if (!match) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return undefined;
  return date;
}

function normalizeCurrency(value: string | undefined): string | undefined {
  const code = value?.trim().toUpperCase();
  return code !== undefined && /^[A-Z]{3}$/.test(code) ? code : undefined;
}
