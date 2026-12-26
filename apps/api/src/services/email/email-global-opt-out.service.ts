import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';

import type { EntityManager } from '@mikro-orm/postgresql';

import { DI } from '@app/database/di';
import { EmailCategory } from '@service/email/email-preferences';
import { forgetLastUsed } from '@service/user/last-used';
import { BadRequestError, InternalServerError } from '@utils/errors';

/**
 * category -> `email_notification_preference` SQL column name (snake_case
 * counterpart of `EMAIL_CATEGORY_FLAG` in `email-preferences.ts`, which maps
 * to the camelCase entity field instead). Raw SQL here can't reuse the entity
 * field name directly, so this stays a fixed, reviewed list rather than a
 * generic camelCase->snake_case conversion.
 */
const CATEGORY_COLUMN: Record<EmailCategory, string> = {
  [EmailCategory.ACCOUNT_RECOVERY]: 'account_recovery_enabled',
  [EmailCategory.BANK_SYNC_ALERTS]: 'bank_sync_alerts_enabled',
  [EmailCategory.BUDGET_ALERTS]: 'budget_alerts_enabled',
  [EmailCategory.CREDIT_CARD_DUE_REMINDERS]: 'credit_card_due_reminders_enabled',
  [EmailCategory.GROWTH]: 'growth_emails_enabled',
  [EmailCategory.IMPORT_REMINDERS]: 'import_reminders_enabled',
  [EmailCategory.MONTHLY_STORY]: 'monthly_story_enabled',
  [EmailCategory.WEEKLY_INSIGHTS]: 'weekly_insights_enabled',
};

/**
 * v1: the original, category-less token, which budget alerts, weekly insights and the monthly story
 * carried until each kind got its own. The format is still accepted, with its old meaning ("turn
 * off budget alerts and weekly insights"), until the link expires like any other token
 * (`DEFAULT_TTL_SECONDS`, 30 days after it was sent). No email issues one any more.
 */
const LEGACY_TOKEN_VERSION = 1;
/**
 * v2: carries an explicit category (or the sentinel 'all' for a full account opt-out), as readable
 * base64url JSON with an HMAC (`payload.signature`). Emails no longer issue it; a link already sent
 * keeps working until it expires, like v1.
 */
const SIGNED_TOKEN_VERSION = 2;
/**
 * v3: the v2 claims, sealed. The link sits in a web address (browser history, the unsubscribe
 * page), so it shows nothing when decoded: not the account, nor the kind of email, nor the expiry.
 * One base64url segment, `version (1 byte) | IV (12) | AES-256-GCM ciphertext | tag (16)`, with
 * the version byte as additional data. The plaintext is the JSON claims padded with spaces to a
 * fixed length, so every link has the same length. Stateless: the key is derived (HKDF) from
 * `EMAIL_OPT_OUT_SIGNING_SECRET`, so no table and no new setting.
 */
const SEALED_TOKEN_VERSION = 3;
const SEALED_IV_BYTES = 12;
const SEALED_TAG_BYTES = 16;
const SEALED_PLAINTEXT_BYTES = 80;
const SEALED_KEY_INFO = 'wondermoney/email-opt-out-token/v3';
const DEFAULT_TTL_SECONDS = 60 * 60 * 24 * 30;
export const INVALID_EMAIL_OPT_OUT_TOKEN = 'INVALID_EMAIL_OPT_OUT_TOKEN';

/** Sentinel `cat` value for the "unsubscribe from everything" link — sets the account-wide `marketingOptOut`. */
export const GLOBAL_EMAIL_OPT_OUT_CATEGORY = 'all';
export type EmailOptOutTokenCategory = EmailCategory | typeof GLOBAL_EMAIL_OPT_OUT_CATEGORY;
const TOKEN_CATEGORY_VALUES: ReadonlySet<string> = new Set<string>([GLOBAL_EMAIL_OPT_OUT_CATEGORY, ...Object.values(EmailCategory)]);
const isTokenCategory = (value: string): value is EmailOptOutTokenCategory => TOKEN_CATEGORY_VALUES.has(value);

interface OptOutServiceOptions {
  em?: EntityManager;
  now?: () => Date;
  secret?: string;
}

/**
 * What redeeming a token turns off, for the page that asks before it does: one kind of email (two
 * for a legacy token), or every optional email. It names the kinds only, never the person.
 */
