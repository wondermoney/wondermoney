import { render } from "@react-email/render";
import { createElement, type ReactElement } from "react";

import AccountSharedEmail, {
  getAccountSharedPreheader,
  getAccountSharedSubject,
} from "./templates/account-shared.js";
import ActivationNudgeEmail, {
  type ActivationNudgeEmailProps,
  getActivationNudgePreheader,
  getActivationNudgeSubject,
} from "./templates/activation-nudge.js";
import ApiTokenExpiryEmail, {
  getApiTokenExpiryPreheader,
  getApiTokenExpirySubject,
} from "./templates/api-token-expiry.js";
import BankKeyLapseRescueEmail, {
  type BankKeyLapseRescueEmailProps,
  getBankKeyLapseRescuePreheader,
  getBankKeyLapseRescueSubject,
} from "./templates/bank-key-lapse-rescue.js";
import BankKeySetupLinkEmail, {
  getBankKeySetupLinkPreheader,
  getBankKeySetupLinkSubject,
} from "./templates/bank-key-setup-link.js";
import BankKeyWaitingNudgeEmail, {
  type BankKeyWaitingNudgeEmailProps,
  getBankKeyWaitingNudgePreheader,
  getBankKeyWaitingNudgeSubject,
} from "./templates/bank-key-waiting-nudge.js";
import ImportRecoveryEmail, {
  type ImportRecoveryEmailProps,
  getImportRecoveryPreheader,
  getImportRecoverySubject,
} from "./templates/import-recovery.js";
export type { ImportRecoveryEmailProps } from "./templates/import-recovery.js";
import BankRecoveryEmail, {
  getBankRecoveryPreheader,
  getBankRecoverySubject,
} from "./templates/bank-recovery.js";
import BankSyncAlertEmail, {
  getBankSyncAlertPreheader,
  getBankSyncAlertSubject,
} from "./templates/bank-sync-alert.js";
import BudgetThresholdAlert, {
  getBudgetThresholdPreheader,
  getBudgetThresholdSubject,
} from "./templates/budget-threshold-alert.js";
import DataExportReadyEmail, {
  getDataExportReadyPreheader,
  getDataExportReadySubject,
} from "./templates/data-export-ready.js";
import EmailVerificationEmail, {
  getEmailVerificationPreheader,
  getEmailVerificationSubject,
} from "./templates/email-verification.js";
import GoalFirstPlanEmail, { COPY as planCopy, type GoalFirstPlanEmailProps } from "./templates/goal-first-plan.js";
import FirstDataEmail, {
  type FirstDataEmailProps,
  getFirstDataPreheader,
  getFirstDataSubject,
} from "./templates/first-data.js";
import FirstTransactionsNudgeEmail, {
  type FirstTransactionsNudgeEmailProps,
  getFirstTransactionsNudgePreheader,
  getFirstTransactionsNudgeSubject,
} from "./templates/first-transactions-nudge.js";
import HouseholdInviteEmail, {
  getHouseholdInvitePreheader,
  getHouseholdInviteSubject,
} from "./templates/household-invite.js";
import HouseholdInviteAcceptedEmail, {
  getHouseholdInviteAcceptedPreheader,
  getHouseholdInviteAcceptedSubject,
} from "./templates/household-invite-accepted.js";
import HouseholdMemberRemovedEmail, {
  getHouseholdMemberRemovedPreheader,
  getHouseholdMemberRemovedSubject,
} from "./templates/household-member-removed.js";
import ImportReminderEmail, {
  type ImportReminderEmailProps,
  getImportReminderPreheader,
  getImportReminderSubject,
} from "./templates/import-reminder.js";
import LastActivationNudgeEmail, {
  type LastActivationNudgeEmailProps,
  getLastActivationNudgePreheader,
  getLastActivationNudgeSubject,
} from "./templates/last-activation-nudge.js";
import PasswordResetEmail, {
  getPasswordResetPreheader,
  getPasswordResetSubject,
} from "./templates/password-reset.js";
import CreditCardDueReminderEmail, {
  getCreditCardDueReminderPreheader,
  getCreditCardDueReminderSubject,
} from "./templates/credit-card-due-reminder.js";
import InternalAlertEmail, {
  getInternalAlertPreheader,
  getInternalAlertSubject,
} from "./templates/internal-alert.js";
import WeeklyInsights, {
  getWeeklyInsightsSubject,
} from "./templates/weekly-insights.js";
import MonthlyStory, {
  getMonthlyStoryPreheader,
  getMonthlyStorySubject,
} from "./templates/monthly-story.js";
import WelcomeEmail, {
  getWelcomePreheader,
  getWelcomeSubject,
} from "./templates/welcome.js";
import LifecycleTipEmail, { lifecycleTipCopy, type LifecycleTipEmailProps } from "./templates/lifecycle-tip.js";
import QuietCheckInEmail, { COPY as checkInCopy, type QuietCheckInEmailProps } from "./templates/quiet-check-in.js";
import QuietEmail, {
  type QuietEmailProps,
  getQuietPreheader,
  getQuietSubject,
} from "./templates/quiet.js";
import SecurityAlertEmail, {
  getSecurityAlertPreheader,
  getSecurityAlertSubject,
} from "./templates/security-alert.js";
import type {
  AccountSharedEmailProps,
  ApiTokenExpiryEmailProps,
  BankKeySetupLinkEmailProps,
  BankRecoveryEmailProps,
  BankSyncAlertEmailProps,
  BudgetThresholdAlertProps,
  CreditCardDueReminderEmailProps,
  DataExportReadyEmailProps,
  EmailVerificationEmailProps,
  HouseholdInviteAcceptedEmailProps,
  HouseholdInviteEmailProps,
  HouseholdMemberRemovedEmailProps,
  InternalAlertEmailProps,
  MonthlyStoryProps,
  PasswordResetEmailProps,
  SecurityAlertEmailProps,
  WeeklyInsightsProps,
  WelcomeEmailProps,
} from "./types.js";
import { getWeeklyInsightsPreheader } from "./weekly-insights-preheader.js";
import AccountDeletedEmail, {
  getAccountDeletedPreheader,
  getAccountDeletedSubject,
} from "./templates/account-deleted.js";
import type { AccountDeletedEmailProps } from "./types.js";

