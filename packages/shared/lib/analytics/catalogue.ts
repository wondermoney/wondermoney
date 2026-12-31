import { ANALYTICS_EMAIL_CAMPAIGNS, WELCOME_CAMPAIGNS } from './email-campaigns';
import { featureScreens } from './feature-screens';
import type {
  AnalyticsCatalogue,
  AnalyticsSurface,
  CatalogueCaptureArgs,
  CatalogueEventName,
  CatalogueEventProperties,
} from './types';

/** The sign-in methods the API knows; `other` covers any provider added later. */
const SIGN_IN_METHODS = ['email', 'google', 'apple', 'oidc', 'other'] as const;

const FIRST_ACCOUNT_CHOICES = ['manual', 'import', 'bank'] as const;
const presentation = {
  type: 'enum',
  values: ['suggested', 'list'],
  description: 'A suggested task with an alternative, or an open list of starting points.',
} as const;

/** `Appuser.language`, as the API stores it. */
const LOCALES = ['EN', 'PT', 'ES', 'IT', 'FR', 'DE'] as const;

/**
 * The transaction import formats (`IMPORT_FORMATS` in `lib/import/types.ts`; this entry is
 * dependency-free, so `catalogue.test.ts` keeps the two equal), and `broker_csv` for a portfolio
 * import.
 */
export const ANALYTICS_IMPORT_FORMATS = [
  'statement',
  'ofx',
  'qif',
  'generic-csv',
  'camt053',
  'ynab',
  'actual',
  'pdf',
  'broker_csv',
] as const;

export type AnalyticsImportFormat = (typeof ANALYTICS_IMPORT_FORMATS)[number];

/** A format a client read from the API, as the catalogue's `format`, or `undefined` for one it does not list. */
export function analyticsImportFormat(value: unknown): AnalyticsImportFormat | undefined {
  return (ANALYTICS_IMPORT_FORMATS as readonly unknown[]).includes(value)
    ? (value as AnalyticsImportFormat)
    : undefined;
}

/**
 * Why an import stopped (`reason` on `import_failed`), and the class the API logs for a file it could
 * not read. Append only: installed apps send the values they were built with.
 */
export const ANALYTICS_IMPORT_FAILURE_REASONS = [
  'verification_required',
  'size_limit',
  'allowance_exhausted',
  'rate_limited',
  'storage',
  'network',
  'unknown',
  'unsupported_file',
  'unreadable',
  'empty_file',
  'columns_not_found',
  'invalid_mapping',
  'too_many_columns',
  'too_many_rows',
  'too_many_pages',
  'mixed_number_formats',
  'extraction_failed',
  'unsupported_assets',
  'duplicates_only',
  'rows_rejected',
  'access_denied',
  'feature_disabled',
  'session_expired',
  'conflict',
  'server_error',
  'timeout',
] as const;

export type AnalyticsImportFailureReason =
  (typeof ANALYTICS_IMPORT_FAILURE_REASONS)[number];

/** Why most of the rows an import did not write were refused. On a tie the earlier one is sent. */
export const ANALYTICS_IMPORT_ROW_FAILURE_CLASSES = [
  'account_access',
  'invalid_date',
  'invalid_amount',
  'invalid_currency',
  'invalid_type',
  'missing_account',
  'missing_asset',
  'exceeds_holdings',
  'missing_value',
  'invalid_value',
  'constraint',
  'database',
  'unknown',
] as const;

export type AnalyticsImportRowFailureClass =
  (typeof ANALYTICS_IMPORT_ROW_FAILURE_CLASSES)[number];

/** A count of rows as a range: the exact number is never sent. */
export const ANALYTICS_IMPORT_ROW_RANGES = [
  '0',
  '1',
  '2_9',
  '10_49',
  '50_plus',
] as const;

export type AnalyticsImportRowRange =
  (typeof ANALYTICS_IMPORT_ROW_RANGES)[number];

export function analyticsImportRowRange(count: number): AnalyticsImportRowRange {
  if (count <= 0) return '0';
  if (count === 1) return '1';
  if (count < 10) return '2_9';
  if (count < 50) return '10_49';
  return '50_plus';
}

const BANK_PROVIDERS = ['enable_banking', 'simplefin'] as const;

/**
 * The API's portfolio transaction types (`financial_transaction_type.name`, lower-cased), and
 * `other` for one a server adds later.
 */
export const ANALYTICS_PORTFOLIO_TRANSACTION_TYPES = [
  'buy',
  'sell',
  'dividend',
  'deposit',
  'withdrawal',
  'offer',
  'other',
] as const;

export type AnalyticsPortfolioTransactionType = (typeof ANALYTICS_PORTFOLIO_TRANSACTION_TYPES)[number];

/**
 * Where a visitor to the wonder.money website came from, in five coarse classes: an AI assistant
 * (ChatGPT, Perplexity, Gemini, Copilot, Claude), a search engine, a social network, no referrer
 * at all, or anything else. The website classifies the referrer and `utm_source` itself
 * (`apps/landing/src/lib/referrerClass.ts`); neither the referrer nor the campaign values travel
 * further (`docs/landing-attribution.md`).
 */
export const ANALYTICS_REFERRER_CLASSES = ['ai_assistant', 'search', 'social', 'direct', 'other'] as const;

export type AnalyticsReferrerClass = (typeof ANALYTICS_REFERRER_CLASSES)[number];

const PLATFORMS = ['web', 'mobile', 'api'] as const;

/** The household roles an invite can carry (`HouseholdRole` in the API, less the owner). */
const HOUSEHOLD_INVITE_ROLES = ['admin', 'member', 'viewer'] as const;

/**
 * The AI clients WonderMoney recognises by the host of the OAuth redirect or client ID, so a
 * connection can be counted per assistant without naming the client: `local` is a client on the
 * person's own machine (a loopback redirect), `other` anything else.
 */
export const ANALYTICS_AI_CLIENTS = ['chatgpt', 'claude', 'local', 'other'] as const;

export type AnalyticsAiClient = (typeof ANALYTICS_AI_CLIENTS)[number];