export type EmailOptOutScope =
  | { categories: EmailCategory[]; scope: 'categories' }
  | { scope: 'all' };

/** The two kinds a legacy (v1) token turns off. */
const LEGACY_TOKEN_CATEGORIES: readonly EmailCategory[] = [EmailCategory.BUDGET_ALERTS, EmailCategory.WEEKLY_INSIGHTS];

/** A v1 payload never carries `cat`; a v2 or v3 payload always does (validated in `validateToken`). */
type TokenPayload =
  | { cat: EmailOptOutTokenCategory; exp: number; sub: number; v: typeof SEALED_TOKEN_VERSION | typeof SIGNED_TOKEN_VERSION }
  | { exp: number; sub: number; v: typeof LEGACY_TOKEN_VERSION };

/** Claims as read from a token, before they are checked. */
interface RawClaims { cat?: unknown; exp?: unknown; sub?: unknown; v?: unknown }

/** Sealing keys by secret, each derived once per process (`sealingKey`). */
const sealingKeys = new Map<string, Buffer>();

export class EmailGlobalOptOutService {
  private readonly injectedEm?: EntityManager;
  private readonly now: () => Date;
  private readonly secret?: string;

  private get em(): EntityManager {
    return this.injectedEm ?? DI.em;
  }

  constructor(options: OptOutServiceOptions = {}) {
    this.injectedEm = options.em;
    this.now = options.now ?? (() => new Date());
    this.secret = options.secret;
  }

  /** Legacy entrypoint kept so nothing that already calls it breaks; delegates to `applyOptOut`. */
  async applyGlobalOptOut(token: string): Promise<void> {
    return this.applyOptOut(token);
  }

  /**
   * Applies whatever the validated token authorizes:
   * - v1 (legacy, no `cat`): unchanged behavior — disables budget+weekly.
   * - v2 or v3 with `cat === 'all'`: sets the account-wide `marketingOptOut`.
   * - v2 or v3 with a specific category: disables only that category's flag.
   */
  async applyOptOut(token: string): Promise<void> {
    const payload = this.validateToken(token);
    if (payload.v === LEGACY_TOKEN_VERSION) return this.applyLegacyOptOut(payload.sub);
    if (payload.cat === GLOBAL_EMAIL_OPT_OUT_CATEGORY) return this.applyAccountWideOptOut(payload.sub);
    return this.applyCategoryOptOut(payload.sub, payload.cat);
  }

  /** What `applyOptOut` would turn off for this token, without changing anything. Throws on an invalid or expired one. */
  describeToken(token: string): EmailOptOutScope {
    const payload = this.validateToken(token);
    if (payload.v === LEGACY_TOKEN_VERSION) return { categories: [...LEGACY_TOKEN_CATEGORIES], scope: 'categories' };
    if (payload.cat === GLOBAL_EMAIL_OPT_OUT_CATEGORY) return { scope: 'all' };
    return { categories: [payload.cat], scope: 'categories' };
  }

  /** New category-scoped (or account-wide, via `cat: 'all'`) unsubscribe token: sealed (v3), so it reads as nothing. */
  generateCategoryToken(appuserKey: number, category: EmailOptOutTokenCategory, ttlSeconds = DEFAULT_TTL_SECONDS): string {
    if (!TOKEN_CATEGORY_VALUES.has(category)) throw new BadRequestError(INVALID_EMAIL_OPT_OUT_TOKEN);
    return this.seal({ cat: category, ...this.claim(appuserKey, ttlSeconds) });
  }

  /**
   * Legacy v1 token generator, kept for the tests that prove an old link still works. Emails carry
   * a category token (`generateCategoryToken`) for their own kind.
   */
  generateToken(appuserKey: number, ttlSeconds = DEFAULT_TTL_SECONDS): string {
    const payload: TokenPayload = { ...this.claim(appuserKey, ttlSeconds), v: LEGACY_TOKEN_VERSION };
    return this.signToken(payload);
  }

