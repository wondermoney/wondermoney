import type { NextFunction, Request, Response } from 'express';

import { defaultBrowserOrigins, resolveAppUrl } from '@config/instance-urls';
import { resolveAuthCookiePrefix } from '@service/auth/cookie-prefix';
import { ERROR_CODE, ForbiddenError } from '@utils/errors';

const MUTATING_METHODS = new Set(['DELETE', 'PATCH', 'POST', 'PUT']);
const EXEMPT_PATH_PREFIXES = ['/v1/admin', '/v1/internal'];
const DEFAULT_AUTH_COOKIE_PREFIX = 'better-auth';
// Any local port, not just the fixed list above — see isCsrfOriginAllowed().
const LOCALHOST_ORIGIN_PATTERN = /^http:\/\/localhost:\d+$/;

export function csrfOriginProtection(req: Request, _res: Response, next: NextFunction) {
  if (!MUTATING_METHODS.has(req.method)) { next(); return; }
  if (isExemptPath(req.path)) { next(); return; }

  if (!hasCookieAuth(req)) { next(); return; }

  const requestOrigin = normalizeOrigin(getRequestOrigin(req));
  if (!requestOrigin || !isCsrfOriginAllowed(requestOrigin)) {
    next(new ForbiddenError('Invalid request origin', ERROR_CODE.REQUEST_ORIGIN_REFUSED)); return;
  }

  next();
}

export function getCsrfAllowedOrigins(env: NodeJS.ProcessEnv = process.env) {
  const configuredValue = env['CSRF_ALLOWED_ORIGINS'];
  if (configuredValue?.trim()) return parseOrigins(configuredValue);

  const appEnv = normalizeAppEnv(env['APP_ENV'] || env['NODE_ENV']);
  return defaultBrowserOrigins(appEnv, resolveAppUrl(env, appEnv));
}

/**
 * Whether `origin` is allowed to make a cookie-authenticated mutation.
 *
 * Wraps getCsrfAllowedOrigins() with one additional carve-out: in local
 * development only (never staging or production), with no explicit
 * CSRF_ALLOWED_ORIGINS override configured, any `http://localhost:<port>`
 * origin is accepted. A dev/QA session running the web app on a
 * non-default port (e.g. because the default port is already taken) would
 * otherwise get a hard 403 on every signup/login callback.
 * The explicit env-var override, when set, remains authoritative and is
 * never widened.
 */
export function isCsrfOriginAllowed(origin: string, env: NodeJS.ProcessEnv = process.env) {
  if (getCsrfAllowedOrigins(env).includes(origin)) return true;

  if (env['CSRF_ALLOWED_ORIGINS']?.trim()) return false;

  const appEnv = normalizeAppEnv(env['APP_ENV'] || env['NODE_ENV']);
  return appEnv === 'development' && LOCALHOST_ORIGIN_PATTERN.test(origin);
}

/**
 * Resolves the core better-auth session cookie name for this instance (e.g.
 * `better-auth.session_token`, `prod.better-auth.session_token`, or `<AUTH_COOKIE_PREFIX>.session_token`).
 */
export function getSessionCookieName(env: NodeJS.ProcessEnv = process.env): string {
  const appEnv = normalizeAppEnv(env['APP_ENV'] || env['NODE_ENV']);
  const apiUrl = env['API_URL']?.trim() || env['BETTER_AUTH_URL']?.trim() || '';
  const prefix = resolveAuthCookiePrefix(env, { apiUrl, isProduction: appEnv === 'production' });
  return `${prefix ?? DEFAULT_AUTH_COOKIE_PREFIX}.session_token`;
}

function getRequestOrigin(req: Request) {
  return req.get('Origin') || req.get('Referer') || '';
}

function hasCookieAuth(req: Request, env: NodeJS.ProcessEnv = process.env) {
  const cookies = req.cookies as unknown;
  if (!cookies || typeof cookies !== 'object') return false;

  const sessionCookie = getSessionCookieName(env);
  return Object.keys(cookies).some((cookieName) => isSessionCookieName(cookieName, sessionCookie));
}

function isExemptPath(path: string) {
  return EXEMPT_PATH_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

function isSessionCookieName(cookieName: string, sessionCookie: string) {
  const stripped = cookieName.replace(/^__(?:Secure|Host)-/, '');
  if (stripped === sessionCookie) return true;
  return stripped.startsWith(sessionCookie) && /^\.\d+$/.test(stripped.slice(sessionCookie.length));
}

function normalizeAppEnv(value: string | undefined) {
  const appEnv = value?.trim().toLowerCase();
  if (appEnv === 'production' || appEnv === 'staging') return appEnv;
  if (!appEnv || appEnv === 'development' || appEnv === 'test' || appEnv === 'local') return 'development';

  return 'production';
}

function normalizeOrigin(value: string) {
  try {
    return new URL(value).origin;
  } catch {
    return '';
  }
}

function parseOrigins(value: string | undefined) {
  return value
    ?.split(',')
    .map((origin) => origin.trim())
    .map(normalizeOrigin)
    .filter(Boolean) ?? [];
}
