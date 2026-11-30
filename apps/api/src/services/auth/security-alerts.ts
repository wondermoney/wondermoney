import type { SecurityAlertEvent } from '@wondermoney/react-email';
import type { BetterAuthPlugin } from 'better-auth';
import { createAuthMiddleware } from 'better-auth/api';

/**
 * Where the security emails come from: better-auth's own hooks, after the change is saved
 * (`services/email/security-email.service.ts` sends them, `sign-in-device.service.ts` decides
 * whether a sign-in is from a new device).
 *
 * | Email | Trigger |
 * |---|---|
 * | new sign-in | an endpoint that completes a sign-in leaves a session (`newSession`); a session made outside any endpoint (the mobile app's QR pairing) |
 * | password changed | `/change-password`, `/reset-password` |
 * | password added | `/reset-password` for an account that had no password (it only used Google, Apple or single sign-on) |
 * | two-factor on or off | a write that changes the user's `twoFactorEnabled` |
 * | passkey added or removed | `/passkey/verify-registration`, `/passkey/delete-passkey` |
 *
 * A completed sign-in is what this plugin sees after the two-factor plugin and `twoFactorOAuthGuard`
 * ran (it is listed after them): for an account with two-factor on they take the first factor's
 * session back, so only the code's verification counts. That verification also re-issues the
 * session when two-factor is being turned on, so a `/two-factor/verify-*` call is a sign-in only
 * when the request carried the pending sign-in cookie.
 *
 * Every handler runs in the background and its failure is reported, never thrown, and so is a
 * failure of a hook's own lookups: an email can neither fail nor delay the sign-in or the change.
 */

export type SecurityChangeEvent = Exclude<SecurityAlertEvent, 'new_sign_in'>;

/** A saved change, as a hook saw it. `eventKey` stays the same when a hook runs again for it. */
export interface SecurityChange {
  authUserId: string;
  event: SecurityChangeEvent;
  eventKey: string;
  occurredAt: Date;
  userAgent: null | string;
}

/** What the plugin hands on: each runs in the background, after the change is saved. */
export interface SecurityAlertsHandlers {
  changed(change: SecurityChange): Promise<unknown>;
  /** Where a failure goes: a handler's, or a hook's own lookup. Never thrown back into better-auth. */
  reportError(error: unknown, context: Record<string, unknown>): void;
  /** A session was refreshed: its device is in use. */
  seen(input: DeviceInUse): Promise<unknown>;
  signedIn(signIn: SignIn): Promise<unknown>;
}

/** A device in use on the account, with, lazily, the account's recent sessions' user agents. */
export interface DeviceInUse {
  authUserId: string;
  occurredAt: Date;
  /**
   * The user agents of the account's other sessions from the last 30 days, expired ones included:
   * read only when the account's devices are first recorded, so the ones it already used count.
   */
  recentSessionUserAgents: () => Promise<readonly (null | string | undefined)[]>;
  userAgent: null | string;
}

/** A completed sign-in: its session as well. */
export interface SignIn extends DeviceInUse {
  sessionId: string;
}

/** Endpoints whose session is a completed sign-in. */
const SIGN_IN_PATHS = new Set([
  '/callback/:id',
  '/passkey/verify-authentication',
  '/sign-in/email',
  '/sign-in/social',
]);
/** The second factor's endpoints: a sign-in only when the pending sign-in cookie came with them. */
const TWO_FACTOR_PATHS = new Set(['/two-factor/verify-backup-code', '/two-factor/verify-otp', '/two-factor/verify-totp']);
/** The two-factor plugin's pending sign-in cookie (`TWO_FACTOR_COOKIE_NAME`, also in `two-factor-oauth-guard.ts`). */
const TWO_FACTOR_PENDING_COOKIE = 'two_factor';
/** How far back the account's sessions count as devices it already uses, when they are first recorded. */
const RECENT_SESSION_DAYS = 30;

interface CredentialLookup {
  findCredentialAccount(userId: string): Promise<null | { password?: null | string; updatedAt: Date | string }>;
}

interface HookContext {
  body?: unknown;
  context: {
    adapter: SessionAdapter;
    createAuthCookie(name: string): { name: string };
    internalAdapter: CredentialLookup & {
      findVerificationValue(identifier: string): Promise<null | { value: string }>;
    };
    newSession?: null | { session: { createdAt: Date | string; id: string; userAgent?: null | string; userId: string } };
    returned?: unknown;
    secret: string;
    session?: null | { user: { id: string; twoFactorEnabled?: boolean | null } };
  };
  getSignedCookie(name: string, secret: string): Promise<false | null | string>;
  headers?: Headers;
  path?: string;
  query?: unknown;
  request?: Request;
}

interface SessionAdapter {
  findMany<T>(input: { model: string; where: { field: string; operator?: 'gte' | 'ne'; value: unknown }[] }): Promise<T[]>;
}