const AI_CLIENT_METHOD = {
  type: 'enum',
  values: ['oauth', 'api_token'],
  description: 'An OAuth client (ChatGPT, Claude, another MCP client), or a personal API token with an MCP scope.',
} as const;

const AI_CLIENT_KIND = {
  type: 'enum',
  values: ANALYTICS_AI_CLIENTS,
  description:
    'Which assistant, from the host of its redirect or client ID: never the host itself. Absent for an API token, which names no client.',
  optional: true,
} as const;

// A handoff can resume only a step before the bank list.
const BANK_KEY_LINK_STEPS = ['sign_in', 'create_application', 'activate', 'application_id'] as const;

/**
 * The steps of the Enable Banking key setup wizard, in order, by their stable ids
 * (`ENABLE_BANKING_SETUP_STEP` in web's `components/settings/BankProvider/enable-banking-setup-steps.ts`;
 * web's tests keep the two equal).
 */
export const ANALYTICS_BANK_KEY_SETUP_STEPS = [...BANK_KEY_LINK_STEPS, 'done'] as const;

export type AnalyticsBankKeySetupStep = (typeof ANALYTICS_BANK_KEY_SETUP_STEPS)[number];

/** Where the person opened the Enable Banking key setup from. */
export const ANALYTICS_BANK_KEY_SETUP_ENTRIES = [
  'first_run',
  'add_account',
  'home_card',
  'bank_picker',
  'settings',
] as const;

export type AnalyticsBankKeySetupEntry = (typeof ANALYTICS_BANK_KEY_SETUP_ENTRIES)[number];

/** The steps of web's first-run onboarding and mobile's intro + onboarding. */
export const ANALYTICS_ONBOARDING_STEPS = [
  'welcome',
  'budget',
  'goals',
  'privacy',
  'save',
  'account',
  'first_transaction',
  'sync_value',
  'completion',
] as const;

export type AnalyticsOnboardingStep = (typeof ANALYTICS_ONBOARDING_STEPS)[number];

const onboardingStep = {
  type: 'enum',
  values: ANALYTICS_ONBOARDING_STEPS,
  description: 'The onboarding or intro step.',
} as const;

/**
 * The optional email consent categories (`EmailCategory` in the API, lower-cased; an API test
 * keeps the two equal).
 */
export const ANALYTICS_EMAIL_CATEGORIES = [
  'account_recovery',
  'bank_sync_alerts',
  'budget_alerts',
  'credit_card_due_reminders',
  'growth',
  'import_reminders',
  'monthly_story',
  'weekly_insights',
] as const;

export type AnalyticsEmailCategory = (typeof ANALYTICS_EMAIL_CATEGORIES)[number];

/**
 * Account-wide categories plus the phone-specific weekly reminder.
 */
export const ANALYTICS_PUSH_CATEGORIES = [
  'weeklyReview',
  'budgetAlerts',
  'bankSyncAlerts',
  'creditCardDueReminders',
] as const;

export type AnalyticsPushCategory = (typeof ANALYTICS_PUSH_CATEGORIES)[number];

/** The in-app nudges measured by `in_app_nudge_interacted`. */
export const ANALYTICS_IN_APP_NUDGES = [
  'ai_connections',
  'page_tour',
  'recurring_review',
  'recurring_change',
  'first_budget',
  'budget_overrun',
  'goal_contribution',
  'goal_reached',
  'setup_checklist',
  'mobile_companion',
  'home_insights',
  'first_spending',
  'first_answer',
  'weekly_spending_summary',
  'rule_suggestion',
  'ready_made_rules',
  'passkey_offer',
  'bank_alert_banner',
  'waiting_bank_key_card',
  'bank_setup_help',
  'bank_app_inactive_notice',
  'import_resume',
  'import_guidance',
  'empty_account_actions',
  'forecast_shortfall',
  'demo_banner',
  'calculator_review',
  'calculator_bridge',
  'household_join',
  'return_review',
  'weekly_review',
  'monthly_review',
] as const;

export type AnalyticsInAppNudge = (typeof ANALYTICS_IN_APP_NUDGES)[number];

/** The interactions recorded on an in-app nudge. */
export const ANALYTICS_IN_APP_NUDGE_ACTIONS = [
  'shown',
  'clicked',
  'completed',
  'dismissed',
] as const;

export type AnalyticsInAppNudgeAction =
  (typeof ANALYTICS_IN_APP_NUDGE_ACTIONS)[number];

/**
 * The goals onboarding offers (`ONBOARDING_GOAL_IDS` in `lib/onboarding-goals`; this entry is
 * dependency-free, so `catalogue.test.ts` keeps the two equal).
 */
export const ANALYTICS_ONBOARDING_GOALS = [
  'all_in_one',
  'spending',
  'budget',
  'credit_card',
  'investments_net_worth',
  'financial_freedom',
  'exploring',
] as const;

const importProperties = {
  kind: {
    type: 'enum',
    values: ['transactions', 'portfolio'],
    description:
      'Transactions into accounts, or a portfolio from a broker export.',
  },
  format: {
    type: 'enum',
    values: ANALYTICS_IMPORT_FORMATS,
    description:
      'The file format, once known (`statement` is a bank CSV, `pdf` the AI statement import).',
    optional: true,
  },
} as const;

const requiredPlatform = {
  type: 'enum',
  values: PLATFORMS,
  description:
    'Which client sent the request: the web app, the mobile app, or a personal API token or MCP client.',
} as const;

/** Absent when the change was made by the server itself (a sync, a scheduled job). */
const platform = { ...requiredPlatform, optional: true } as const;

/**
 * The app a person signed up or signed in from. Optional only so the outbox still delivers the
 * rows an older API wrote without it during a deploy; the API always sends it.
 */
const authPlatform = {
  ...requiredPlatform,
  description: 'Which app the person signed in from: the web app or the mobile app.',
  optional: true,
} as const;