  /**
   * The claims of a sealed (v3) token, or of a signed (v1, v2) one sent before tokens were sealed.
   * Any token that is altered, sealed or signed under another secret, or expired is refused alike.
   */
  validateToken(token: string): TokenPayload {
    const claims = token.includes('.') ? this.openSigned(token) : this.openSealed(token);
    try {
      const nowSeconds = Math.floor(this.now().getTime() / 1000);
      const { cat, exp, sub, v } = claims;
      if (!Number.isSafeInteger(sub) || typeof sub !== 'number' || sub < 1) throw new Error('invalid');
      if (!Number.isSafeInteger(exp) || typeof exp !== 'number' || exp <= nowSeconds) throw new Error('invalid');
      if (v === LEGACY_TOKEN_VERSION) {
        if (cat !== undefined) throw new Error('invalid');
        return { exp, sub, v };
      }
      if (v !== SIGNED_TOKEN_VERSION && v !== SEALED_TOKEN_VERSION) throw new Error('invalid');
      if (typeof cat !== 'string' || !isTokenCategory(cat)) throw new Error('invalid');
      return { cat, exp, sub, v };
    } catch {
      throw new BadRequestError(INVALID_EMAIL_OPT_OUT_TOKEN);
    }
  }

  private async applyAccountWideOptOut(appuserKey: number): Promise<void> {
    await this.em.transactional(async (tx) => {
      if (!(await this.lockAppuser(tx, appuserKey))) return;
      await tx.getConnection().execute(
        'update "appuser" set "marketing_opt_out" = coalesce("marketing_opt_out", ?), "last_used_on" = null where "appuser_key" = ?',
        [this.now(), appuserKey],
        'run',
        tx.getTransactionContext(),
      );
    });
  }

  private async applyCategoryOptOut(appuserKey: number, category: EmailCategory): Promise<void> {
    const column = CATEGORY_COLUMN[category];
    await this.em.transactional(async (tx) => {
      if (!(await this.lockAppuser(tx, appuserKey))) return;
      const now = this.now();
      await tx.getConnection().execute(
        `insert into "email_notification_preference" ("appuser_key", "${column}", "created_at", "updated_at")
         values (?, false, ?, ?)
         on conflict ("appuser_key") do update set "${column}" = false, "updated_at" = excluded."updated_at"`,
        [appuserKey, now, now],
        'run',
        tx.getTransactionContext(),
      );
      if (category === EmailCategory.GROWTH) await forgetLastUsed(tx, appuserKey);
    });
  }

  private async applyLegacyOptOut(appuserKey: number): Promise<void> {
    await this.em.transactional(async (tx) => {
      if (!(await this.lockAppuser(tx, appuserKey))) return;
      const now = this.now();
      await tx.getConnection().execute(
        `insert into "email_notification_preference" ("appuser_key", "budget_alerts_enabled", "weekly_insights_enabled", "created_at", "updated_at")
         values (?, false, false, ?, ?)
         on conflict ("appuser_key") do update set "budget_alerts_enabled" = false, "weekly_insights_enabled" = false, "updated_at" = excluded."updated_at"`,
        [appuserKey, now, now],
        'run',
        tx.getTransactionContext(),
      );
    });
  }

  private claim(appuserKey: number, ttlSeconds: number): { exp: number; sub: number } {
    if (!Number.isSafeInteger(appuserKey) || appuserKey < 1 || !Number.isSafeInteger(ttlSeconds) || ttlSeconds < 1) throw new BadRequestError(INVALID_EMAIL_OPT_OUT_TOKEN);
    return { exp: Math.floor(this.now().getTime() / 1000) + ttlSeconds, sub: appuserKey };
  }

  /**
   * Locks the appuser row for update inside an in-flight transaction; returns whether it exists.
   * Every statement here passes the transaction's context: without it, `execute` takes another
   * pooled connection, and the lock and the write would each run outside the transaction.
   */
  private async lockAppuser(tx: EntityManager, appuserKey: number): Promise<boolean> {
    const lockedResult = await tx.getConnection().execute<{ appuserKey: number }>(
      'select "appuser_key" as "appuserKey" from "appuser" where "appuser_key" = ? for update',
      [appuserKey],
      'get',
      tx.getTransactionContext(),
    );
    return Boolean(lockedResult as undefined | { appuserKey: number });
  }