const userAgentOf = (ctx: null | undefined | { headers?: Headers; request?: Request }): null | string =>
  ctx?.headers?.get('user-agent') ?? ctx?.request?.headers.get('user-agent') ?? null;

const succeeded = (returned: unknown): boolean =>
  returned !== undefined && !(returned instanceof Error) && !(returned instanceof Response && !returned.ok);

const time = (value: Date | string): Date => (value instanceof Date ? value : new Date(value));

/** The user agents of `userId`'s sessions from the last 30 days, expired ones included, but `exceptId`. */
const recentSessionUserAgents = (adapter: SessionAdapter, userId: string, exceptId?: string) => async () => {
  const since = new Date(Date.now() - RECENT_SESSION_DAYS * 24 * 60 * 60 * 1000);
  const sessions = await adapter.findMany<{ id: string; userAgent?: null | string }>({
    model: 'session',
    where: [{ field: 'userId', value: userId }, { field: 'updatedAt', operator: 'gte', value: since }],
  });
  return sessions.filter((session) => session.id !== exceptId).map((session) => session.userAgent);
};

export function securityAlerts(handlers: SecurityAlertsHandlers): BetterAuthPlugin {
  /** In the background: the request neither waits for it nor fails with it. */
  const run = (task: () => Promise<unknown>, context: Record<string, unknown>) => {
    void Promise.resolve()
      .then(task)
      .catch((error: unknown) => { handlers.reportError(error, context); });
  };
  /** A hook's own work on the request path: a failure is reported, and the request goes on as it would have. */
  const guarded = async (work: () => Promise<void>, context: Record<string, unknown>): Promise<void> => {
    try {
      await work();
    } catch (error) { // no-excuse-ok: catch -- a security email's lookup must never fail the sign-in or the change it reports
      handlers.reportError(error, context);
    }
  };

  /** Whose password a `/reset-password` request is about to write, and whether they had one, by request. */
  const resets = new WeakMap<object, { hadPassword: boolean; userId: string }>();
  /** A change of `twoFactorEnabled` seen before it is saved, keyed by its request, for the after hook. */
  const twoFactorWrites = new WeakMap<object, boolean>();
  let authAdapter: SessionAdapter | undefined;

  return {
    hooks: {
      after: [
        {
          handler: createAuthMiddleware((raw) => guarded(async () => {
            const ctx = raw as unknown as HookContext;
            const created = ctx.context.newSession;
            if (!created) return;
            if (TWO_FACTOR_PATHS.has(ctx.path ?? '')) {
              const pending = await ctx.getSignedCookie(ctx.context.createAuthCookie(TWO_FACTOR_PENDING_COOKIE).name, ctx.context.secret);
              if (!pending) return;
            }
            const { session } = created;
            run(() => handlers.signedIn({
              authUserId: session.userId,
              occurredAt: time(session.createdAt),
              recentSessionUserAgents: recentSessionUserAgents(ctx.context.adapter, session.userId, session.id),
              sessionId: session.id,
              userAgent: session.userAgent ?? userAgentOf(ctx),
            }), { path: ctx.path, task: 'securitySignIn' });
          }, { task: 'securitySignIn' })),
          matcher: (context) => SIGN_IN_PATHS.has(context.path ?? '') || TWO_FACTOR_PATHS.has(context.path ?? ''),
        },
        {
          // A password written by a change (the account had one) or a reset (it may not have).
          handler: createAuthMiddleware((raw) => guarded(() => {
            const ctx = raw as unknown as HookContext;
            const reset = resets.get(ctx.context);
            resets.delete(ctx.context);
            const userId = ctx.path === '/reset-password' ? reset?.userId : ctx.context.session?.user.id;
            if (!userId || !succeeded(ctx.context.returned)) return Promise.resolve();
            const credentials = ctx.context.internalAdapter;
            const event = reset && !reset.hadPassword ? 'password_set' : 'password_changed';
            const userAgent = userAgentOf(ctx);
            run(async () => {
              const credential = await credentials.findCredentialAccount(userId);
              if (!credential) return;
              const written = time(credential.updatedAt);
              await handlers.changed({ authUserId: userId, event, eventKey: String(written.getTime()), occurredAt: written, userAgent });
            }, { task: 'securityPassword' });
            return Promise.resolve();
          }, { task: 'securityPassword' })),
          matcher: (context) => context.path === '/change-password' || context.path === '/reset-password',
        },
        {
          handler: createAuthMiddleware((raw) => guarded(() => {
            const ctx = raw as unknown as HookContext;
            const returned = ctx.context.returned;
            if (!succeeded(returned)) return Promise.resolve();
            const userAgent = userAgentOf(ctx);
            if (ctx.path === '/passkey/verify-registration') {
              const passkey = returned as { id?: unknown; userId?: unknown };
              const userId = typeof passkey.userId === 'string' ? passkey.userId : ctx.context.session?.user.id;
              if (typeof passkey.id === 'string' && userId) {
                const id = passkey.id;
                run(() => handlers.changed({ authUserId: userId, event: 'passkey_added', eventKey: id, occurredAt: new Date(), userAgent }), { task: 'securityPasskeyAdded' });
              }
            } else {
              const id = (ctx.body as undefined | { id?: unknown })?.id;
              const userId = ctx.context.session?.user.id;
              if (typeof id === 'string' && userId) {
                run(() => handlers.changed({ authUserId: userId, event: 'passkey_removed', eventKey: id, occurredAt: new Date(), userAgent }), { task: 'securityPasskeyRemoved' });
              }
            }
            return Promise.resolve();
          }, { task: 'securityPasskey' })),
          matcher: (context) => context.path === '/passkey/verify-registration' || context.path === '/passkey/delete-passkey',
        },
      ],
      before: [
        {
          // Who the reset is for, and whether they had a password, before it is written: the
          // response names nobody, and a reset that creates the password reads the same after.
          // When the password lookup fails, the reset still goes ahead and reads as a change.
          handler: createAuthMiddleware((raw) => guarded(async () => {
            const ctx = raw as unknown as HookContext;
            const token = (ctx.body as undefined | { token?: unknown })?.token ?? (ctx.query as undefined | { token?: unknown })?.token;
            if (typeof token !== 'string' || !token) return;
            const verification = await ctx.context.internalAdapter.findVerificationValue(`reset-password:${token}`);
            if (!verification?.value) return;
            resets.set(ctx.context, { hadPassword: true, userId: verification.value });
            const credential = await ctx.context.internalAdapter.findCredentialAccount(verification.value);
            resets.set(ctx.context, { hadPassword: Boolean(credential?.password), userId: verification.value });
          }, { task: 'securityPasswordReset' })),
          matcher: (context) => context.path === '/reset-password',
        },
      ],
    },
    id: 'wondermoney-security-alerts',
    init: (authContext) => {
      authAdapter = authContext.adapter as unknown as SessionAdapter;
      const sessionsOf = (userId: string, exceptId?: string) =>
        (authAdapter ? recentSessionUserAgents(authAdapter, userId, exceptId) : () => Promise.resolve([]));
      return {
        options: {
          databaseHooks: {
            session: {
              create: {
                // Inside an endpoint the sign-in hook above decides; a session made outside one is
                // the mobile app's QR pairing (or the demo's, which gets no email).
                after: (session, context) => {
                  if (context) return Promise.resolve();
                  run(() => handlers.signedIn({
                    authUserId: session.userId,
                    occurredAt: time(session.createdAt),
                    recentSessionUserAgents: sessionsOf(session.userId, session.id),
                    sessionId: session.id,
                    userAgent: session.userAgent ?? null,
                  }), { task: 'securitySignIn' });
                  return Promise.resolve();
                },
              },
              update: {
                // A refresh can race the session's deletion: then there is no row, and nothing to mark.
                after: (session) => {
                  const updated = session as null | undefined | { userAgent?: null | string; userId?: string };
                  const userId = updated?.userId;
                  if (!userId) return Promise.resolve();
                  run(() => handlers.seen({ authUserId: userId, occurredAt: new Date(), recentSessionUserAgents: sessionsOf(userId), userAgent: updated.userAgent ?? null }), { task: 'securitySessionSeen' });
                  return Promise.resolve();
                },
              },
            },
            user: {
              update: {
                after: (user, context) => {
                  if (!context) return Promise.resolve();
                  const enabled = twoFactorWrites.get(context);
                  twoFactorWrites.delete(context);
                  const saved = user as null | { id?: string; twoFactorEnabled?: boolean | null; updatedAt?: Date | string };
                  if (enabled === undefined || !saved?.id || Boolean(saved.twoFactorEnabled) !== enabled) return Promise.resolve();
                  const written = time(saved.updatedAt ?? new Date());
                  const authUserId = saved.id;
                  run(() => handlers.changed({
                    authUserId,
                    event: enabled ? 'two_factor_enabled' : 'two_factor_disabled',
                    eventKey: String(written.getTime()),
                    occurredAt: written,
                    userAgent: userAgentOf(context as { headers?: Headers; request?: Request }),
                  }), { task: 'securityTwoFactor' });
                  return Promise.resolve();
                },
                // A write that changes it: the signed-in user's state before is the session's (turning
                // it on through the code's verification carries no session, and is always a change).
                before: (data, context) => {
                  const enabled = (data as { twoFactorEnabled?: unknown }).twoFactorEnabled;
                  if (!context || typeof enabled !== 'boolean') return Promise.resolve();
                  const before = (context as { context?: { session?: null | { user?: { twoFactorEnabled?: boolean | null } } } }).context?.session?.user?.twoFactorEnabled;
                  if (enabled ? before === true : before !== true) return Promise.resolve();
                  twoFactorWrites.set(context, enabled);
                  return Promise.resolve();
                },
              },
            },
          },
        },
      };
    },
  };
}
