import logger from '@utils/logger';

/**
 * Finding IGCP's monthly Certificados de Aforro rate announcement.
 *
 * Each month IGCP posts one news item, "Taxas de Juro dos Certificados de Aforro das Séries …
 * em <mês> de <ano>". Its address is a slug of that title, which is not stable: October 2026's
 * title dropped the "de" before the year, so its page is `…-em-outubro-2026` while every other
 * month is `…-em-<mês>-de-<ano>`, and a built address answered 404 all month. So the page is
 * looked up on IGCP's own news listing, searched by title, and the built address is only the
 * fall-back for when the listing cannot be read or does not name the month.
 *
 * The listing (re-checked live on 2026-11-30): `/pt/noticias?title=<words>&page=<n>` answers ten
 * items a page, newest first, each a `<a href="/pt/noticias/<slug>"><span><title></span></a>`.
 * Titles vary in case ("em Maio de 2025") and are sometimes cut short with "...", so a month is
 * read from the title and, failing that, from the slug.
 */

export const IGCP_ORIGIN = 'https://www.igcp.pt';
export const IGCP_NEWS_LISTING_URL = `${IGCP_ORIGIN}/pt/noticias`;
/** The words every monthly announcement's title starts with; the listing's title search. */
const ANNOUNCEMENT_TITLE_SEARCH = 'Taxas de Juro dos Certificados de Aforro';
/**
 * Ten items a page and one announcement a month: three pages reach well past the twelve months
 * the sync looks back, with room for the odd unrelated item the title search also matches.
 */
const LISTING_MAX_PAGES = 3;
const LISTING_FETCH_TIMEOUT_MS = 30_000;

export const PT_MONTHS = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
] as const;

