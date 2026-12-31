/** A `Date`, or an ISO 8601 string the API passed through JSON; the template formats it. */
export type EmailDate = Date | string;

export interface BudgetThresholdItemBase {
  budgetName: string;
  categoryName: string;
  formattedPercentageUsed: string;
  formattedSpent: string;
  formattedBudgeted: string;
  formattedRemainingOrOver: string;
}

export type BudgetThresholdItem =
  | (BudgetThresholdItemBase & { state: "near"; threshold: 80 })
  | (BudgetThresholdItemBase & { state: "at_limit"; threshold: 100 })
  | (BudgetThresholdItemBase & { state: "over"; threshold: 100 });

export interface BudgetThresholdAlertProps {
  /**
   * The locale segment of the app path the CTA's `next` carries, when it differs from `language`:
   * an account whose language has no copy here reads English but opens the app in its own
   * locale. Defaults to `language`.
   */
  appLocale?: AppLocale;
  /** Instance name (the API's `INSTANCE_NAME`) printed in the copy, header and footer; defaults to WonderMoney. */
  brandName?: string;
  /** Copy language; defaults to `'pt'` for backward compatibility. */
  language?: TransactionalEmailLanguage;
  firstName?: string;
  periodLabel: string;
  items: BudgetThresholdItem[];
  ctaUrl: string;
  settingsUrl: string;
  privacyUrl: string;
  unsubscribeUrl: string;
}

export interface WeeklyBudgetSummary {
  status: "within_plan" | "near" | "over";
  withinPlanCount?: number;
  nearCount?: number;
  overCount?: number;
}

export interface WeeklyInsightsProps {
  /**
   * The locale segment of the app path the CTA's `next` carries, when it differs from `language`:
   * an account whose language has no copy here reads English but opens the app in its own
   * locale. Defaults to `language`.
   */
  appLocale?: AppLocale;
  /** Instance name (the API's `INSTANCE_NAME`) printed in the copy, header and footer; defaults to WonderMoney. */
  brandName?: string;
  /** Copy language; defaults to `'pt'` for backward compatibility. */
  language?: TransactionalEmailLanguage;
  firstName?: string;
  /** The week the summary covers: `end` is exclusive (the next Monday), days are read in `timeZone`. */
  week: { start: EmailDate; end: EmailDate; timeZone: string };
  formattedTotalSpending: string;
  /** Spending against the week before, in percent (`-12.5` is 12.5% less); omitted without a previous week. */
  previousWeekChangePercent?: number;
  /** The category most was spent in; omitted, with its amount, when no spending of the week has a category. */
  topCategoryDisplay?: string;
  formattedTopCategoryAmount?: string;
  budgetSummary?: WeeklyBudgetSummary;
  ctaUrl: string;
  settingsUrl: string;
  privacyUrl: string;
  unsubscribeUrl: string;
}

export interface MonthlyStoryCategoryDelta {
  categoryName: string;
  direction: "increase" | "decrease";
  formattedBaselineAmount: string;
  formattedDelta: string;
  formattedSubjectAmount: string;
}

export interface MonthlyStoryRecurringChange {
  displayName: string;
  formattedNewAmount: string;
  formattedPreviousAmount?: string;
  kind: "new" | "changed";
}

export interface MonthlyStoryMetric {
  detail?: string;
  formattedBaseline?: string;
  formattedValue: string;
  tone?: "positive" | "negative" | "neutral";
}

export interface MonthlyStoryDataSufficientProps {
  /**
   * The locale segment of the app path the CTA's `next` carries, when it differs from `language`:
   * an account whose language has no copy here reads English but opens the app in its own
   * locale. Defaults to `language`.
   */
  appLocale?: AppLocale;
  /** Instance name (the API's `INSTANCE_NAME`) printed in the copy, header and footer; defaults to WonderMoney. */
  brandName?: string;
  /** Budgets close to or over their limits this month; omitted when nothing needs flagging. */
  budgetPressure?: "near" | "over";
  categoryDeltas: MonthlyStoryCategoryDelta[];
  ctaUrl: string;
  firstName?: string;
  formattedIncomeBaseline: string;
  formattedIncomeSubject: string;
  formattedSpendingBaseline: string;
  formattedSpendingSubject: string;
  language: TransactionalEmailLanguage;
  monthLabel: string;
  /** The month's story in a few sentences: the one text the API writes (a model, or its fallback). */
  narrativeSentences: string[];
  netWorthMetric?: MonthlyStoryMetric;
  privacyUrl: string;
  recurringChanges: MonthlyStoryRecurringChange[];
  savingsRateMetric?: MonthlyStoryMetric;
  settingsUrl: string;
  status: "sufficient";
  unsubscribeUrl: string;
}