const BANK_SYNC_PROPERTIES = {
  account_count: {
    type: 'count',
    description: 'Accounts the sync covered.',
    optional: true,
  },
  attempt: { type: 'count', description: 'Which attempt this was, from 1.' },
  contract_version: {
    type: 'enum',
    values: ['bank-sync.v1'],
    description: 'The version of these properties.',
  },
  environment: {
    type: 'enum',
    values: ['production', 'staging', 'development'],
    description: 'The server that ran the sync.',
  },
  error_category: {
    type: 'enum',
    values: [
      'authentication',
      'cancelled',
      'consent',
      'data_validation',
      'internal',
      'provider',
      'queue',
      'timeout',
      'unknown',
    ],
    description: 'The kind of failure.',
    optional: true,
  },
  error_code: {
    type: 'enum',
    values: [
      'account_in_other_household',
      'account_phase_failed',
      'account_unavailable',
      'authentication',
      'balance_unavailable',
      'cancelled',
      'consent_expired',
      'data_validation',
      'institution_action_required',
      'institution_unavailable',
      'internal',
      'invalid_requisition',
      'provider_application_inactive',
      'provider_unavailable',
      'queue_unavailable',
      'rate_limited',
      'timeout',
      'transaction_phase_failed',
      'unknown',
      'unsupported_currency',
    ],
    description: 'The failure, as a fixed code.',
    optional: true,
  },
  final: {
    type: 'boolean',
    description: 'Whether no further attempt will follow.',
  },
  flow: {
    type: 'enum',
    values: ['initial-add', 'scheduled-refresh'],
    description: 'The first sync of a new connection, or a scheduled refresh.',
  },
  producer: {
    type: 'enum',
    values: ['pgboss-initial', 'pgboss-scheduled'],
    description: 'The job that ran it.',
  },
  result: {
    type: 'enum',
    values: ['full_success', 'partial', 'failed'],
    description: 'How it ended.',
  },
} as const;

/**
 * Every product analytics event WonderMoney sends, on every surface. An event that is not here
 * cannot be sent: web's `track`, mobile's `captureAnalyticsEvent` and the API's analytics outbox
 * are typed by this object and check it again at runtime. Adding or changing an event is a pull
 * request that edits it; `README.md` next to this file has the rules, and
 * `docs/analytics-events.md` is generated from it
 * (`pnpm --filter @wondermoney/shared analytics-events`).
 */