/** `Date` -> `YYYY-MM-01`, in UTC, for the `date`-typed `effective_month` column. */
export function toEffectiveMonth(month: Date): string {
  return `${month.getUTCFullYear()}-${String(month.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

/** One page of the news listing, searched by the announcements' title. */
export function buildAnnouncementListingUrl(page: number): string {
  const url = new URL(IGCP_NEWS_LISTING_URL);
  url.searchParams.set('title', ANNOUNCEMENT_TITLE_SEARCH);
  url.searchParams.set('page', String(page));
  return url.toString();
}

/**
 * The month's news page at the address most months have used, `…-em-<mês>-de-<ano>`. Only a
 * fall-back: the listing is the source of truth for where a month's announcement is.
 */
export function buildAnnouncementUrl(targetMonth: Date): string {
  const monthName = PT_MONTHS[targetMonth.getUTCMonth()];
  return `${IGCP_ORIGIN}/pt/noticias/taxas-de-juro-dos-certificados-de-aforro-das-series-b-d-e-e-f-em-${monthName}-de-${targetMonth.getUTCFullYear()}`;
}

/** Lower case, without accents, entities or extra spaces: "Março" and "Mar&ccedil;o" both read "marco". */
function foldText(text: string): string {
  return text
    .replaceAll(/<[^>]*>/g, ' ')
    .replaceAll(/&(?:nbsp|#160);/gi, ' ')
    .replaceAll(/&([a-z])(?:acute|grave|cedil|tilde|circ|uml);/gi, '$1')
    .replaceAll('&amp;', '&')
    .normalize('NFD')
    .replaceAll(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replaceAll(/\s+/g, ' ')
    .trim();
}

const FOLDED_MONTHS = PT_MONTHS.map((month) => foldText(month));
const MONTH_ALTERNATION = FOLDED_MONTHS.join('|');
/** "taxas de juro dos certificados de aforro … em outubro [de] 2026", on a folded title. */
const TITLE_MONTH_PATTERN = new RegExp(`^taxas de juro dos certificados de aforro\\b.*\\bem (${MONTH_ALTERNATION}) (?:de )?(\\d{4})\\b`, 'u');
/** The same, on the slug: `/pt/noticias/taxas-de-juro-dos-certificados-de-aforro-…-em-outubro[-de]-2026[-1]`. */
const SLUG_MONTH_PATTERN = new RegExp(`^/pt/noticias/taxas-de-juro-dos-certificados-de-aforro-[a-z0-9-]*?-em-(${MONTH_ALTERNATION})-(?:de-)?(\\d{4})(?:-\\d+)?$`, 'u');
/** A listing item's link, relative or absolute, and what it wraps. */
const LISTING_LINK_PATTERN = /<a\s[^>]*?href="(?:https?:\/\/(?:www\.)?igcp\.pt)?(\/pt\/noticias\/[^"?#]+)"[^>]*>([\s\S]*?)<\/a>/giu;
const PAGE_TITLE_PATTERN = /<h1\s[^>]*?class="[^"]*\bpage-title\b[^"]*"[^>]*>([\s\S]*?)<\/h1>/iu;

/** The month, `YYYY-MM-01`, an announcement title names, or `null` when it is no announcement title. */
function effectiveMonthOf(match: null | RegExpExecArray): null | string {
  const monthIndex = FOLDED_MONTHS.indexOf(match?.[1] ?? '');
  if (monthIndex === -1 || !match?.[2]) return null;
  return `${match[2]}-${String(monthIndex + 1).padStart(2, '0')}-01`;
}

/** One monthly rate announcement named on the listing. */
export interface ListedAnnouncement {
  /** The month whose rates it announces, `YYYY-MM-01`. */
  effectiveMonth: string;
  url: string;
}

/** What a run learnt from the news listing. */
export interface AnnouncementLookup {
  /** The announcement page found on the listing for each wanted month, by `YYYY-MM-01`. */
  found: Map<string, string>;
  /** False when the listing's first page could not be read, so nothing was looked up there. */
  listingRead: boolean;
}

/**
 * The monthly rate announcements a listing page names, in the order it lists them (newest first).
 * Anything else on the page, news or navigation, is skipped, and so is an item whose title and
 * address name different months: which one is right cannot be told, and a wrong one would write
 * one month's rate under another.
 */
export function parseAnnouncementListing(html: string): ListedAnnouncement[] {
  const announcements: ListedAnnouncement[] = [];
  for (const [, href, inner] of html.matchAll(LISTING_LINK_PATTERN)) {
    if (!href) continue;
    const fromTitle = effectiveMonthOf(TITLE_MONTH_PATTERN.exec(foldText(inner ?? '')));
    const fromAddress = effectiveMonthOf(SLUG_MONTH_PATTERN.exec(foldText(decodeURIComponentSafe(href))));
    if (fromTitle && fromAddress && fromTitle !== fromAddress) {
      logger.warn({ fromAddress, fromTitle, href }, 'IGCP listing item names two different months; skipped');
      continue;
    }
    const effectiveMonth = fromTitle ?? fromAddress;
    if (effectiveMonth) announcements.push({ effectiveMonth, url: `${IGCP_ORIGIN}${href}` });
  }
  return announcements;
}

/**
 * The month an announcement page's own heading names, `YYYY-MM-01`, or `null` when the page has no
 * announcement heading. Guards against reading one month's page as another's: the body's sentence
 * cannot, since November 2026's page says "em novembro de 2025 foi fixada em 2,500%".
 */
export function announcementPageMonth(html: string): null | string {
  const heading = PAGE_TITLE_PATTERN.exec(html)?.[1];
  return heading === undefined ? null : effectiveMonthOf(TITLE_MONTH_PATTERN.exec(foldText(heading)));
}

function decodeURIComponentSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Looks the wanted months' announcements up on IGCP's news listing, reading a page at a time until
 * every month is found, a page names none, or the listing has gone back past the oldest wanted
 * month. Never throws: an unreadable listing leaves the months unfound, and the caller falls back
 * to the built address.
 */
export async function findAnnouncementUrls(effectiveMonths: readonly string[], fetchImpl: typeof fetch): Promise<AnnouncementLookup> {
  const found = new Map<string, string>();
  const wanted = new Set(effectiveMonths);
  const oldestWanted = [...wanted].sort()[0];
  let listingRead = false;

  for (let page = 0; page < LISTING_MAX_PAGES && found.size < wanted.size; page += 1) {
    const url = buildAnnouncementListingUrl(page);
    let html: string;
    try {
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(LISTING_FETCH_TIMEOUT_MS) });
      if (!response.ok) throw new Error(`IGCP news listing returned ${response.status}`);
      html = await response.text();
    } catch (error) {
      logger.warn({ error, url }, 'IGCP news listing could not be read; falling back to the built announcement address');
      break;
    }
    if (page === 0) listingRead = true;

    const announcements = parseAnnouncementListing(html);
    if (page === 0 && announcements.length === 0) {
      logger.warn({ url }, 'IGCP news listing names no rate announcement; its layout may have changed');
    }
    for (const { effectiveMonth, url: announcementUrl } of announcements) {
      // Newest first, so the first item for a month is its latest posting.
      if (wanted.has(effectiveMonth) && !found.has(effectiveMonth)) found.set(effectiveMonth, announcementUrl);
    }
    if (announcements.length === 0) break;
    if (oldestWanted && announcements.some(({ effectiveMonth }) => effectiveMonth < oldestWanted)) break;
  }

  return { found, listingRead };
}