export interface MonthlyStoryInsufficientDataProps {
  /**
   * The locale segment of the app path the CTA's `next` carries, when it differs from `language`:
   * an account whose language has no copy here reads English but opens the app in its own
   * locale. Defaults to `language`.
   */
  appLocale?: AppLocale;
  /** Instance name (the API's `INSTANCE_NAME`) printed in the copy, header and footer; defaults to WonderMoney. */
  brandName?: string;
  ctaUrl: string;
  firstName?: string;
  language: TransactionalEmailLanguage;
  /** The month's own figures. With them the email tells the month; without, it says what is missing. */
  month?: {
    formattedIncome: string;
    formattedSpending: string;
    /** The categories most was spent in, largest first; may be empty. */
    topCategories: { categoryName: string; formattedAmount: string }[];
  };
  monthLabel: string;
  monthsAvailable: number;
  monthsNeeded: number;
  privacyUrl: string;
  reason: "insufficient_history" | "zero_activity";
  settingsUrl: string;
  status: "insufficient";
  unsubscribeUrl: string;
}

export type MonthlyStoryProps = MonthlyStoryDataSufficientProps | MonthlyStoryInsufficientDataProps;

/** The languages every email is written in. Adding one fails the copy check until each template has it. */
export const EMAIL_LANGUAGES = ["en", "pt", "es", "it", "fr", "de"] as const;
export type TransactionalEmailLanguage = (typeof EMAIL_LANGUAGES)[number];

/** The web app's locales: the first segment of every app path. */
export type AppLocale = "de" | "en" | "es" | "fr" | "it" | "pt";

/** Which bank-connection problem a bank sync alert email is about. */
export type BankSyncAlertKind = "access_ended" | "consent_expiring_7d" | "consent_expiring_1d" | "consent_revoked" | "sync_failing";

/** A credit-card statement is due in a few days and still has a balance. Optional email. */
export interface CreditCardDueReminderEmailProps {
  /** Display name of the card account, as the person named it; without one the email says "card". */
  accountName?: string;
  /** What is still to pay, formatted in `language` and the card's currency. */
  amountDue: string;
  /** Instance name (the API's `INSTANCE_NAME`); defaults to WonderMoney. */
  brandName?: string;
  /** The due date, formatted in `language`. */
  dueDate: string;
  /** Days from today to the due date; 1 reads as "tomorrow". */
  daysUntilDue: number;
  firstName?: string;
  language: TransactionalEmailLanguage;
  /** The statement's period, formatted in `language` (for example "1 – 31 October"). */
  periodLabel: string;
  /** Absolute link to the notification settings. */
  settingsUrl: string;
  /** Absolute link to the card's statements. */
  statementUrl: string;
  /** Absolute link to the unsubscribe page for card payment reminders only (its token is also sent as List-Unsubscribe). */
  unsubscribeUrl: string;
}

/** A bank connection needs the user's attention (consent ending, ended by the bank, or failing syncs). */
export interface BankSyncAlertEmailProps {
  /** Instance name (the API's `INSTANCE_NAME`); defaults to WonderMoney. */
  brandName?: string;
  language: TransactionalEmailLanguage;
  firstName?: string;
  kind: BankSyncAlertKind;
  /** Display name of the bank. */
  bankName: string;
  /** The consent's end date, formatted in `language`. Required for the `consent_expiring_*` and `access_ended` kinds. */
  expiryDate?: string;
  /** The first failed sync of the streak, formatted in `language`. Required for `sync_failing`. */
  failingSinceDate?: string;
  /** Absolute link to where the user reconnects the bank. */
  reconnectUrl: string;
  /**
   * What fixes a `sync_failing` alert: `reconnect` (the default), or `fix-provider-application` when the bank
   * data provider refuses the household's own application (Enable Banking says it is not active),
   * which a reconnect cannot fix. Then the email says so and links to `bankProviderUrl`.
   */
  action?: BankSyncAlertAction;
  /**
   * Why a `sync_failing` alert's syncs fail, when that changes the words: `bank-not-responding` when
   * the bank itself kept failing or timing out, which usually passes and a reconnect only may help.
   * The button still reconnects. Ignored for `fix-provider-application` and the other kinds.
   */
  reason?: BankSyncAlertReason;
  /** Absolute link to the bank provider settings, where the key is updated. Required for `fix-provider-application`. */
  bankProviderUrl?: string;
  /** Absolute link to the notification settings. */
  settingsUrl: string;
  /** Absolute link to the unsubscribe page for bank connection alerts only (its token is also sent as List-Unsubscribe). */
  unsubscribeUrl: string;
}

export type BankSyncAlertAction = "fix-provider-application" | "reconnect";

export type BankSyncAlertReason = "bank-not-responding";

export interface InternalAlertDetail {
  label: string;
  value: string;
}