export type { AccountSharedEmailProps, ApiTokenExpiryEmailProps, AppLocale, BankKeySetupLinkEmailProps, BankRecoveryEmailProps, BankSyncAlertAction, BankSyncAlertEmailProps, BankSyncAlertKind, BankSyncAlertReason, BudgetThresholdAlertProps, BudgetThresholdItem, CreditCardDueReminderEmailProps, DataExportReadyEmailProps, EmailDate, EmailVerificationEmailProps, HouseholdInviteAcceptedEmailProps, HouseholdInviteEmailProps, HouseholdMemberRemovedEmailProps, InternalAlertDetail, InternalAlertEmailProps, MonthlyStoryCategoryDelta, MonthlyStoryDataSufficientProps, MonthlyStoryInsufficientDataProps, MonthlyStoryMetric, MonthlyStoryProps, MonthlyStoryRecurringChange, PasswordResetEmailProps, TransactionalEmailLanguage, WeeklyBudgetSummary, WeeklyInsightsProps, WelcomeEmailProps } from "./types.js";
export type { ActivationNudgeEmailProps } from "./templates/activation-nudge.js";
export type { BankKeyLapseRescueEmailProps } from "./templates/bank-key-lapse-rescue.js";
export type { BankKeyWaitingNudgeEmailProps } from "./templates/bank-key-waiting-nudge.js";
export type { GoalFirstPlanEmailProps } from "./templates/goal-first-plan.js";
export type { FirstDataEmailProps } from "./templates/first-data.js";
export type { FirstTransactionsNudgeEmailProps } from "./templates/first-transactions-nudge.js";
export type { ImportReminderEmailProps } from "./templates/import-reminder.js";
export type { LastActivationNudgeEmailProps } from "./templates/last-activation-nudge.js";
export type { LifecycleTipEmailProps } from "./templates/lifecycle-tip.js";
export type { QuietCheckInEmailProps } from "./templates/quiet-check-in.js";
export type { QuietEmailProps } from "./templates/quiet.js";
export type { SecurityAlertBrowser, SecurityAlertDevice, SecurityAlertEmailProps, SecurityAlertEvent, SecurityAlertOs } from "./types.js";
export { EMAIL_CAMPAIGNS, type EmailCampaign } from "./campaign-url.js";
export { getWeeklyInsightsPreheader } from "./weekly-insights-preheader.js";
export { DEFAULT_BRAND_NAME, resolveBrandName } from "./components/Brand.js";
export type { AccountDeletedEmailProps } from "./types.js";