  /** A v3 token's claims, or a refusal when it was altered or sealed under another secret. */
  private openSealed(token: string): RawClaims {
    const key = sealingKey(this.signingSecret());
    const sealed = Buffer.from(token, 'base64url');
    // Only the canonical spelling: base64url decoding ignores a stray trailing character.
    const expectedBytes = 1 + SEALED_IV_BYTES + SEALED_PLAINTEXT_BYTES + SEALED_TAG_BYTES;
    if (sealed.length !== expectedBytes || sealed.toString('base64url') !== token || sealed[0] !== SEALED_TOKEN_VERSION) {
      throw new BadRequestError(INVALID_EMAIL_OPT_OUT_TOKEN);
    }
    try {
      const iv = sealed.subarray(1, 1 + SEALED_IV_BYTES);
      const tag = sealed.subarray(sealed.length - SEALED_TAG_BYTES);
      const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: SEALED_TAG_BYTES });
      decipher.setAAD(sealed.subarray(0, 1));
      decipher.setAuthTag(tag);
      const plaintext = Buffer.concat([decipher.update(sealed.subarray(1 + SEALED_IV_BYTES, sealed.length - SEALED_TAG_BYTES)), decipher.final()]);
      const claims = JSON.parse(plaintext.toString('utf8')) as RawClaims;
      return { cat: claims.cat, exp: claims.exp, sub: claims.sub, v: SEALED_TOKEN_VERSION };
    } catch {
      throw new BadRequestError(INVALID_EMAIL_OPT_OUT_TOKEN);
    }
  }

  /** A v1 or v2 token's claims, or a refusal when its signature does not match. */
  private openSigned(token: string): RawClaims {
    const [encodedPayload, signature, extra] = token.split('.');
    if (!encodedPayload || !signature || extra !== undefined) throw new BadRequestError(INVALID_EMAIL_OPT_OUT_TOKEN);
    const expected = Buffer.from(this.sign(encodedPayload), 'base64url');
    const actual = Buffer.from(signature, 'base64url');
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new BadRequestError(INVALID_EMAIL_OPT_OUT_TOKEN);
    try {
      const claims = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8')) as RawClaims;
      // A signed token is v1 or v2 only: v3 exists only sealed.
      if (claims.v !== LEGACY_TOKEN_VERSION && claims.v !== SIGNED_TOKEN_VERSION) throw new Error('invalid');
      return claims;
    } catch {
      throw new BadRequestError(INVALID_EMAIL_OPT_OUT_TOKEN);
    }
  }

  private seal(claims: { cat: EmailOptOutTokenCategory; exp: number; sub: number }): string {
    const json = Buffer.from(JSON.stringify(claims), 'utf8');
    if (json.length > SEALED_PLAINTEXT_BYTES) throw new InternalServerError('EMAIL_OPT_OUT_TOKEN_TOO_LONG');
    const plaintext = Buffer.alloc(SEALED_PLAINTEXT_BYTES, ' ');
    json.copy(plaintext);
    const version = Buffer.from([SEALED_TOKEN_VERSION]);
    const iv = randomBytes(SEALED_IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', sealingKey(this.signingSecret()), iv, { authTagLength: SEALED_TAG_BYTES });
    cipher.setAAD(version);
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    return Buffer.concat([version, iv, ciphertext, cipher.getAuthTag()]).toString('base64url');
  }

  private sign(value: string): string {
    return createHmac('sha256', this.signingSecret()).update(value).digest('base64url');
  }

  private signingSecret(): string {
    const secret = this.secret ?? process.env['EMAIL_OPT_OUT_SIGNING_SECRET'];
    if (!secret || secret.length < 32) throw new InternalServerError('EMAIL_OPT_OUT_SIGNING_SECRET_NOT_CONFIGURED');
    return secret;
  }

  /** v1 tokens only, which tests still mint to prove an old link works. */
  private signToken(payload: TokenPayload): string {
    const encodedPayload = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${encodedPayload}.${this.sign(encodedPayload)}`;
  }
}

/** The AES-256-GCM key v3 tokens are sealed with, derived from the signing secret. */
function sealingKey(secret: string): Buffer {
  let key = sealingKeys.get(secret);
  if (!key) {
    key = Buffer.from(hkdfSync('sha256', secret, Buffer.alloc(0), SEALED_KEY_INFO, 32));
    sealingKeys.set(secret, key);
  }
  return key;
}

export const emailGlobalOptOutService = new EmailGlobalOptOutService();