/**
 * Internal notices sent to the server's team inbox (`SUPPORT_EMAIL`). English only by design: the
 * recipient is the team, not an account holder. The template writes the subject, title and labels;
 * the API passes the facts.
 */
export type InternalAlertEmailProps = { brandName?: string } & (
  | { kind: "account_deleted"; appuserKey: number; deletedAt: EmailDate; userEmail: string }
  | { kind: "user_signup"; userEmail: string; /** The new account's language; a Portuguese one gets a Portuguese subject. */ accountLanguage?: TransactionalEmailLanguage }
  | { kind: "support_request"; email: string; message: string; name: string }
  | { kind: "feedback"; email: string; feedbackType: "bug" | "feature_request" | "other"; message: string; name?: string; page?: string }
);

/** Sent once when an account is created. Account mail: no unsubscribe link. */
export interface WelcomeEmailProps {
  /** Only on a server with analytics enabled. The ordinary destination works without it. */
  markAction?: boolean;
  /** Instance name (the API's `INSTANCE_NAME`); defaults to WonderMoney. */
  brandName?: string;
  /**
   * Absolute link for the button: where the first account is added, or the app's home for an
   * account that joined a household.
   */
  ctaUrl: string;
  firstName?: string;
  /**
   * The household owner's name when this account joined their household through an invite: their
   * first name, or their email address when they have none. Switches to the household-member
   * copy: whose household it joined, no first-account steps, and a button that opens the app.
   */
  householdOwnerName?: string;
  language: TransactionalEmailLanguage;
  /**
   * True when replies reach someone who reads them (the server has a support inbox, which the API
   * sets as the reply-to); adds the paragraph inviting a reply.
   */
  replyEnabled?: boolean;
  /** Absolute link to the settings. */
  settingsUrl: string;
}

/** The data export the person asked for is ready to download. Account mail: no unsubscribe link. */
/**
 * Another member now sees one of the person's private accounts, because they linked the same bank
 * account and chose to use it (a view-only share). Account mail.
 */
export interface AccountSharedEmailProps {
  /** The account's name as the household sees it; without one, the copy says "one of your accounts". */
  accountName?: string;
  brandName?: string;
  /** The recipient: the account's owner. */
  firstName?: string;
  language: TransactionalEmailLanguage;
  /** The member who now sees it, by their first name; without one the copy says "A household member". */
  memberName?: string;
  settingsUrl: string;
  /** Absolute link to the account's sharing settings. */
  sharingUrl: string;
}

export interface DataExportReadyEmailProps {
  brandName?: string;
  /** Absolute link to Settings > Privacy, which makes a fresh download link. */
  downloadUrl: string;
  firstName?: string;
  language: TransactionalEmailLanguage;
  settingsUrl: string;
}

/** A bank connection the person started did not finish. Notification mail (account recovery emails). */
export interface BankRecoveryEmailProps {
  /** Display name of the bank the interrupted attempt was with, if known. */
  bankName?: string;
  brandName?: string;
  firstName?: string;
  language: TransactionalEmailLanguage;
  /** Absolute link that reopens the connection. */
  recoveryUrl: string;
  /**
   * True when replies reach someone who reads them (the server has a support inbox, which the API
   * sets as the reply-to); the copy then offers help by reply.
   */
  replyEnabled?: boolean;
  /** Absolute link to the notification settings. */
  settingsUrl: string;
  /** Absolute link to the unsubscribe page for account recovery emails only (its token is also sent as List-Unsubscribe). */
  unsubscribeUrl: string;
}

/** A personal API token expires in a week. Account mail: no unsubscribe. */
export interface ApiTokenExpiryEmailProps {
  brandName?: string;
  /** When the token stops working; the email states the calendar day (UTC) in its language. */
  expiresAt: EmailDate;
  firstName?: string;
  language: TransactionalEmailLanguage;
  /** Absolute link to Settings > API tokens. */
  settingsUrl: string;
  /** The name the person gave the token. */
  tokenName: string;
}

/** A link to the web's bank key setup, asked for in the mobile app. Account mail: no unsubscribe. */
export interface BankKeySetupLinkEmailProps {
  brandName?: string;
  firstName?: string;
  language: TransactionalEmailLanguage;
  /** Absolute link to the settings. */
  settingsUrl: string;
  /** Absolute link that opens the web's bank key setup at the step the person was on. No token: they sign in. */
  setupUrl: string;
}

/** A password-reset link. Transactional: sent whatever the person's email preferences. */
export interface PasswordResetEmailProps {
  /** Instance name (the API's `INSTANCE_NAME`); defaults to WonderMoney. */
  brandName?: string;
  firstName?: string;
  language: TransactionalEmailLanguage;
  /** Absolute link that opens the reset (better-auth's, carrying the single-use token). */
  resetUrl: string;
}