export interface RenderedEmail {
  subject: string;
  preheader: string;
  html: string;
  text: string;
}

const externalUrlFields = [
  "ctaUrl",
  "settingsUrl",
  "privacyUrl",
  "unsubscribeUrl",
] as const;

type ExternalUrls = Pick<BudgetThresholdAlertProps, (typeof externalUrlFields)[number]>;

/**
 * Links must be absolute web URLs. `http:` is allowed alongside `https:` so a self-hosted
 * instance on a LAN address can send working links; any other scheme (`javascript:`, `data:`,
 * relative paths) is rejected.
 */
function assertWebUrl(field: string, value: string): void {
  let url: URL;

  try {
    url = new URL(value);
  } catch {
    throw new TypeError(`${field} must be an absolute http(s) URL`);
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new TypeError(`${field} must be an absolute http(s) URL`);
  }
}

function validateExternalUrls(props: ExternalUrls): void {
  for (const field of externalUrlFields) {
    assertWebUrl(field, props[field]);
  }
}

async function renderElement(element: ReactElement): Promise<Pick<RenderedEmail, "html" | "text">> {
  const [html, text] = await Promise.all([
    render(element),
    render(element, { plainText: true }),
  ]);

  return { html, text };
}

export async function renderLifecycleTipEmail(props: LifecycleTipEmailProps): Promise<RenderedEmail> {
  for (const field of ["ctaUrl", "settingsUrl", "unsubscribeUrl"] as const) {
    assertWebUrl(field, props[field]);
  }
  const [subject, preheader] = lifecycleTipCopy(props);
  const output = await renderElement(createElement(LifecycleTipEmail, props));
  return { subject, preheader, ...output };
}

export async function renderActivationNudgeEmail(
  props: ActivationNudgeEmailProps,
): Promise<RenderedEmail> {
  for (const field of ["connectUrl", "ctaUrl", "manualUrl", "settingsUrl", "unsubscribeUrl"] as const) {
    assertWebUrl(field, props[field]);
  }
  if (props.importUrl !== undefined) assertWebUrl("importUrl", props.importUrl);
  const output = await renderElement(createElement(ActivationNudgeEmail, props));

  return { subject: getActivationNudgeSubject(props), preheader: getActivationNudgePreheader(props), ...output };
}

/** Rescue email sent when a pending Enable Banking key lapses at Day 7 with no data yet. */
export async function renderBankKeyLapseRescueEmail(
  props: BankKeyLapseRescueEmailProps,
): Promise<RenderedEmail> {
  for (const field of ["freshKeyUrl", "settingsUrl", "unsubscribeUrl"] as const) {
    assertWebUrl(field, props[field]);
  }
  if (props.importUrl !== undefined) assertWebUrl("importUrl", props.importUrl);
  const output = await renderElement(createElement(BankKeyLapseRescueEmail, props));

  return { subject: getBankKeyLapseRescueSubject(props), preheader: getBankKeyLapseRescuePreheader(props), ...output };
}

/** The activation nudge's variant for an Enable Banking key that waits for activation. */
export async function renderBankKeyWaitingNudgeEmail(
  props: BankKeyWaitingNudgeEmailProps,
): Promise<RenderedEmail> {
  for (const field of ["ctaUrl", "settingsUrl", "unsubscribeUrl"] as const) {
    assertWebUrl(field, props[field]);
  }
  if (props.importUrl !== undefined) assertWebUrl("importUrl", props.importUrl);
  const output = await renderElement(createElement(BankKeyWaitingNudgeEmail, props));

  return { subject: getBankKeyWaitingNudgeSubject(props), preheader: getBankKeyWaitingNudgePreheader(props), ...output };
}

/** The activation nudge's variant for accounts added by hand that hold no transaction yet. */
export async function renderFirstTransactionsNudgeEmail(
  props: FirstTransactionsNudgeEmailProps,
): Promise<RenderedEmail> {
  for (const field of ["addUrl", "settingsUrl", "unsubscribeUrl"] as const) {
    assertWebUrl(field, props[field]);
  }
  if (props.importUrl !== undefined) assertWebUrl("importUrl", props.importUrl);
  const output = await renderElement(createElement(FirstTransactionsNudgeEmail, props));

  return { subject: getFirstTransactionsNudgeSubject(props), preheader: getFirstTransactionsNudgePreheader(props), ...output };
}