export const ANALYTICS_EVENTS = {
  // Service events follow the API outbox and service analytics objection rules.
  signup: {
    description: 'A new account was created.',
    surfaces: ['server'],
    tier: 'service',
    question: 'activation',
    properties: {
      method: {
        type: 'enum',
        values: SIGN_IN_METHODS,
        description: 'How the person signed up.',
      },
      locale: {
        type: 'enum',
        values: LOCALES,
        description: 'The language of the account.',
      },
      platform: authPlatform,
      landing_source: {
        type: 'code',
        pattern: /^[a-z][A-Za-z0-9]{1,63}$/u,
        description:
          "The website page ID for a web signup or an Android signup from a tagged Play install, sent only with analytics enabled on both the website and the app (`docs/landing-attribution.md`).",
        optional: true,
      },
      referrer_class: {
        type: 'enum',
        values: ANALYTICS_REFERRER_CLASSES,
        description:
          'Where the visitor came to the website from before signing up (an AI assistant, search, social, direct or other), sent only with analytics consent on both the website and the app (`docs/landing-attribution.md`).',
        optional: true,
      },
      from_demo: {
        type: 'boolean',
        description:
          'Whether the person reached sign-up from the shared demo account.',
        optional: true,
      },
    },
  },
  login: {
    description: 'An existing account signed in, once per session.',
    surfaces: ['server'],
    tier: 'service',
    question: 'retention',
    properties: {
      method: {
        type: 'enum',
        values: SIGN_IN_METHODS,
        description: 'How the person signed in.',
      },
      locale: {
        type: 'enum',
        values: LOCALES,
        description: 'The language of the account.',
      },
      platform: authPlatform,
    },
  },
  weekly_review_finished: {
    description: 'A member finished a weekly spending summary. Emitted once after the decision commits.',
    surfaces: ['server'],
    tier: 'service',
    question: 'retention',
    properties: {},
  },
  weekly_review_skipped: {
    description: 'A member explicitly skipped a weekly spending summary.',
    surfaces: ['server'],
    tier: 'service',
    question: 'retention',
    properties: {},
  },
  user_active: {
    description:
      'The person used WonderMoney today from this client: their first authenticated request of the UTC day from the web app, the mobile app or the API, so at most one a day per client.',
    surfaces: ['server'],
    tier: 'service',
    question: 'retention',
    properties: { platform: requiredPlatform },
  },
  account_created: {
    description: 'A financial account was added to the household.',
    surfaces: ['server'],
    tier: 'service',
    question: 'activation',
    properties: {
      method: {
        type: 'enum',
        values: ['manual', 'bank_connection', 'import'],
        description:
          'Entered by hand, brought in by a bank connection, or created while importing a file.',
      },
      platform,
    },
  },
  first_account_created: {
    description:
      'The first account_created of this person; later ones repeat its event id, so the outbox keeps only the first.',
    surfaces: ['server'],
    tier: 'service',
    question: 'activation',
    properties: {
      method: {
        type: 'enum',
        values: ['manual', 'bank_connection', 'import'],
        description: 'As on account_created.',
      },
      platform,
    },
  },
  first_manual_transaction_created: {
    description:
      'The first transaction this person saved through the manual entry form. As for first_account_created, later saves repeat the event id. Opening balances are excluded.',
    surfaces: ['server'],
    tier: 'service',
    question: 'activation',
    properties: {
      entry_point: {
        type: 'enum',
        values: ['onboarding', 'other'],
        description: 'Whether the entry followed the mobile save-and-add choice. Older clients count as other.',
      },
      platform,
    },
  },
  activation_email_sent: {
    description:
      'The first of the two activation reminders was sent (the last one records no event): an email, about an hour after sign-up (two days, before the release that moved it), to a person whose household had not started yet (no account, or only accounts added by hand with no transaction). Once per person, so activation can be compared for people who got it.',
    surfaces: ['server'],
    tier: 'service',
    question: 'activation',
    properties: {
      locale: {
        type: 'enum',
        values: LOCALES,
        description: 'The language of the account, which the email was written in.',
      },
      variant: {
        type: 'enum',
        values: ['first_account', 'bank_key_waiting', 'first_transactions'],
        description:
          'What the email spoke of: `first_account`, the ways to add a first account; `bank_key_waiting`, the Enable Banking key the person generated and has not activated, with a link to the setup; `first_transactions`, the ways to add the first transactions to an account added by hand, when every account of the household was added by hand and none holds a transaction.',
      },
    },
  },
  comms_email_sent: {
    description:
      'An optional email was accepted by the email provider for delivery, across all optional email campaigns.',
    surfaces: ['server'],
    tier: 'service',
    question: 'retention',
    properties: {
      campaign: {
        type: 'enum',
        values: ANALYTICS_EMAIL_CAMPAIGNS,
        description: 'Which optional email campaign was sent.',
      },
      category: {
        type: 'enum',
        values: ANALYTICS_EMAIL_CATEGORIES,
        description: 'The optional email consent category the email belongs to.',
      },
      locale: {
        type: 'enum',
        values: LOCALES,
        description: 'The language of the account, which the email was written in.',
      },
    },
  },
  comms_push_sent: {
    description:
      'A push notification was accepted by the push provider for at least one device of the person. Test notifications send nothing.',
    surfaces: ['server'],
    tier: 'service',
    question: 'retention',
    properties: {
      category: {
        type: 'enum',
        values: ANALYTICS_PUSH_CATEGORIES,
        description: 'The push category the notification belongs to.',
      },
      locale: {
        type: 'enum',
        values: LOCALES,
        description: 'The language of the account, which the notification was written in.',
      },
    },
  },
  budget_suggestions_completed: {
    description:
      'Finished budget setup after successfully applying spending suggestions in the web wizard or saving the first-budget review on mobile.',
    surfaces: ['web', 'mobile'],
    tier: 'behavioural',
    question: 'activation',
    properties: {},
  },
  budget_created: {
    description: 'A budget was created.',
    surfaces: ['server'],
    tier: 'service',
    question: 'activation',
    properties: { platform },
  },
  first_budget_created: {
    description:
      'The first budget_created of this person; later ones repeat its event id.',
    surfaces: ['server'],
    tier: 'service',
    question: 'activation',
    properties: { platform },
  },
  goal_created: {
    description: 'A goal was created.',
    surfaces: ['server'],
    tier: 'service',
    question: 'activation',
    properties: {
      type: {
        type: 'enum',
        values: ['save_up', 'debt_paydown'],
        description: 'Saving towards an amount, or paying down a debt.',
      },
      platform,
    },
  },
  first_goal_created: {
    description:
      'The first goal_created of this person; later ones repeat its event id.',
    surfaces: ['server'],
    tier: 'service',
    question: 'activation',
    properties: {
      type: {
        type: 'enum',
        values: ['save_up', 'debt_paydown'],
        description: 'As on goal_created.',
      },
      platform,
    },
  },
  portfolio_created: {
    description: 'An investment portfolio was created.',
    surfaces: ['server'],
    tier: 'service',
    question: 'activation',
    properties: { platform },
  },
  first_portfolio_created: {
    description:
      'The first portfolio_created of this person; later ones repeat its event id.',
    surfaces: ['server'],
    tier: 'service',
    question: 'activation',
    properties: { platform },
  },
  portfolio_transaction_created: {
    description:
      'A trade, dividend or cash movement was added to a portfolio by hand. Rows an import writes are import_committed instead.',
    surfaces: ['server'],
    tier: 'service',
    question: 'activation',
    properties: {
      type: {
        type: 'enum',
        values: ANALYTICS_PORTFOLIO_TRANSACTION_TYPES,
        description:
          'The kind of transaction; `other` for a type added after this list.',
      },
      platform,
    },
  },
  import_committed: {
    description:
      'An import finished and wrote at least one row, once per import. One that wrote none (failed, or every row a duplicate) sends nothing.',
    surfaces: ['server'],
    tier: 'service',
    question: 'imports',
    properties: {
      kind: {
        type: 'enum',
        values: ['transactions', 'portfolio'],
        description:
          'Transactions into accounts, or a portfolio from a broker export.',
      },
      format: {
        type: 'enum',
        values: ANALYTICS_IMPORT_FORMATS,
        description:
          'The file format (`statement` is a bank CSV, `pdf` the AI statement import).',
      },
      result: {
        type: 'enum',
        values: ['succeeded', 'partial'],
        description:
          'Every row read was written or skipped as a duplicate, or some rows failed or did not read, or the import stopped part way.',
      },
      failed_rows: {
        type: 'enum',
        values: ANALYTICS_IMPORT_ROW_RANGES,
        optional: true,
        description:
          'How many rows failed or did not read, as a range. Only on a `partial` import; `0` when it stopped part way with no row refused. Absent from older servers.',
      },
      failure_class: {
        type: 'enum',
        values: ANALYTICS_IMPORT_ROW_FAILURE_CLASSES,
        optional: true,
        description:
          'Why most of those rows were refused, or `account_access` when the import stopped because its starter lost access to an account. A fixed class, never the row, its values or the error. Only on a `partial` import; absent from older servers.',
      },
    },
  },
  bank_connection_completed: {
    description:
      'A bank connection was linked. Its accounts may arrive later, from the first sync.',
    surfaces: ['server'],
    tier: 'service',
    question: 'bank_connections',
    properties: {
      provider: {
        type: 'enum',
        values: BANK_PROVIDERS,
        description: 'The bank data provider.',
      },
      platform,
    },
  },
  bank_connection_failed: {
    description:
      'Connecting a bank failed before any sync ran: the provider refused to start it (before the person reached the bank), or linking it failed afterwards (a refused consent, a bad token, a provider error).',
    surfaces: ['server'],
    tier: 'service',
    question: 'bank_connections',
    properties: {
      provider: {
        type: 'enum',
        values: BANK_PROVIDERS,
        description: 'The bank data provider.',
      },
      reason: {
        type: 'enum',
        values: [
          'authorization_denied',
          'invalid_callback',
          'account_setup_failed',
          'no_accounts_shared',
          'rate_limited',
          'consent_expired',
          'authentication',
          'provider_unavailable',
          'provider_application_inactive',
          'institution_action_required',
          'institution_unavailable',
          'unsupported_currency',
          'token_invalid',
          'token_already_claimed',
          'server_not_allowed',
          'unknown',
        ],
        description: "Why, as a fixed code: never the provider's own message.",
      },
      step: {
        type: 'enum',
        values: ['start', 'link'],
        description:
          "Where it failed: asking the provider to start the connection, so the person never reached the bank (and the app sent no `bank_connection_started`), or linking it after the bank's consent or with SimpleFIN's token. Absent on events recorded before it existed.",
        optional: true,
      },
      platform,
    },
  },
  bank_sync_completed: {
    description:
      'A bank sync attempt ended, other than the two cases below (`analytics/bank-sync-contract.ts` in the API).',
    surfaces: ['server'],
    tier: 'service',
    question: 'bank_connections',
    properties: BANK_SYNC_PROPERTIES,
  },
  account_add_sync_failed: {
    description: "A new connection's first sync did not fully succeed.",
    surfaces: ['server'],
    tier: 'service',
    question: 'bank_connections',
    properties: BANK_SYNC_PROPERTIES,
  },
  account_sync_succeeded: {
    description: 'A scheduled refresh fully succeeded.',
    surfaces: ['server'],
    tier: 'service',
    question: 'bank_connections',
    properties: BANK_SYNC_PROPERTIES,
  },

  bank_key_certificate_created: {
    description:
      'WonderMoney generated an Enable Banking key pair for the person and handed out its certificate to register: their pending key, which lapses after seven days unless activated. Creating another replaces it, and sends this again.',
    surfaces: ['server'],
    tier: 'service',
    question: 'bank_connections',
    properties: { platform },
  },
  bank_key_activation_failed: {
    description:
      "Activating the person's pending Enable Banking key under the application ID they entered failed, once per attempt. The key stays pending.",
    surfaces: ['server'],
    tier: 'service',
    question: 'bank_connections',
    properties: {
      reason: {
        type: 'enum',
        values: [
          'application_not_found',
          'application_sandbox',
          'application_not_activated',
          'credential_refused',
          'pending_credential_missing',
          'rate_limited',
          'provider_unavailable',
          'unknown',
        ],
        description:
          "Why, as the API's error code without its `enable_banking_` prefix: an ID Enable Banking does not know with this certificate, a Sandbox application, an application not activated by linking an account, another refusal, no pending key (lapsed or replaced), or Enable Banking rate-limited, unreachable or answering something else. Never the provider's message.",
      },
      provider_code: {
        type: 'code',
        pattern: /^(?:[A-Z][A-Z0-9_]{0,63}|[1-5][0-9]{2})$/u,
        description:
          "What Enable Banking answered, when it was Enable Banking that refused: its error code (`UNAUTHORIZED_ACCESS`, `NO_ACCOUNTS_ADDED`, ...), or the HTTP status when it sent no code. Absent when the API refused before asking it (an ID that is not one, a Sandbox application, no pending key) or got no answer. Never its message or an ID.",
        optional: true,
      },
      automatic: {
        type: 'boolean',
        description:
          "Whether the app sent this attempt on its own, retrying a refusal of a key created less than 30 minutes earlier (every 30 seconds for up to 5 minutes), rather than the person pressing Activate. Count only the false ones for the person's own attempts. Absent on events recorded before it existed, which were all the person's own.",
        optional: true,
      },
      platform,
    },
  },
  bank_key_activated: {
    description:
      "The person's Enable Banking key passed the signed test call and became their active key: the pending key WonderMoney generated, under the application ID they entered, or a key and application ID they pasted in by hand (also when it replaces an active one).",
    surfaces: ['server'],
    tier: 'service',
    question: 'bank_connections',
    properties: {
      method: {
        type: 'enum',
        values: ['generated', 'pasted'],
        description:
          'How the key got there: generated by WonderMoney and activated with its application ID, or pasted in by hand. Absent on events recorded before it existed, which were all generated.',
        optional: true,
      },
      platform,
    },
  },
  bank_key_setup_link_requested: {
    description:
      'The server accepted a request from mobile to email a link to bank key setup on the web. Recorded before sending, even if the provider refuses the email. Rate-limited requests send nothing. Never includes the address or link.',
    surfaces: ['server'],
    tier: 'service',
    question: 'bank_connections',
    properties: {
      step: {
        type: 'enum',
        values: BANK_KEY_LINK_STEPS,
        description: 'The requested step, before activation.',
      },
    },
  },
  bank_key_setup_abandoned: {
    description:
      "The daily bank sync sweep deleted the person's pending Enable Banking key, seven days after its certificate was created, never activated.",
    surfaces: ['server'],
    tier: 'service',
    question: 'bank_connections',
    properties: {},
  },

  account_deleted: {
    description:
      'The person deleted their WonderMoney account. Recorded with the deletion, before the account loses its identity, and delivered although the account no longer exists.',
    surfaces: ['server'],
    tier: 'service',
    question: 'retention',
    properties: {},
  },
  household_invite_sent: {
    description:
      'An owner or admin invited someone into their household. Sending the same invite again sends nothing.',
    surfaces: ['server'],
    tier: 'service',
    question: 'activation',
    properties: {
      role: {
        type: 'enum',
        values: HOUSEHOLD_INVITE_ROLES,
        description: 'The role the invite is for.',
      },
      platform,
    },
  },
  household_invite_accepted: {
    description:
      'Someone joined a household with an invite, as the person who joined: a new account signing up with it, or an existing one confirming it.',
    surfaces: ['server'],
    tier: 'service',
    question: 'activation',
    properties: {
      role: {
        type: 'enum',
        values: HOUSEHOLD_INVITE_ROLES,
        description: 'The role they joined with.',
      },
      via: {
        type: 'enum',
        values: ['signup', 'existing_account'],
        description: 'A new account signing up with the invite, or an existing account confirming it.',
      },
      platform,
    },
  },
  demo_session_started: {
    description:
      'Someone signed in to the shared, read-only demo account (`POST /v1/auth/demo`). Every visitor is the same demo account, so the count is of sessions, not people.',
    surfaces: ['server'],
    tier: 'service',
    question: 'activation',
    properties: {},
  },
  ai_client_connected: {
    description:
      'The person connected an AI client to the MCP server: gave an OAuth client their consent, or created a personal API token with an MCP scope.',
    surfaces: ['server'],
    tier: 'service',
    question: 'retention',
    properties: {
      method: AI_CLIENT_METHOD,
      client: AI_CLIENT_KIND,
    },
  },
  ai_client_disconnected: {
    description:
      'The person disconnected an AI client in Settings: revoked an OAuth client, or revoked a personal API token with an MCP scope. Grants taken back by the server (a password change, a change of household) and tokens that expire send nothing.',
    surfaces: ['server'],
    tier: 'service',
    question: 'retention',
    properties: {
      method: AI_CLIENT_METHOD,
      client: AI_CLIENT_KIND,
    },
  },

  // Behavioural events: sent by the apps, only with the person's analytics opt-in.
  signup_started: {
    description: 'The signup form was shown.',
    surfaces: ['web', 'mobile'],
    tier: 'behavioural',
    question: 'activation',
    properties: {
      from_demo: {
        type: 'boolean',
        description:
          'Whether the signup form was opened from the shared demo account.',
        optional: true,
      },
    },
  },
  signup_submitted: {
    description:
      'The person sent the signup form, or chose Google or single sign-on on the signup page. A signup that succeeds is the service event `signup`; one that does not is `signup_failed`. Someone who already has an account and chooses Google or single sign-on there is only signed in, with no `signup`, so a ratio of signups to this event reads slightly low.',
    surfaces: ['web'],
    tier: 'behavioural',
    question: 'activation',
    properties: {
      method: {
        type: 'enum',
        values: ['email', 'google', 'oidc'],
        description:
          'How the person chose to sign up: the email and password form, Google, or the server\'s single sign-on.',
      },
    },
  },
  signup_failed: {
    description:
      'A signup did not go through: the form was refused, or the account was made but the app could not finish signing in. A signup that succeeds is the service event `signup`.',
    surfaces: ['web'],
    tier: 'behavioural',
    question: 'activation',
    properties: {
      reason: {
        type: 'enum',
        values: [
          'recaptcha',
          'auth_provider',
          'missing_user',
          'app_callback',
          'unknown',
        ],
        description:
          'Where it failed: the bot check, the sign-in provider, a response without an account, or finishing sign-in in the app.',
      },
    },
  },
  bank_key_setup_link_opened: {
    description: 'The signed-in web app opened the setup from a link explicitly requested by email in the mobile app. The step actually shown is recorded by `bank_key_setup_step_viewed`.',
    surfaces: ['web'],
    tier: 'behavioural',
    question: 'bank_connections',
    properties: {
      step: {
        type: 'enum',
        values: BANK_KEY_LINK_STEPS,
        description: 'The step requested on the phone.',
      },
    },
  },
  onboarding_started: {
    description:
      'The person began onboarding, once per browser (the progress is kept in browser storage).',
    surfaces: ['web'],
    tier: 'behavioural',
    question: 'activation',
    properties: {},
  },
  onboarding_step_viewed: {
    description: 'A step of onboarding or the mobile intro was shown, once per step and visit.',
    surfaces: ['web', 'mobile'],
    tier: 'behavioural',
    question: 'activation',
    properties: { step: onboardingStep },
  },
  onboarding_step_skipped: {
    description: 'The person skipped a step of onboarding or the mobile intro.',
    surfaces: ['web', 'mobile'],
    tier: 'behavioural',
    question: 'activation',
    properties: { step: onboardingStep },
  },
  first_account_choices_viewed: {
    description:
      'An eligible person saw the first account choices on empty Home. Count once per exposure, even if the card renders again.',
    surfaces: ['web', 'mobile'],
    tier: 'behavioural',
    question: 'activation',
    properties: {
      presentation,
      choices: {
        type: 'enum_list',
        values: FIRST_ACCOUNT_CHOICES,
        maxItems: FIRST_ACCOUNT_CHOICES.length,
        description: 'The account actions offered together on Home.',
      },
    },
  },
  first_account_choice_selected: {
    description:
      'The person chose a way to start on empty Home. A link opening a flow automatically and later steps inside that flow do not count.',
    surfaces: ['web', 'mobile'],
    tier: 'behavioural',
    question: 'activation',
    properties: {
      presentation,
      choice: {
        type: 'enum',
        values: FIRST_ACCOUNT_CHOICES,
        description: 'Add by hand, import a statement or connect a bank. See [first account measurement](analytics/activation-reporting.md#first-account-choices-on-empty-home) for comparison with outcomes.',
      },
    },
  },
  example_data_opened: {
    description:
      'Someone without an account of their own opened the example data, once per visit to it. Looking around finishes no step of onboarding and is not counted as using the app: the example screens send no `feature_screen_viewed`.',
    surfaces: ['web', 'mobile'],
    tier: 'behavioural',
    question: 'activation',
    properties: {
      source: {
        type: 'enum',
        values: ['first_run', 'home'],
        description:
          'Where they opened it: the account step of the first run, or Home while the household has no accounts.',
      },
    },
  },
  onboarding_completed: {
    description: 'The person finished onboarding.',
    surfaces: ['web', 'mobile'],
    tier: 'behavioural',
    question: 'activation',
    properties: {},
  },
  onboarding_goals_selected: {
    description:
      "The person's onboarding goals (\"What do you want to improve first?\") were saved to their account: chosen in onboarding, or the answer the browser or phone kept from before uploaded once, while the account held none. Sent by the clients rather than the server, so the answer joins the person's usage events.",
    surfaces: ['web', 'mobile'],
    tier: 'behavioural',
    question: 'activation',
    properties: {
      goals: {
        type: 'enum_list',
        values: ANALYTICS_ONBOARDING_GOALS,
        maxItems: 2,
        description: 'The goals, in the order they were chosen.',
      },
    },
    personProperties: { onboarding_goals: 'goals' },
  },
  bank_connection_started: {
    description:
      'The person left for the bank to give consent through Enable Banking or submitted a SimpleFIN setup token. The service records the outcome as `bank_connection_completed` or `bank_connection_failed`.',
    surfaces: ['web', 'mobile'],
    tier: 'behavioural',
    question: 'bank_connections',
    properties: {
      provider: {
        type: 'enum',
        values: BANK_PROVIDERS,
        description: 'The bank data provider.',
        optional: true,
      },
    },
  },
  bank_connection_abandoned: {
    description:
      "The person closed the bank's consent page before it returned to the app. The connection may still complete, if the bank had already given consent.",
    surfaces: ['mobile'],
    tier: 'behavioural',
    question: 'bank_connections',
    properties: {
      provider: {
        type: 'enum',
        values: ['enable_banking'],
        description: 'The bank data provider: only Enable Banking sends the person to the bank.',
      },
    },
  },
  bank_key_setup_started: {
    description:
      'The Enable Banking key setup opened, once per opening: the web wizard, or the mobile bank picker showing the setup. A household viewer, who can only read, sends nothing on mobile. The certificate and the activation are the service events `bank_key_certificate_created` and `bank_key_activated`.',
    surfaces: ['web', 'mobile'],
    tier: 'behavioural',
    question: 'bank_connections',
    properties: {
      entry: {
        type: 'enum',
        values: ANALYTICS_BANK_KEY_SETUP_ENTRIES,
        description:
          "Where it was opened from: first-run onboarding's account step, the add account dialog (the Accounts screen on mobile), the home page's no-accounts card, the bank picker, or Settings (Bank connections on mobile).",
      },
    },
  },
  bank_key_setup_step_viewed: {
    description:
      'A step of the Enable Banking key setup was shown, once per step and opening, on web or mobile. A step behind the "sign in again" notice is not shown. On mobile, `done` is the bank list taking over once the key is active.',
    surfaces: ['web', 'mobile'],
    tier: 'behavioural',
    question: 'bank_connections',
    properties: {
      step: {
        type: 'enum',
        values: ANALYTICS_BANK_KEY_SETUP_STEPS,
        description: "The step's stable id.",
      },
    },
  },
  bank_key_setup_floating_guide_opened: {
    description:
      'The Enable Banking key setup was moved into a small window that stays on top of other windows (Document Picture-in-Picture, desktop Chrome and Edge), so its steps stay visible over Enable Banking. Once per move.',
    surfaces: ['web'],
    tier: 'behavioural',
    question: 'bank_connections',
    properties: {
      step: {
        type: 'enum',
        values: ANALYTICS_BANK_KEY_SETUP_STEPS,
        description: 'The step shown when it moved.',
      },
    },
  },
  import_started: {
    description:
      'A file was chosen to import.',
    surfaces: ['web', 'mobile'],
    tier: 'behavioural',
    question: 'imports',
    properties: importProperties,
  },
  import_cancelled: {
    description: 'The person discarded a selected portfolio file before committing it, or the session was cancelled. Closing a picker without choosing a file or leaving a review to resume later does not count.',
    surfaces: ['web', 'mobile'],
    tier: 'behavioural',
    question: 'imports',
    properties: importProperties,
  },
  import_mapped: {
    description:
      "The file was read and its columns matched, so the import is ready for review. A file whose columns the format fixes (OFX, QIF, CAMT.053, YNAB, Actual, a PDF) reaches this step as soon as it is read. Sent once per import, and never for a file that could not be read. Before the release with #1698, statement imports sent it when the file was handed over, before the read.",
    surfaces: ['web', 'mobile'],
    tier: 'behavioural',
    question: 'imports',
    properties: importProperties,
  },
  import_reviewed: {
    description:
      'The person confirmed the review and asked to import. The rows written are the service event `import_committed`.',
    surfaces: ['web', 'mobile'],
    tier: 'behavioural',
    question: 'imports',
    properties: importProperties,
  },
  import_failed: {
    description:
      'An import stopped on an error the person saw. A cancelled import, columns still to pick and a new try at matching them are not failures, and the same stop met again by polling or trying again is sent once.',
    surfaces: ['web', 'mobile'],
    tier: 'behavioural',
    question: 'imports',
    properties: {
      ...importProperties,
      step: {
        type: 'enum',
        values: ['upload', 'read', 'mapping', 'review', 'commit'],
        description:
          'The step that failed: sending the file, reading it, matching its columns, saving review choices, or importing.',
      },
      phase: {
        type: 'enum',
        values: ['presign', 'file_put', 'import_start'],
        optional: true,
        description:
          'The request that failed while the file was sent: obtaining the upload link (including session creation), putting the file in storage, or starting the import/read after upload. The legacy step is preserved. Absent when the import stopped anywhere else, and on older clients; never infer a phase from the step.',
      },
      reason: {
        type: 'enum',
        values: ANALYTICS_IMPORT_FAILURE_REASONS,
        optional: true,
        description:
          'Allowlisted classification only when known; otherwise unknown. The file: `unsupported_file`, `unreadable`, `empty_file`, `columns_not_found`, `too_many_*`, `size_limit`, `mixed_number_formats`, `extraction_failed` (the model could not read a page). `empty_file` is a file with no transactions, also one that was read and holds only a balance (`step: review`). A file the server refuses without saying why is `unknown`. Its content: `invalid_mapping`, `unsupported_assets`, `duplicates_only`, `rows_rejected`. The person or server: `access_denied`, `feature_disabled`, `session_expired`, `conflict`, `server_error`, `timeout`. Storage means a rejected file PUT or a missing PDF upload link, not an inferred API failure. No raw error code, message, filename, file content, URL, financial value or identifier. Absent on older clients.',
      },
    },
  },
  feedback_submitted: {
    description:
      'Web records feedback after the email provider accepts it. Mobile records the handoff to the mail app, where the person can still cancel. Split by `surface` and exclude mobile when counting provider acceptance. Analytics receives only the category.',
    surfaces: ['web', 'mobile'],
    tier: 'behavioural',
    question: null,
    properties: {
      category: {
        type: 'enum',
        values: ['bug', 'feature_request', 'other'],
        description: 'The kind of feedback chosen.',
      },
    },
  },
  rating_prompt_requested: {
    description:
      "The app asked the phone's system for its own store rating prompt, at most once per app version. It says that the app asked, never that the prompt showed or what the person did: the store does not say.",
    surfaces: ['mobile'],
    tier: 'behavioural',
    question: 'retention',
    properties: {},
  },
  email_link_opened: {
    description:
      'The person opened the web or mobile app from a link in one of the optional emails, once per opening. On web, someone signed out is counted when the page opens after they sign in. The transactional welcome counts only its verified signed-in web action during the first week (welcome_setup for Accounts, welcome_home for Home). Other account and security links and opening the email itself are never tracked.',
    surfaces: ['web', 'mobile'],
    tier: 'behavioural',
    question: 'retention',
    properties: {
      campaign: {
        type: 'enum',
        values: [...ANALYTICS_EMAIL_CAMPAIGNS, ...WELCOME_CAMPAIGNS],
        description: 'Which email the link was in, never whose.',
      },
    },
  },
  push_offer_shown: {
    description:
      'The mobile app showed an in-app offer to turn on a push notification category, once per offer.',
    surfaces: ['mobile'],
    tier: 'behavioural',
    question: 'retention',
    properties: {
      category: {
        type: 'enum',
        values: ANALYTICS_PUSH_CATEGORIES,
        description: 'Which push category was offered.',
      },
    },
  },
  push_category_toggled: {
    description:
      'The person turned a push notification category on or off in the mobile app (from notification settings or an in-app push offer), recorded once the server accepts the change.',
    surfaces: ['mobile'],
    tier: 'behavioural',
    question: 'retention',
    properties: {
      category: {
        type: 'enum',
        values: ANALYTICS_PUSH_CATEGORIES,
        description: 'Which push category was changed.',
      },
      enabled: {
        type: 'boolean',
        description: 'Whether the category is now on or off.',
      },
    },
  },
  push_notification_opened: {
    description:
      'The person tapped a WonderMoney push notification to open the mobile app. Test notifications send nothing.',
    surfaces: ['mobile'],
    tier: 'behavioural',
    question: 'retention',
    properties: {
      category: {
        type: 'enum',
        values: ANALYTICS_PUSH_CATEGORIES,
        description: 'Which push category the tapped notification belonged to.',
      },
    },
  },
  in_app_nudge_interacted: {
    description:
      'An in-app nudge, card, banner or offer was shown (once per mount/session), clicked, dismissed or completed.',
    surfaces: ['web', 'mobile'],
    tier: 'behavioural',
    question: 'retention',
    properties: {
      nudge: {
        type: 'enum',
        values: ANALYTICS_IN_APP_NUDGES,
        description: 'Which in-app nudge was shown or acted on.',
      },
      action: {
        type: 'enum',
        values: ANALYTICS_IN_APP_NUDGE_ACTIONS,
        description: 'Shown, clicked, dismissed or completed. For first_answer, completion follows viewing a populated breakdown. For first_spending, completion follows a successful response to a confirmed category choice. For recurring_review, it follows a successful Confirm or Not recurring decision in the queue opened from Budgets. For return_review and weekly_review, it follows the first successful mark as reviewed in the inbox opened from that Home offer. For monthly_review, it means the requested month of cash flow became visible with the same filters. For budget_overrun and goal_contribution, completion requires a successful response to a changed plan or confirmed reservation from that review. For forecast_shortfall and recurring_change, it means the requested payment list or matching series became visible.',
      },
      feature: {
        type: 'enum',
        optional: true,
        values: ['accounts', 'transactions', 'budget_month', 'budget_year'],
        description: 'Web page_tour only. The tour shown on opening. Next is clicked, closing early is dismissed and only the final button is completed. Feature use is measured separately.',
      },
      choice: {
        type: 'enum',
        optional: true,
        values: ['add', 'import', 'connect', 'plan', 'transactions', 'retry', 'existing_key', 'guide', 'settings'],
        description: 'Empty account action, waiting key import, bank_setup_help recovery (retry, existing_key, add or import), or a web bank_app_inactive_notice link (guide or settings). A budget_overrun click distinguishes `plan` from `transactions`.',
      },
    },
  },
  feature_screen_viewed: {
    description:
      'A screen of the app was shown. Web sends it on each navigation, in place of a pageview.',
    surfaces: ['web', 'mobile'],
    tier: 'behavioural',
    question: 'retention',
    properties: {
      screen: {
        type: 'enum',
        values: featureScreens,
        description: "The screen's identifier, never its path.",
      },
    },
  },
} as const satisfies AnalyticsCatalogue;

export type AnalyticsEvents = typeof ANALYTICS_EVENTS;

/** Any catalogued event name. */
export type AnalyticsEventName = keyof AnalyticsEvents;

/** The events surface `S` may send. */
export type AnalyticsEventNameFor<S extends AnalyticsSurface> =
  CatalogueEventName<AnalyticsEvents, S>;

/** The exact properties of event `E`. */
export type AnalyticsEventProperties<E extends AnalyticsEventName> =
  CatalogueEventProperties<AnalyticsEvents, E>;

/** The argument tuples of surface `S`'s capture function. */
export type AnalyticsCaptureArgs<S extends AnalyticsSurface> =
  CatalogueCaptureArgs<AnalyticsEvents, S>;
