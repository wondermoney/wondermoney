import { routeTemplate } from './contract-drift'

/**
 * How long a request to the API may take. Every request has a limit, and this is where it is set;
 * a screen may stop waiting sooner. A request over its limit ends as a
 * lost connection (`ApiError('network')`), and a save that had been sent may still have been made.
 * The limit covers the whole request: the session check, a token refresh, sending it and reading
 * the body.
 */
export const REQUEST_LIMIT_MS = 30_000

/**
 * The assistant writes its answer for as long as it takes, so its limit is on silence: it starts
 * again with every piece of text. A model that looks something up is quiet for a while.
 */
export const STREAM_SILENCE_LIMIT_MS = 180_000

/** One file sent straight to storage, outside the API client: the largest one on a slow connection. */
export const FILE_UPLOAD_LIMIT_MS = 300_000

const SECOND = 1_000

/**
 * What takes longer by nature. Each limit is above what the server itself allows the work to
 * take, except for market data: its worst case (three tries of 30 s, one symbol after another) is
 * longer than anyone waits.
 *
 * Work the server queues (bank syncs, exports, reading and committing an import, applying rules)
 * answers at once, so the default is enough for it.
 */
const SLOW_REQUESTS: Readonly<Record<string, number>> = {
  // A model reads the document, 120 s at most; for a receipt the photo is sent first.
  'POST /v1/account/transaction/ocr': 240 * SECOND,
  // The file is fetched and read (35 s), then a model may name its columns (60 s).
  'POST /v1/account/:param/transaction/import/preview': 150 * SECOND,
  'POST /v1/portfolio-import-sessions/:param/column-mapping/suggest': 150 * SECOND,
  // Every symbol the server doesn't know is looked up, one after another.
  'PATCH /v1/portfolio-import-sessions/:param/column-mapping': 180 * SECOND,
  'PATCH /v1/portfolio-import-sessions/:param/asset-mappings': 180 * SECOND,

  // The import screen stops waiting for these itself, after 60 s, with its own message.
  'POST /v1/portfolio/:param/import-sessions': 90 * SECOND,
  'GET /v1/portfolio-import-sessions/:param': 90 * SECOND,
  'POST /v1/portfolio-import-sessions/:param/parse': 90 * SECOND,
  'POST /v1/portfolio-import-sessions/:param/confirm': 90 * SECOND,

  // The files behind these are copied, checked or deleted while the app waits.
  'PUT /v1/account/transaction/ocr/:param/confirm': 60 * SECOND,
  'POST /v1/account/transaction/:param/attachments': 60 * SECOND,
  'DELETE /v1/account/transaction/:param/attachments/:param': 60 * SECOND,
  'DELETE /v1/user/me': 180 * SECOND,

  // The bank, or the service that reaches it, answers while the app waits: 30 s at most.
  'GET /v1/banking/bank': 60 * SECOND,
  'POST /v1/banking/bank/:param/start': 60 * SECOND,
  'DELETE /v1/banking/requisition/:param': 60 * SECOND,
  'POST /v1/banking/simplefin/connections': 60 * SECOND,
  'POST /v1/user/enable-banking-credential': 60 * SECOND,
  'POST /v1/user/enable-banking-credential/activate': 60 * SECOND,
  // An email is sent before the answer: 20 s.
  'POST /v1/user/enable-banking-credential/setup-link': 60 * SECOND,

  // Signing in has its own message after 20 s and still takes a later answer.
  'POST /v1/auth/callback': 60 * SECOND,

  // Saved first; the price and the history of the portfolio come before the answer.
  'POST /v1/portfolio/:param/transaction': 120 * SECOND,
  'PUT /v1/portfolio/:param/transaction/:param': 120 * SECOND,
  'DELETE /v1/portfolio/:param/transaction/:param': 120 * SECOND,

  // Market data is asked for while the app waits.
  'GET /v1/portfolio/performance': 60 * SECOND,
  'GET /v1/portfolio/:param/performance': 60 * SECOND,
  'GET /v1/portfolio/calendar': 60 * SECOND,
  'GET /v1/financial-markets/screener': 60 * SECOND,
  'GET /v1/financial-markets/ticker/search': 60 * SECOND,
  'GET /v1/financial-markets/ticker/:param/info': 60 * SECOND,
  'GET /v1/financial-markets/ticker/:param/quote': 60 * SECOND,
  'GET /v1/financial-markets/ticker/:param/historical-price': 60 * SECOND,
  'GET /v1/financial-markets/ticker/:param/historical-dividend': 60 * SECOND,
  'GET /v1/financial-markets/ticker/:param/earnings': 60 * SECOND,
  'GET /v1/financial-markets/ticker/:param/financials': 60 * SECOND,

  // Up to 5,000 transactions in one change, or every transaction read through.
  'PATCH /v1/account/transaction': 120 * SECOND,
  'DELETE /v1/account/transaction': 120 * SECOND,
  'POST /v1/assistant/proposals/:param/apply': 120 * SECOND,
  'POST /v1/recurring/detect': 60 * SECOND,
  'POST /v1/rule/preview': 60 * SECOND,
  'POST /v1/rule/:param/apply': 60 * SECOND,
  'POST /v1/rule/apply-all': 60 * SECOND,
}

/** The report exports: a file of everything in the period. */
const CSV_REPORT_LIMIT_MS = 60 * SECOND

export const SLOW_REQUEST_ROUTES = Object.keys(SLOW_REQUESTS)

/** How long this request may take in all. */
export function requestLimitMs(endpoint: Readonly<{ method: string; path: string }>): number {
  const route = routeTemplate(endpoint.method, endpoint.path)
  return SLOW_REQUESTS[route] ?? (route.endsWith('.csv') ? CSV_REPORT_LIMIT_MS : REQUEST_LIMIT_MS)
}