/** The second and last activation reminder, about three days after sign-up. */
export async function renderLastActivationNudgeEmail(
  props: LastActivationNudgeEmailProps,
): Promise<RenderedEmail> {
  for (const field of ["ctaUrl", "settingsUrl", "unsubscribeUrl"] as const) {
    assertWebUrl(field, props[field]);
  }
  for (const field of ["addUrl", "connectUrl", "importUrl", "manualUrl"] as const) {
    if (props[field] !== undefined) assertWebUrl(field, props[field]);
  }
  const output = await renderElement(createElement(LastActivationNudgeEmail, props));

  return { subject: getLastActivationNudgeSubject(props), preheader: getLastActivationNudgePreheader(props), ...output };
}

/** What a person's first bank sync or import brought: counts and a start date, never an amount. */
export async function renderFirstDataEmail(
  props: FirstDataEmailProps,
): Promise<RenderedEmail> {
  for (const field of ["ctaUrl", "settingsUrl", "unsubscribeUrl"] as const) {
    assertWebUrl(field, props[field]);
  }
  if (props.transactions < 1 || props.places < 1) {
    throw new TypeError("transactions and places must be at least 1: nothing arrived, so there is nothing to say");
  }
  const output = await renderElement(createElement(FirstDataEmail, props));

  return { subject: getFirstDataSubject(props), preheader: getFirstDataPreheader(props), ...output };
}

export async function renderGoalFirstPlanEmail(props: GoalFirstPlanEmailProps): Promise<RenderedEmail> {
  for (const field of ["ctaUrl", "settingsUrl", "unsubscribeUrl"] as const) {
    assertWebUrl(field, props[field]);
  }
  const plan = planCopy[props.language][props.step];
  const output = await renderElement(createElement(GoalFirstPlanEmail, props));
  return { subject: plan.heading, preheader: plan.body, ...output };
}

export async function renderQuietCheckInEmail(props: QuietCheckInEmailProps): Promise<RenderedEmail> {
  for (const field of ["ctaUrl", "settingsUrl", "unsubscribeUrl"] as const) {
    assertWebUrl(field, props[field]);
  }
  const { subject, preheader } = checkInCopy[props.language];
  const output = await renderElement(createElement(QuietCheckInEmail, props));
  return { subject, preheader, ...output };
}

/** What is new in the accounts of someone who has not used the app for some weeks: counts, never an amount. */
export async function renderQuietEmail(
  props: QuietEmailProps,
): Promise<RenderedEmail> {
  for (const field of ["ctaUrl", "settingsUrl", "unsubscribeUrl"] as const) {
    assertWebUrl(field, props[field]);
  }
  if (props.transactions < 1 || props.accounts < 1) {
    throw new TypeError("transactions and accounts must be at least 1: with nothing new, there is nothing to say");
  }
  const output = await renderElement(createElement(QuietEmail, props));

  return { subject: getQuietSubject(props), preheader: getQuietPreheader(props), ...output };
}

/** Which accounts kept by statement imports lack the month that ended: names and links, never an amount. */
export async function renderImportReminderEmail(
  props: ImportReminderEmailProps,
): Promise<RenderedEmail> {
  for (const field of ["settingsUrl", "unsubscribeUrl"] as const) {
    assertWebUrl(field, props[field]);
  }
  if (props.accounts.length === 0) throw new TypeError("accounts must name at least one account to import into");
  for (const account of props.accounts) assertWebUrl("importUrl", account.importUrl);
  const output = await renderElement(createElement(ImportReminderEmail, props));

  return { subject: getImportReminderSubject(props), preheader: getImportReminderPreheader(props), ...output };
}

export async function renderBudgetThresholdAlert(
  props: BudgetThresholdAlertProps,
): Promise<RenderedEmail> {
  validateExternalUrls(props);
  if (props.items.length === 0) {
    throw new TypeError("items must contain at least one budget threshold item");
  }

  const subject = getBudgetThresholdSubject(props.items, props.language);
  const preheader = getBudgetThresholdPreheader(props.items, props.language);
  const output = await renderElement(createElement(BudgetThresholdAlert, props));

  return { subject, preheader, ...output };
}

