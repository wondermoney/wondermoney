import '@service/sentry';

import { Server } from 'http';
import { createRequire } from 'module';

import { RequestContext } from '@mikro-orm/postgresql';
import { EntityManager, MikroORM } from '@mikro-orm/postgresql';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import cors, { type CorsOptions } from 'cors';
import express, { type Express, type NextFunction } from 'express';
import helmet from 'helmet';
import { StatusCodes } from 'http-status-codes';
import { isEmpty, isString } from 'lodash-es';
import swaggerUi from 'swagger-ui-express';

import { connectDatabase, DI } from '@app/database/di';
import { APP_ENV, IS_PRODUCTION_LIKE, NODE_ENV, TRUST_PROXY } from '@config/env';
import { enableBankingCallback } from '@controller/enable-banking-callback';
import { validateInviteController } from '@controller/household';
import { getMcpAuthorizationServerMetadataAtIssuer } from '@controller/mcp';
import { adminAuth, optionalAuth } from '@middleware/auth';
import { rejectNonCanonicalAuthPath } from '@middleware/auth-path';
import { requireCalendarFeedToken } from '@middleware/calendar-feed';
import { configureClientIp } from '@middleware/client-ip';
import { csrfOriginProtection } from '@middleware/csrf-origin';
import { blockDemoAuthAccountChanges } from '@middleware/demo-auth-guard';
import { errorHandler } from '@middleware/error-handler';
import { requireInstanceAdmin } from '@middleware/instance-admin';
import {
  accountImportRateLimit,
  adminApiRateLimit,
  appAttestationRateLimit,
  assistantRateLimit,
  authExchangeRateLimit,
  calendarFeedRateLimit,
  demoSignInRateLimit,
  feedbackRateLimit,
  globalBackstopRateLimit,
  importSessionRateLimit,
  inviteLookupRateLimit,
  oidcCallbackRateLimit,
  pairingRateLimit,
  passkeyRateLimit,
  publicMarketingRateLimit,
  publicReadRateLimit,
  supportRateLimit,
} from '@middleware/rate-limit';
import { requestEnqueue } from '@middleware/request-enqueue';
import { authedTenant, readOnlyTenantGated } from '@middleware/stacks';
import { getUserOptional } from '@middleware/user';
import accountRoutes from '@route/account';
import adminRoutes from '@route/admin';
import adminBankSyncRoutes from '@route/admin-bank-sync';
import assistantRoutes from '@route/assistant';
import authRoutes from '@route/auth';
import backgroundOperationRoutes from '@route/background-operation';
import bankingRoutes from '@route/banking';
import budgetRoutes from '@route/budget';
import calendarRoutes from '@route/calendar';
import categoryRoutes from '@route/category';
import configsRoutes from '@route/configs';
import currencyRoutes from '@route/currency';
import expenseGroupRoutes from '@route/expense-group';
import feedbackRoutes from '@route/feedback';
import financialMarketsRoutes from '@route/financial-markets';
import goalRoutes from '@route/goal';
import healthRoutes from '@route/health';
import householdRoutes from '@route/household';
import insightsRoutes from '@route/insights';
import installmentPlanRoutes from '@route/installment-plan';
import instanceRoutes from '@route/instance';
import loanRoutes from '@route/loan';
import manualAssetRoutes from '@route/manual-asset';
import marketingRoutes from '@route/marketing';
import mcpRoutes from '@route/mcp';
import mcpOAuthMetadataRoutes from '@route/mcp-oauth-metadata';
import netWorthRoutes from '@route/net-worth';
import openAiAppsChallengeRoutes from '@route/openai-apps-challenge';
import portfolioRoutes from '@route/portfolio';
import portfolioImportSessionRoutes from '@route/portfolio-import-session';
import recurringRoutes from '@route/recurring';
import reportsRoutes from '@route/reports';
import ruleRoutes from '@route/rule';
import supportRoutes from '@route/support';
import tagRoutes from '@route/tag';
import transactionImportRoutes from '@route/transaction-import';
import userRoutes from '@route/user';
import { authHandler } from '@service/auth/better-auth';
import { GITHUB_SHA, isCorsOriginAllowed } from '@utils/constants';
import { NotFoundError } from '@utils/errors';
import logger from '@utils/logger';
import httpLogger from '@utils/logger-http';

const require = createRequire(import.meta.url);
const swaggerDocument = require('./generated/swagger.json');