/** An email-verification link. Transactional: sent whatever the person's email preferences. */
export interface EmailVerificationEmailProps {
  /** Instance name (the API's `INSTANCE_NAME`); defaults to WonderMoney. */
  brandName?: string;
  firstName?: string;
  language: TransactionalEmailLanguage;
  /** Absolute link that verifies the address (better-auth's, carrying the token). */
  verificationUrl: string;
}

/** An invitation to join someone's household, sent to an address that has no account yet. */
export interface HouseholdInviteEmailProps {
  /** Absolute link to the join page, carrying the invite token. */
  acceptUrl: string;
  /** Instance name (the API's `INSTANCE_NAME`); defaults to WonderMoney. */
  brandName?: string;
  /** Days until the invite expires, as the email states it. */
  expiresInDays: number;
  /** How the inviter is named: their first name, or their email address. */
  inviterName: string;
  /** The inviter's language: the recipient has no account, so none of their own. */
  language: TransactionalEmailLanguage;
}

/**
 * Someone accepted a household invitation. Sent once to the inviter, in their account language,
 * with a single CTA to choose which accounts to share. Account mail: always sent, no unsubscribe.
 */
export interface HouseholdInviteAcceptedEmailProps {
  /** Absolute link to Accounts, where the inviter chooses which accounts to share. */
  accountsUrl: string;
  /** Instance name (the API's `INSTANCE_NAME`); defaults to WonderMoney. */
  brandName?: string;
  /** The recipient: the member who sent the invitation. */
  firstName?: string;
  language: TransactionalEmailLanguage;
  /** The person who joined, by their first name or email; without one the copy uses a neutral phrase. */
  memberName?: string;
  /** Absolute link to the settings. */
  settingsUrl: string;
}

/**
 * A household owner or admin removed this member from the household. Sent once to the removed
 * member, in their account language. Account mail: always sent, no unsubscribe, no CTA.
 */
export interface HouseholdMemberRemovedEmailProps {
  /** Instance name (the API's `INSTANCE_NAME`); defaults to WonderMoney. */
  brandName?: string;
  /** The recipient: the removed member. */
  firstName?: string;
  language: TransactionalEmailLanguage;
  /** True only when the server confirmed that all of this member's sessions ended. */
  signedOut: boolean;
}

/** The security change a security alert reports (`security-alert` template). */
export type SecurityAlertEvent =
  | "new_sign_in"
  | "passkey_added"
  | "passkey_removed"
  | "password_changed"
  | "password_set"
  | "two_factor_disabled"
  | "two_factor_enabled";

/**
 * The device a security change came from, as coarse as a user agent tells: a browser family and an
 * operating system, or the mobile app. Never a version, a model or an address.
 */
export type SecurityAlertDevice =
  | { kind: "app"; os?: SecurityAlertOs }
  | { kind: "browser"; browser?: SecurityAlertBrowser; os?: SecurityAlertOs };
export type SecurityAlertBrowser = "Chrome" | "Edge" | "Firefox" | "Opera" | "Safari" | "Samsung Internet";
export type SecurityAlertOs = "Android" | "ChromeOS" | "iOS" | "Linux" | "macOS" | "Windows";

/**
 * A change to how the account is signed in to: a new sign-in from a device the account has not
 * used recently, a password changed or added, two-factor authentication turned on or off, a passkey
 * added or removed. Account mail: always sent, no unsubscribe. It carries no secret, code or address.
 */
export interface SecurityAlertEmailProps {
  /** Instance name (the API's `INSTANCE_NAME`); defaults to WonderMoney. */
  brandName?: string;
  /** Where the change came from; omitted when the user agent says nothing usable. */
  device?: SecurityAlertDevice;
  event: SecurityAlertEvent;
  firstName?: string;
  language: TransactionalEmailLanguage;
  /** When it happened; shown to the minute, in UTC. */
  occurredAt: EmailDate;
  /** Whether replies reach a support inbox, so the email may offer help by reply. */
  replyEnabled?: boolean;
  /** Absolute link to the security settings in the account's locale. */
  securityUrl: string;
}

/**
 * The account was deleted, as its owner asked. Sent once, to the address it had, after the deletion
 * is saved. Account mail: always sent, no unsubscribe, and no settings link, as there is no account
 * left to sign in to.
 */
export interface AccountDeletedEmailProps {
  /** Instance name (the API's `INSTANCE_NAME`); defaults to WonderMoney. */
  brandName?: string;
  /** The first name the account had before the deletion replaced it. */
  firstName?: string;
  language: TransactionalEmailLanguage;
  /** Whether replies reach a support inbox, so the email may offer help by reply. */
  replyEnabled?: boolean;
}