export async function renderWeeklyInsights(
  props: WeeklyInsightsProps,
): Promise<RenderedEmail> {
  validateExternalUrls(props);
  const preheader = getWeeklyInsightsPreheader(props.budgetSummary, props.language, Boolean(props.topCategoryDisplay));
  const output = await renderElement(createElement(WeeklyInsights, props));

  return {
    subject: getWeeklyInsightsSubject(props.language),
    preheader,
    ...output,
  };
}

export async function renderMonthlyStory(
  props: MonthlyStoryProps,
): Promise<RenderedEmail> {
  assertWebUrl("ctaUrl", props.ctaUrl);
  assertWebUrl("settingsUrl", props.settingsUrl);
  assertWebUrl("privacyUrl", props.privacyUrl);
  assertWebUrl("unsubscribeUrl", props.unsubscribeUrl);
  const output = await renderElement(createElement(MonthlyStory, props));

  return {
    subject: getMonthlyStorySubject(props),
    preheader: getMonthlyStoryPreheader(props),
    ...output,
  };
}

export async function renderBankSyncAlertEmail(
  props: BankSyncAlertEmailProps,
): Promise<RenderedEmail> {
  assertWebUrl("reconnectUrl", props.reconnectUrl);
  assertWebUrl("settingsUrl", props.settingsUrl);
  assertWebUrl("unsubscribeUrl", props.unsubscribeUrl);
  // Subject and preheader first: they throw when the kind's date is missing.
  const subject = getBankSyncAlertSubject(props);
  const preheader = getBankSyncAlertPreheader(props);
  const output = await renderElement(createElement(BankSyncAlertEmail, props));

  return { subject, preheader, ...output };
}

export async function renderCreditCardDueReminderEmail(
  props: CreditCardDueReminderEmailProps,
): Promise<RenderedEmail> {
  assertWebUrl("statementUrl", props.statementUrl);
  assertWebUrl("settingsUrl", props.settingsUrl);
  assertWebUrl("unsubscribeUrl", props.unsubscribeUrl);
  // Subject and preheader first: they are the contract the copy-parity check reads.
  const subject = getCreditCardDueReminderSubject(props);
  const preheader = getCreditCardDueReminderPreheader(props);
  const output = await renderElement(createElement(CreditCardDueReminderEmail, props));

  return { subject, preheader, ...output };
}

export async function renderInternalAlertEmail(
  props: InternalAlertEmailProps,
): Promise<RenderedEmail> {
  const output = await renderElement(createElement(InternalAlertEmail, props));

  return {
    subject: getInternalAlertSubject(props),
    preheader: getInternalAlertPreheader(props),
    ...output,
  };
}

export async function renderWelcomeEmail(
  props: WelcomeEmailProps,
): Promise<RenderedEmail> {
  assertWebUrl("ctaUrl", props.ctaUrl);
  assertWebUrl("settingsUrl", props.settingsUrl);
  const output = await renderElement(createElement(WelcomeEmail, props));

  return { subject: getWelcomeSubject(props), preheader: getWelcomePreheader(props), ...output };
}

export async function renderAccountSharedEmail(
  props: AccountSharedEmailProps,
): Promise<RenderedEmail> {
  assertWebUrl("sharingUrl", props.sharingUrl);
  assertWebUrl("settingsUrl", props.settingsUrl);
  const output = await renderElement(createElement(AccountSharedEmail, props));

  return { subject: getAccountSharedSubject(props), preheader: getAccountSharedPreheader(props), ...output };
}

export async function renderDataExportReadyEmail(
  props: DataExportReadyEmailProps,
): Promise<RenderedEmail> {
  assertWebUrl("downloadUrl", props.downloadUrl);
  assertWebUrl("settingsUrl", props.settingsUrl);
  const output = await renderElement(createElement(DataExportReadyEmail, props));

  return { subject: getDataExportReadySubject(props), preheader: getDataExportReadyPreheader(props), ...output };
}

export async function renderImportRecoveryEmail(
  props: ImportRecoveryEmailProps,
): Promise<RenderedEmail> {
  assertWebUrl("recoveryUrl", props.recoveryUrl);
  assertWebUrl("settingsUrl", props.settingsUrl);
  assertWebUrl("unsubscribeUrl", props.unsubscribeUrl);
  const output = await renderElement(createElement(ImportRecoveryEmail, props));

  return { subject: getImportRecoverySubject(props), preheader: getImportRecoveryPreheader(props), ...output };
}