// Gated on the resolved app environment (`APP_ENV` → `DEPLOY_ENV` → `NODE_ENV`, failing closed on
// an unknown value) rather than a bare `NODE_ENV === 'production'` string match, so staging — which
// shares production origins in the CORS/CSRF allow-lists — inherits production's posture instead of
// publishing the full API surface map at `/docs`. This is the same gate the error handler uses.
const canExposeDiagnostics = !IS_PRODUCTION_LIKE || process.env['PUBLIC_DIAGNOSTICS_ENABLED'] === 'true';

if (isEmpty(NODE_ENV) || !isString(NODE_ENV)) {
  throw new Error('You need to set a NODE_ENV in the .env file');
}

export { DI };



// allow: SIZE_OK — Express middleware and route composition root.
export default class Application {
  public em: EntityManager;
  public host: Express;
  public orm: MikroORM;
  public server: Server;

  public connect = async (): Promise<void> => {
    this.orm = await connectDatabase();
    this.em = DI.em = this.orm.em;
  };

  public init = (withServer = true): Promise<void> => {
    this.host = express();
    try {
      const corsOptions: CorsOptions = {
        credentials: true,
        origin(origin, callback) {
          if (!origin || isCorsOriginAllowed(origin)) {
            callback(null, true);
          } else {
            logger.error({ origin }, 'CORS error: origin not allowed');
            callback(new Error('Not allowed by CORS'));
          }
        },
      };
      this.host.use(cors(corsOptions));
      this.host.use(cookieParser());
      this.host.use(
        helmet({
          contentSecurityPolicy: {
            directives: {
              connectSrc: ["'self'", 'https:', 'http://localhost:3000', 'http://localhost:3001'],
              defaultSrc: ["'self'"],
            },
            useDefaults: true,
          },
          crossOriginResourcePolicy: { policy: 'same-site' },
          frameguard: { action: 'deny' },
          referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
        }),
      );
      this.host.use(httpLogger);
      // `TRUST_PROXY` says which proxies may report the client address (default: none,
      // so a directly published port ignores X-Forwarded-For). The resolved address is handed
      // to better-auth too, so its sign-in limiter keys per client like the limiters below.
      configureClientIp(this.host, TRUST_PROXY);

      // Rate limiting is scoped per route family in `@middleware/rate-limit`.
      // This app-level limiter is only the crude per-IP backstop; the per-family budgets are
      // attached at each mount below, and the authenticated ones sit *after* `requireAuth` so
      // they can key on the verified better-auth user instead of the source address.
      this.host.use(globalBackstopRateLimit());
      this.host.use(compression());

      // Every check below decides on the path as sent, and better-auth routes on the path a URL
      // parser makes of it (dot segments resolved, `\` read as `/`), so a request whose two paths
      // differ is refused before any of them; see the middleware.
      this.host.use('/api/auth', rejectNonCanonicalAuthPath);

      // Rate-limit the sensitive better-auth subpaths ahead of the handler mount
      // below: sign-in (incl. /email), password reset (forget/reset-password) and
      // two-factor. Prefix matching covers the nested paths (e.g. /sign-in/email,
      // /two-factor/verify-totp). Kept as a separate use() so the better-auth
      // handler's own mount order (before express.json + csrfOriginProtection)
      // is untouched. The shared `authExchangeRateLimit` family in
      // `@middleware/rate-limit` already implements the per-family budget.
      this.host.use(
        // The OAuth consent checks the authenticator code, so it shares the two-factor budget.
        ['/api/auth/sign-in', '/api/auth/forget-password', '/api/auth/reset-password', '/api/auth/two-factor', '/api/auth/oauth2/consent'],
        authExchangeRateLimit(),
      );
      // Passkey sign-in and passkey management: the same family, its own store (see the factory).
      this.host.use('/api/auth/passkey', passkeyRateLimit());
      // The OIDC callback: the same family, its own store.
      this.host.use('/api/auth/callback/oidc', oidcCallbackRateLimit());
      // The mobile app's sign-up attestation (services/auth/signup-guard.ts). Sign-up itself is
      // held by better-auth's own limit (3 per 10 seconds per IP in production) and the backstop, and
      // an app sign-up without an attestation by `appSignupUnattested` and the server-wide hourly
      // ceiling, and an Android check by `appAttestationAndroid`, all counted in the plugin.
      this.host.use('/api/auth/app-attestation', appAttestationRateLimit());
      // The shared demo account cannot change itself through better-auth's account routes
      // (name, email, password, TOTP, passkeys, sessions); see the middleware.
      this.host.use('/api/auth', blockDemoAuthAccountChanges);

      // better-auth runs embedded in `api`. Mount its handler BEFORE express.json
      // (it reads the raw request body itself — express.json would consume it and
      // hang sign-in) and BEFORE csrfOriginProtection (it runs its own origin check).
      // Express 5 requires the named wildcard (`*splat`) rather than a bare `*`.
      // The OAuth server metadata at the issuer's own path. better-auth would answer it itself,
      // advertising DPoP; served by the API ahead of its handler so it matches the root document.
      this.host.get('/api/auth/.well-known/oauth-authorization-server', getMcpAuthorizationServerMetadataAtIssuer);
      this.host.all('/api/auth/*splat', authHandler);

      this.host.use((_req, _res, next) => {
        RequestContext.create(this.orm.em, next);
      });
      this.host.use(csrfOriginProtection);

      this.host.use(express.json({ limit: '2MB' }));
      this.host.use(express.urlencoded({ extended: true, limit: '2MB' }));
      // Request-scoped enqueue seam. Mounted after the better-auth handler and before every route
      // mount so gated handlers read `req.enqueue` instead of owning a pg-boss lifecycle. The adapter
      // is lazy: no connection is opened until a job is actually sent.
      this.host.use(requestEnqueue);
      if (canExposeDiagnostics) this.host.use('/docs', swaggerUi.serve, swaggerUi.setup(swaggerDocument));
      else this.host.use('/docs', adminApiRateLimit(), adminAuth, swaggerUi.serve, swaggerUi.setup(swaggerDocument));

      // This is hit directly by the end user's browser being redirected back from their
      // bank via Enable Banking, which carries no WonderMoney auth token — `requireAuth`
      // would gate on the wrong thing.
      // Safety comes entirely from validating `state` server-side inside the controller
      // (`enableBankingCallback`), not from auth middleware.
      this.host.get('/v1/banking/enable-banking/callback', publicReadRateLimit(), enableBankingCallback);
      // Public, pre-signup: the /join page validates an invite token before the invitee has an account.
      // The invite token is a guessable secret, so this keeps a strict per-IP budget.
      this.host.get('/v1/household/invites/validate', inviteLookupRateLimit(), validateInviteController);

      this.host.use('/v1/account', ...authedTenant(), accountImportRateLimit(), accountRoutes);
      // Read from the web app's admin page as well as by scripts, so it takes an instance admin
      // session or the admin API key, and answers 404 to everyone else. Ahead of `/v1/admin`,
      // whose API-key-only gate would otherwise answer first.
      this.host.use('/v1/admin/bank-sync', adminApiRateLimit(), requireInstanceAdmin, adminBankSyncRoutes);
      this.host.use('/v1/admin', adminApiRateLimit(), adminAuth, adminRoutes);
      this.host.use('/v1/health', healthRoutes);
      // QR pairing's public exchange. Its own strict, IP-keyed family: the code it accepts is a
      // credential, even though it is single-use and short-lived.
      this.host.use('/v1/auth/pair', pairingRateLimit());
      // One-click demo sign-in: it creates a session without a credential, so it gets an
      // IP-keyed `authExchange` budget of its own as well as the `/v1/auth` one below.
      this.host.use('/v1/auth/demo', demoSignInRateLimit());
      // Credential surface: strict, per-IP, and never relaxed outside production.
      this.host.use('/v1/auth', authExchangeRateLimit(), optionalAuth, getUserOptional, authRoutes);
      this.host.use('/v1/banking', ...authedTenant(), bankingRoutes);
      this.host.use('/v1/budget', ...authedTenant(), budgetRoutes);
      // A read-only ICS feed of upcoming bills. Calendar apps cannot send an Authorization
      // header, so the token travels in the query: `requireCalendarFeedToken` resolves it before
      // the limiter, which then keys its bucket on the token's own row. This mount is
      // deliberately outside `requireAuth`, and no bearer token can reach it.
      this.host.use('/v1/calendar', requireCalendarFeedToken, calendarFeedRateLimit(), calendarRoutes);
      // `resolveTenantForRequest`/`assertTenantResolved` are here for the same fail-loud invariant
      // every other authenticated data mount holds: without them this router ran on an EM with no
      // tenant context, so the global tenant filter stayed in system-bypass mode for the whole
      // request. The explicit ownership/membership checks in `background-operation.service.ts`
      // remain the real gate — this makes the default safe for anything added to the router later.
      this.host.use(
        '/v1/operations',
        ...readOnlyTenantGated(),
        backgroundOperationRoutes,
      );
      this.host.use('/v1/category', ...authedTenant(), categoryRoutes);
      this.host.use('/v1/loan', ...authedTenant(), loanRoutes);
      this.host.use('/v1/configs', ...authedTenant(), configsRoutes);
      this.host.use('/v1/currency', ...authedTenant(), currencyRoutes);
      this.host.use('/v1/expense-groups', ...authedTenant(), expenseGroupRoutes);
      this.host.use('/v1/feedback', ...authedTenant(feedbackRateLimit), feedbackRoutes);
      this.host.use('/v1/goals', ...authedTenant(), goalRoutes);
      this.host.use('/v1/household', ...authedTenant(), householdRoutes);
      this.host.use('/v1/financial-markets', ...authedTenant(), financialMarketsRoutes);
      // Public: clients read it before sign-in (feature flags, signup mode, server identity).
      this.host.use('/v1/insights', ...authedTenant(), insightsRoutes);
      this.host.use('/v1/instance', instanceRoutes);
      this.host.use('/v1/manual-assets', ...authedTenant(), manualAssetRoutes);
      this.host.use('/v1/marketing', publicMarketingRateLimit(), marketingRoutes);
      // The read-only MCP server. Deliberately outside `authedTenant`: an MCP client is a
      // machine credential, so the route accepts a personal API token with `mcp:read`, or an
      // OAuth access token when `MCP_OAUTH_ENABLED` is on, and never a session cookie (see
      // `middleware/mcp-auth.ts`).
      this.host.use('/v1/installment-plans', ...authedTenant(), installmentPlanRoutes);
      this.host.use('/v1/mcp', mcpRoutes);
      // Its OAuth discovery documents (RFC 9728, RFC 8414), at the API's root as the RFCs place
      // them. Public and cheap; 404 unless `MCP_OAUTH_ENABLED` is on.
      // No per-IP limit: many people's clients fetch them from the same few addresses (ChatGPT's),
      // and they are static documents that read nothing.
      this.host.use('/.well-known', mcpOAuthMetadataRoutes);
      // OpenAI's domain verification for the ChatGPT plugin (`OPENAI_APPS_CHALLENGE`), on the MCP
      // server's hostname. Public; 404 unless the setting is set.
      this.host.use('/.well-known', openAiAppsChallengeRoutes);
      // Net worth is protected at mount level; route stays auth-agnostic.
      this.host.use('/v1/net-worth', ...authedTenant(), netWorthRoutes);
      this.host.use('/v1/portfolio', ...authedTenant(), portfolioRoutes);
      this.host.use('/v1/portfolio-import-sessions', ...authedTenant(importSessionRateLimit), portfolioImportSessionRoutes);
      this.host.use('/v1/assistant', ...authedTenant(assistantRateLimit), assistantRoutes);
      this.host.use('/v1/recurring', ...authedTenant(), recurringRoutes);
      this.host.use('/v1/reports', ...authedTenant(), reportsRoutes);
      this.host.use('/v1/rule', ...authedTenant(), ruleRoutes);
      this.host.use('/v1/support', supportRateLimit(), supportRoutes);
      this.host.use('/v1/tag', ...authedTenant(), tagRoutes);
      this.host.use('/v1/transaction-import-sessions', ...authedTenant(importSessionRateLimit), transactionImportRoutes);
      this.host.use('/v1/user', ...authedTenant(), userRoutes);

      this.host.use((req, res, next: NextFunction) => {
        if (req.get('User-Agent') === 'AlwaysOn' && req.path === '/') return res.sendStatus(StatusCodes.OK);
        next(new NotFoundError());
        return;
      });

      this.host.use(errorHandler);

      if (withServer) {
        const { PORT } = process.env;
        if (isEmpty(PORT) || !isString(PORT)) throw new Error('You need to set a PORT in the .env file');
        const PORT_N = Number.parseInt(PORT, 10);
        if (!isFinite(PORT_N)) {
          throw new Error('You need to set a valid PORT in the .env file');
        }
        this.server = this.host.listen(PORT_N, () => {
          logger.info(`🚀 Started version ${GITHUB_SHA} on port ${PORT} in ${APP_ENV} mode`);
        });
      }
    } catch (error) {
      // Fail loudly: swallowing a failure to register routes, bind the port or configure CORS
      // would leave a *successfully started* process serving a partially-wired app. The process
      // manager restarting is a far better outcome. Log the Error itself, not
      // `JSON.stringify(error)`, which serialises an Error to `{}`.
      logger.error({ error }, '🚨 Could not start server');
      throw error;
    }
    return Promise.resolve();
  };
}