export async function renderBankRecoveryEmail(
  props: BankRecoveryEmailProps,
): Promise<RenderedEmail> {
  assertWebUrl("recoveryUrl", props.recoveryUrl);
  assertWebUrl("settingsUrl", props.settingsUrl);
  assertWebUrl("unsubscribeUrl", props.unsubscribeUrl);
  const output = await renderElement(createElement(BankRecoveryEmail, props));

  return { subject: getBankRecoverySubject(props), preheader: getBankRecoveryPreheader(props), ...output };
}

export async function renderApiTokenExpiryEmail(
  props: ApiTokenExpiryEmailProps,
): Promise<RenderedEmail> {
  assertWebUrl("settingsUrl", props.settingsUrl);
  // The preheader first: it throws when `expiresAt` is not a date.
  const preheader = getApiTokenExpiryPreheader(props);
  const output = await renderElement(createElement(ApiTokenExpiryEmail, props));

  return { subject: getApiTokenExpirySubject(props), preheader, ...output };
}

export async function renderBankKeySetupLinkEmail(
  props: BankKeySetupLinkEmailProps,
): Promise<RenderedEmail> {
  assertWebUrl("setupUrl", props.setupUrl);
  assertWebUrl("settingsUrl", props.settingsUrl);
  const output = await renderElement(createElement(BankKeySetupLinkEmail, props));

  return { subject: getBankKeySetupLinkSubject(props), preheader: getBankKeySetupLinkPreheader(props), ...output };
}

export async function renderPasswordResetEmail(
  props: PasswordResetEmailProps,
): Promise<RenderedEmail> {
  assertWebUrl("resetUrl", props.resetUrl);
  const output = await renderElement(createElement(PasswordResetEmail, props));

  return { subject: getPasswordResetSubject(props), preheader: getPasswordResetPreheader(props), ...output };
}

export async function renderEmailVerificationEmail(
  props: EmailVerificationEmailProps,
): Promise<RenderedEmail> {
  assertWebUrl("verificationUrl", props.verificationUrl);
  const output = await renderElement(createElement(EmailVerificationEmail, props));

  return { subject: getEmailVerificationSubject(props), preheader: getEmailVerificationPreheader(props), ...output };
}

export async function renderHouseholdInviteEmail(
  props: HouseholdInviteEmailProps,
): Promise<RenderedEmail> {
  assertWebUrl("acceptUrl", props.acceptUrl);
  const output = await renderElement(createElement(HouseholdInviteEmail, props));

  return { subject: getHouseholdInviteSubject(props), preheader: getHouseholdInvitePreheader(props), ...output };
}

export async function renderHouseholdInviteAcceptedEmail(
  props: HouseholdInviteAcceptedEmailProps,
): Promise<RenderedEmail> {
  assertWebUrl("accountsUrl", props.accountsUrl);
  assertWebUrl("settingsUrl", props.settingsUrl);
  const output = await renderElement(createElement(HouseholdInviteAcceptedEmail, props));

  return { subject: getHouseholdInviteAcceptedSubject(props), preheader: getHouseholdInviteAcceptedPreheader(props), ...output };
}

export async function renderHouseholdMemberRemovedEmail(
  props: HouseholdMemberRemovedEmailProps,
): Promise<RenderedEmail> {
  const output = await renderElement(createElement(HouseholdMemberRemovedEmail, props));

  return { subject: getHouseholdMemberRemovedSubject(props), preheader: getHouseholdMemberRemovedPreheader(props), ...output };
}

export async function renderSecurityAlertEmail(
  props: SecurityAlertEmailProps,
): Promise<RenderedEmail> {
  assertWebUrl("securityUrl", props.securityUrl);
  const output = await renderElement(createElement(SecurityAlertEmail, props));

  return { subject: getSecurityAlertSubject(props), preheader: getSecurityAlertPreheader(props), ...output };
}

export async function renderAccountDeletedEmail(
  props: AccountDeletedEmailProps,
): Promise<RenderedEmail> {
  const output = await renderElement(createElement(AccountDeletedEmail, props));

  return { subject: getAccountDeletedSubject(props), preheader: getAccountDeletedPreheader(props), ...output };
}
