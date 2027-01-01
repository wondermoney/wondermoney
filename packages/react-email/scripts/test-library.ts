import assert from "node:assert/strict";

import {
  renderAccountDeletedEmail,
  getWeeklyInsightsPreheader,
  renderActivationNudgeEmail,
  renderBankKeyLapseRescueEmail,
  renderBankKeyWaitingNudgeEmail,
  renderFirstDataEmail,
  renderGoalFirstPlanEmail,
  renderFirstTransactionsNudgeEmail,
  renderImportReminderEmail,
  renderLastActivationNudgeEmail,
  renderQuietEmail,
  renderApiTokenExpiryEmail,
  renderBankKeySetupLinkEmail,
  renderBankRecoveryEmail,
  renderBankSyncAlertEmail,
  renderBudgetThresholdAlert,
  renderCreditCardDueReminderEmail,
  renderAccountSharedEmail,
  renderDataExportReadyEmail,
  renderEmailVerificationEmail,
  renderHouseholdInviteAcceptedEmail,
  renderHouseholdInviteEmail,
  renderHouseholdMemberRemovedEmail,
  renderInternalAlertEmail,
  renderMonthlyStory,
  renderPasswordResetEmail,
  renderWeeklyInsights,
  renderWelcomeEmail,
  type BudgetThresholdAlertProps,
  type BudgetThresholdItem,
  type MonthlyStoryDataSufficientProps,
  type MonthlyStoryInsufficientDataProps,
  type WeeklyInsightsProps,
  type EmailCampaign,
  renderSecurityAlertEmail,
} from "../src/index";
import { EMAIL_LANGUAGES } from "../src/types";

/** An optional email's link as its HTML carries it: the link, its own query kept, with the campaign. */
const marked = (url: string, campaign: EmailCampaign) =>
  `href="${url}${url.includes("?") ? "&amp;" : "?"}utm_source=wondermoney&amp;utm_medium=email&amp;utm_campaign=${campaign}"`;

const urls = {
  ctaUrl: "https://app.wonder.money/pt/budgets?source=custom",
  settingsUrl: "https://app.wonder.money/pt/settings?tab=notifications",
  privacyUrl: "https://docs.wonder.money/pt/about/privacy-policy",
  unsubscribeUrl: "https://app.wonder.money/pt/email/unsubscribe/CUSTOM_TOKEN",
};

function budgetItem(state: BudgetThresholdItem["state"]): BudgetThresholdItem {
  const common = {
    budgetName: "Orçamento de teste único",
    categoryName: "Categoria de teste única",
    formattedPercentageUsed: state === "near" ? "81%" : state === "at_limit" ? "100%" : "108%",
    formattedSpent: "€81,23",
    formattedBudgeted: "€100,00",
    formattedRemainingOrOver: "€18,77",
  };

  return state === "near"
    ? { ...common, state, threshold: 80 }
    : { ...common, state, threshold: 100 };
}

function budgetProps(items: BudgetThresholdItem[]): BudgetThresholdAlertProps {
  return {
    firstName: "NomeCustomExclusivo",
    periodLabel: "período customizado exclusivo",
    items,
    ...urls,
  };
}

const subjectCases = [
  ["over", "Há categorias acima do valor planeado"],
  ["at_limit", "Há categorias que atingiram o valor definido"],
  ["near", "Há categorias perto do valor definido"],
] as const;

for (const [state, expectedSubject] of subjectCases) {
  const rendered = await renderBudgetThresholdAlert(budgetProps([budgetItem(state)]));
  assert.equal(rendered.subject, expectedSubject);
  assert.ok(rendered.preheader.trim());
  assert.ok(rendered.html.trim());
  assert.ok(rendered.text.trim());
}

const budgetRendered = await renderBudgetThresholdAlert(budgetProps([budgetItem("over")]));
assert.match(budgetRendered.html, /utm_source=wondermoney/);
assert.match(budgetRendered.html, /next=%2Fpt%2Fbudgets/);
for (const url of [urls.settingsUrl, urls.privacyUrl, urls.unsubscribeUrl]) {
  assert.ok(budgetRendered.html.includes(url.replaceAll("&", "&amp;")));
}

const allCrossings = [
  budgetItem("near"),
  { ...budgetItem("near"), categoryName: "Quarta categoria reservada" },
  budgetItem("at_limit"),
  budgetItem("over"),
];
const allCrossingsRendered = await renderBudgetThresholdAlert(budgetProps(allCrossings));
for (const item of allCrossings) {
  assert.ok(allCrossingsRendered.html.includes(item.categoryName));
}
assert.ok(!allCrossingsRendered.html.includes("no resumo completo"));
for (const previewValue of ["Marta", "Groceries", "July 2026", "EXAMPLE"]) {
  assert.ok(!budgetRendered.html.includes(previewValue), `preview value leaked: ${previewValue}`);
  assert.ok(!budgetRendered.text.includes(previewValue), `preview value leaked in text: ${previewValue}`);
}

const weeklyProps: WeeklyInsightsProps = {
  firstName: "NomeSemanalCustomExclusivo",
  week: { start: "2026-07-05T23:00:00.000Z", end: "2026-07-12T23:00:00.000Z", timeZone: "Europe/Lisbon" },
  formattedTotalSpending: "€12,34",
  topCategoryDisplay: "Grupo único · Categoria única",
  formattedTopCategoryAmount: "€9,87",
  ...urls,
  ctaUrl: "https://app.wonder.money/pt",
};
const weeklyRendered = await renderWeeklyInsights(weeklyProps);
assert.ok(weeklyRendered.subject.trim());
assert.ok(weeklyRendered.preheader.trim());
assert.ok(weeklyRendered.html.trim());
assert.ok(weeklyRendered.text.trim());
assert.match(weeklyRendered.html, /next=%2Fpt/);
assert.equal(
  weeklyRendered.preheader,
  "Gastos e categoria principal da semana completa.",
);
assert.equal(weeklyRendered.preheader, getWeeklyInsightsPreheader(undefined));
const weeklyWithBudget = await renderWeeklyInsights({
  ...weeklyProps,
  budgetSummary: { status: "near", nearCount: 1 },
});
assert.equal(
  weeklyWithBudget.preheader,
  "Gastos, categoria principal e estado dos orçamentos da semana completa.",
);
assert.equal(
  weeklyWithBudget.preheader,
  getWeeklyInsightsPreheader({ status: "near" }),
);
// A week whose spending has no category: no top category row, and an inbox preview that promises none.
for (const language of EMAIL_LANGUAGES) {
  for (const budgetSummary of [undefined, { status: "near" as const }]) {
    const named = await renderWeeklyInsights({ ...weeklyProps, language, budgetSummary });
    const uncategorized = await renderWeeklyInsights({ ...weeklyProps, language, budgetSummary, topCategoryDisplay: undefined, formattedTopCategoryAmount: undefined });
    assert.notEqual(uncategorized.preheader, named.preheader);
    assert.doesNotMatch(uncategorized.preheader, /cat[eé]gor/i);
    // With no category and no budget to show, the body mentions neither; the footer never does.
    if (!budgetSummary) assert.doesNotMatch(uncategorized.text, /cat[eé]gor|budget|orçament|presupuest/i);
    assert.ok(uncategorized.html.includes(uncategorized.preheader));
    assert.ok(uncategorized.text.includes(weeklyProps.formattedTotalSpending));
    assert.ok(named.text.includes("€9,87"));
    assert.ok(!uncategorized.text.includes("€9,87"));
  }
}
for (const url of [weeklyProps.settingsUrl, weeklyProps.privacyUrl, weeklyProps.unsubscribeUrl]) {
  assert.ok(weeklyRendered.html.includes(url.replaceAll("&", "&amp;")));
}
for (const previewValue of ["Marta", "€436.80", "EXAMPLE"]) {
  assert.ok(!weeklyRendered.html.includes(previewValue), `weekly preview value leaked: ${previewValue}`);
  assert.ok(!weeklyRendered.text.includes(previewValue), `weekly preview value leaked in text: ${previewValue}`);
}

const monthlyStoryUrls = {
  ctaUrl: "https://app.wonder.money/pt/reports",
  settingsUrl: "https://app.wonder.money/pt/settings?tab=notifications",
  privacyUrl: "https://docs.wonder.money/pt/about/privacy-policy",
  unsubscribeUrl: "https://app.wonder.money/pt/email/unsubscribe/CUSTOM_TOKEN",
};

const monthlyStorySufficientProps: MonthlyStoryDataSufficientProps = {
  status: "sufficient",
  language: "pt",
  firstName: "NomeMensalCustomExclusivo",
  monthLabel: "mês customizado exclusivo",
  narrativeSentences: ["Frase narrativa mensal customizada exclusiva."],
  // pt-PT formatting: '.' is the thousands separator, ',' is the decimal — one
  // value under €1000 and one at/above €1000, to catch locale-blind parsing.
  formattedIncomeBaseline: "1.200,00 €",
  formattedIncomeSubject: "800,00 €",
  formattedSpendingBaseline: "600,00 €",
  formattedSpendingSubject: "900,00 €",
  categoryDeltas: [
    { categoryName: "Categoria mensal exclusiva", direction: "increase", formattedBaselineAmount: "80,00 €", formattedSubjectAmount: "310,00 €", formattedDelta: "+230,00 €" },
  ],
  recurringChanges: [
    { displayName: "Serviço mensal exclusivo", kind: "changed", formattedPreviousAmount: "12,99 €", formattedNewAmount: "14,99 €" },
  ],
  budgetPressure: "near",
  savingsRateMetric: { formattedValue: "19%", formattedBaseline: "28%", tone: "negative" },
  netWorthMetric: { formattedValue: "+1.240 €", tone: "positive" },
  ...monthlyStoryUrls,
};

const monthlyStoryRendered = await renderMonthlyStory(monthlyStorySufficientProps);
assert.ok(monthlyStoryRendered.subject.trim());
assert.ok(monthlyStoryRendered.preheader.trim());
assert.ok(monthlyStoryRendered.html.trim());
assert.ok(monthlyStoryRendered.text.trim());
assert.match(monthlyStoryRendered.html, /utm_source=wondermoney/);
assert.match(monthlyStoryRendered.html, /next=%2Fpt%2Freports/);
assert.ok(
  monthlyStoryRendered.text.includes("Perto do orçamento") && monthlyStoryRendered.text.includes("Estás perto dos limites do orçamento este mês."),
  "monthly-story budget pressure panel missing",
);
assert.ok(
  !(await renderMonthlyStory({ ...monthlyStorySufficientProps, budgetPressure: undefined })).text.includes("Pressão no orçamento"),
  "monthly-story must leave the budget pressure panel out when nothing needs flagging",
);
for (const url of [monthlyStoryUrls.settingsUrl, monthlyStoryUrls.privacyUrl, monthlyStoryUrls.unsubscribeUrl]) {
  assert.ok(monthlyStoryRendered.html.includes(url.replaceAll("&", "&amp;")));
}

// pt-PT uses '.' as the thousands separator and ',' as the decimal separator
// (e.g. formatMoney renders "1.200,00 €"). A locale-blind digit strip would
// mis-parse that as 1.2, zeroing/inverting the comparison-bar widths whenever
// one side of the bar crosses €1000. Assert
// the actual rendered bar widths are proportional to the real amounts — baseline
// (1.200,00 €) must be the full bar (100%) and subject (800,00 €) must be ~67%
// (800 / 1200), never the reverse.
function comparisonBarWidths(html: string, backgroundColor: string): number[] {
  return [...html.matchAll(new RegExp(`width="(\\d+)%" style="background-color:${backgroundColor}[^"]*"`, "g"))].map((match) => Number(match[1]));
}

const ptIncomeBaselineWidths = comparisonBarWidths(monthlyStoryRendered.html, "#efecf8");
const ptIncomeSubjectWidths = comparisonBarWidths(monthlyStoryRendered.html, "#6044b5");
assert.equal(ptIncomeBaselineWidths[0], 100, "pt-PT income baseline bar width should be 100% (it is the larger value)");
assert.equal(ptIncomeSubjectWidths[0], 67, "pt-PT income subject bar width should be ~67% (800/1200), not inverted or zeroed");

// Same check in English formatting (comma thousands, dot decimal) to confirm the
// locale-aware fix didn't regress the language that already parsed correctly.
const monthlyStoryEnRendered = await renderMonthlyStory({
  ...monthlyStorySufficientProps,
  language: "en",
  formattedIncomeBaseline: "$1,200.00",
  formattedIncomeSubject: "$800.00",
});
const enIncomeBaselineWidths = comparisonBarWidths(monthlyStoryEnRendered.html, "#efecf8");
const enIncomeSubjectWidths = comparisonBarWidths(monthlyStoryEnRendered.html, "#6044b5");
assert.equal(enIncomeBaselineWidths[0], 100, "en income baseline bar width should be 100%");
assert.equal(enIncomeSubjectWidths[0], 67, "en income subject bar width should be ~67% (800/1200)");

const monthlyStoryInsufficientProps: MonthlyStoryInsufficientDataProps = {
  status: "insufficient",
  language: "pt",
  firstName: "NomeMensalCustomExclusivo",
  monthLabel: "mês customizado exclusivo",
  monthsAvailable: 1,
  monthsNeeded: 2,
  reason: "insufficient_history",
  ...monthlyStoryUrls,
};
const monthlyStoryInsufficientRendered = await renderMonthlyStory(monthlyStoryInsufficientProps);
assert.ok(monthlyStoryInsufficientRendered.subject.trim());
assert.ok(monthlyStoryInsufficientRendered.html.trim());
assert.ok(monthlyStoryInsufficientRendered.text.trim());
assert.match(monthlyStoryInsufficientRendered.preheader, /2/);

const firstMonthRendered = await renderMonthlyStory({
  ...monthlyStoryInsufficientProps,
  month: { formattedIncome: "1200,00 €", formattedSpending: "830,00 €", topCategories: [{ categoryName: "CategoriaExclusiva", formattedAmount: "312,40 €" }] },
});
for (const fragment of ["1200,00 €", "830,00 €", "CategoriaExclusiva", "312,40 €"]) assert.ok(firstMonthRendered.text.includes(fragment), `first monthly story missing: ${fragment}`);
assert.ok(firstMonthRendered.subject.includes(monthlyStoryInsufficientProps.monthLabel), "the first monthly story's subject names the month");
assert.ok(!firstMonthRendered.text.includes("vs. habitual"), "the first monthly story must not label its figures as compared");

for (const previewValue of ["Marta", "July 2026", "EXAMPLE"]) {
  assert.ok(!monthlyStoryRendered.html.includes(previewValue), `monthly-story preview value leaked: ${previewValue}`);
  assert.ok(!monthlyStoryRendered.text.includes(previewValue), `monthly-story preview value leaked in text: ${previewValue}`);
}

await assert.rejects(
  renderBudgetThresholdAlert(budgetProps([])),
  /at least one budget threshold item/,
);

for (const invalidUrl of ["/pt/budgets", "ftp://app.wonder.money/pt/budgets", "javascript:alert(1)"]) {
  for (const field of ["ctaUrl", "settingsUrl", "privacyUrl", "unsubscribeUrl"] as const) {
    await assert.rejects(
      renderBudgetThresholdAlert({ ...budgetProps([budgetItem("near")]), [field]: invalidUrl }),
      new RegExp(`${field} must be an absolute http\\(s\\) URL`),
    );
    await assert.rejects(
      renderWeeklyInsights({ ...weeklyProps, [field]: invalidUrl }),
      new RegExp(`${field} must be an absolute http\\(s\\) URL`),
    );
    await assert.rejects(
      renderMonthlyStory({ ...monthlyStorySufficientProps, [field]: invalidUrl }),
      new RegExp(`${field} must be an absolute http\\(s\\) URL`),
    );
  }
}

// Internal alerts (team inbox): the template writes the subject, title and labels from the facts,
// renders every detail, and carries no tracking or unsubscribe.
{
  const deleted = await renderInternalAlertEmail({ kind: "account_deleted", appuserKey: 123, userEmail: "user@example.com", deletedAt: new Date("2026-07-07T12:00:00.000Z") });
  assert.equal(deleted.subject, "WonderMoney - Account deleted");
  assert.ok(deleted.text.includes("user@example.com") && deleted.text.includes("123") && deleted.text.includes("2026-07-07T12:00:00.000Z"), "account-deleted details missing");
  const support = await renderInternalAlertEmail({ kind: "support_request", name: "Ada", email: "ada@example.com", message: "Line one\nLine <two>", brandName: "Casa Finance" });
  assert.equal(support.subject, "Casa Finance - Support");
  assert.equal(support.preheader, "Line one\nLine <two>");
  assert.ok(support.html.includes("Line &lt;two&gt;") && !support.html.includes("Line <two>"), "a support message must arrive as text");
  assert.ok(support.text.includes("Casa Finance · Internal notice") && !/Wonder\.?money|Radix Catch/i.test(support.text), "an internal alert names the instance, not the hosted service");
  assert.ok(deleted.text.includes("WonderMoney · Internal notice"), "the hosted instance keeps its name on internal alerts");
  const feedback = await renderInternalAlertEmail({ kind: "feedback", feedbackType: "feature_request", email: "ada@example.com", message: "An idea", page: "/en/home" });
  assert.equal(feedback.subject, "WonderMoney - Feedback (Feature request)");
  assert.ok(feedback.text.includes("/en/home") && !feedback.text.includes("Name"), "feedback rows must follow the facts given");
  const signup = await renderInternalAlertEmail({ kind: "user_signup", userEmail: "new@example.com" });
  assert.equal(signup.subject, "WonderMoney - INTERNAL User Signup");
  assert.equal((await renderInternalAlertEmail({ kind: "user_signup", userEmail: "new@example.com", accountLanguage: "pt" })).subject, "WonderMoney - INTERNAL Registo de Utilizador");
  for (const alert of [deleted, support, feedback, signup]) {
    assert.ok(!/utm_|unsubscribe/i.test(alert.html), "internal alert must not carry marketing/unsubscribe");
    assert.ok(alert.text.trim() && alert.preheader.trim());
  }
}

// Account and lifecycle notices: each language has its own subject and copy, the button and the
// footer links are the ones passed, and only the bank recovery, the optional one, names a campaign.
const unsubscribeUrl = "https://api.wonder.money/v1/marketing/email-opt-out?token=NUDGE";
{
  const subjects = new Set<string>();
  for (const [language, greeting] of [["en", "Hi Ada,"], ["pt", "Olá Ada,"], ["es", "Hola Ada,"], ["it", "Ciao Ada,"], ["fr", "Bonjour Ada,"], ["de", "Guten Tag Ada,"]] as const) {
    const welcome = await renderWelcomeEmail({ language, firstName: "Ada", ctaUrl: `https://app.wonder.money/${language}/accounts`, settingsUrl: `https://app.wonder.money/${language}/settings` });
    const replying = await renderWelcomeEmail({ language, firstName: "Ada", ctaUrl: `https://app.wonder.money/${language}/accounts`, settingsUrl: `https://app.wonder.money/${language}/settings`, replyEnabled: true });
    const exportReady = await renderDataExportReadyEmail({ language, firstName: "Ada", downloadUrl: `https://app.wonder.money/${language}/settings?tab=privacy`, settingsUrl: `https://app.wonder.money/${language}/settings?tab=privacy` });
    const recovery = await renderBankRecoveryEmail({ language, bankName: "Banco Exemplo", recoveryUrl: `https://app.wonder.money/${language}/accounts`, settingsUrl: `https://app.wonder.money/${language}/settings?tab=notifications`, unsubscribeUrl });
    const recoveryReplying = await renderBankRecoveryEmail({ language, bankName: "Banco Exemplo", recoveryUrl: `https://app.wonder.money/${language}/accounts`, settingsUrl: `https://app.wonder.money/${language}/settings?tab=notifications`, unsubscribeUrl, replyEnabled: true });
    const token = await renderApiTokenExpiryEmail({ language, firstName: "Ada", tokenName: "Sheet <x>", expiresAt: "2026-11-20T23:30:00.000Z", settingsUrl: `https://app.wonder.money/${language}/settings?tab=api-tokens` });
    const setupLink = await renderBankKeySetupLinkEmail({ language, firstName: "Ada", setupUrl: `https://app.wonder.money/${language}/?bankKeyStep=sign_in`, settingsUrl: `https://app.wonder.money/${language}/settings` });
    const shared = await renderAccountSharedEmail({ language, firstName: "Ada", memberName: "Rui <b>", accountName: "Joint & co", sharingUrl: `https://app.wonder.money/${language}/accounts?edit=7`, settingsUrl: `https://app.wonder.money/${language}/settings` });
    for (const [name, email] of [["welcome", welcome], ["data-export-ready", exportReady], ["bank-recovery", recovery], ["api-token-expiry", token], ["bank-key-setup-link", setupLink], ["account-shared", shared]] as const) {
      assert.ok(new RegExp(`<html[^>]*lang="${language}"`).test(email.html), `${name} must declare ${language}`);
      assert.ok(email.html.includes(`app.wonder.money/${language}/`), `${name} button must open /${language}`);
      if (name === "bank-recovery") assert.ok(email.html.includes(marked(`https://app.wonder.money/${language}/accounts`, "bank_recovery")), `bank-recovery must name its campaign in ${language}`);
      else assert.ok(!/utm_/i.test(email.html), `${name} must not carry campaign tracking`);
      subjects.add(email.subject);
    }
    for (const [name, email] of [["welcome", welcome], ["data-export-ready", exportReady], ["api-token-expiry", token], ["bank-key-setup-link", setupLink], ["account-shared", shared]] as const) {
      assert.ok(email.text.includes(greeting), `${name} greeting missing for ${language}`);
    }
    // Account mail never offers an unsubscribe; the bank recovery nudge (a notification) does, for its own kind.
    for (const [name, email] of [["welcome", welcome], ["data-export-ready", exportReady], ["api-token-expiry", token], ["bank-key-setup-link", setupLink], ["account-shared", shared]] as const) {
      assert.ok(!email.html.includes("email-opt-out"), `${name} is account mail: no unsubscribe link in ${language}`);
      assert.ok(email.html.includes(`app.wonder.money/${language}/settings`), `${name} must link the settings in ${language}`);
    }
    // Names come from people: escaped in the body, never markup.
    assert.ok(!shared.html.includes("Rui <b>") && shared.html.includes("Rui &lt;b&gt;"), `account-shared must escape the member's name in ${language}`);
    assert.ok(shared.html.includes("accounts?edit=7"), `account-shared button must open the account's sharing in ${language}`);
    const unnamed = await renderAccountSharedEmail({ language, accountName: "Joint", sharingUrl: `https://app.wonder.money/${language}/accounts?edit=7`, settingsUrl: `https://app.wonder.money/${language}/settings` });
    assert.ok(!/undefined|@/.test(unnamed.subject), `account-shared without a member name must use its neutral phrase in ${language}`);
    assert.ok(recovery.html.includes(unsubscribeUrl), `bank-recovery must carry its unsubscribe link in ${language}`);
    assert.ok(recovery.html.includes("tab=notifications"), `bank-recovery must link the notification settings in ${language}`);
    assert.equal(recovery.text.length < recoveryReplying.text.length, true, `bank-recovery offers help by reply only when replies are read (${language})`);
    assert.equal(recovery.preheader, recoveryReplying.preheader, `bank-recovery preheader does not depend on replies (${language})`);
    assert.equal(welcome.text.split("\n\n").length + 1, replying.text.split("\n\n").length, `welcome adds exactly the reply paragraph when replies are read (${language})`);
    // An account that joined a household is told whose, gets no first-account steps, and its button opens the app.
    const joined = await renderWelcomeEmail({ language, firstName: "Ada", householdOwnerName: "Grace", ctaUrl: `https://app.wonder.money/${language}`, settingsUrl: `https://app.wonder.money/${language}/settings` });
    assert.ok(joined.text.includes("Grace") && joined.preheader.includes("Grace"), `welcome names the household owner for a joiner (${language})`);
    assert.ok(!welcome.text.includes("Grace"), `welcome names no household for a new household's owner (${language})`);
    assert.equal(joined.subject, welcome.subject, `a joiner's welcome keeps the welcome subject (${language})`);
    assert.ok(joined.text.length < welcome.text.length, `a joiner's welcome has no first-account steps (${language})`);
    assert.ok(joined.html.includes(`href="https://app.wonder.money/${language}"`), `a joiner's welcome button opens the app (${language})`);
    assert.ok(recovery.text.includes("Banco Exemplo"), `bank-recovery must name the bank in ${language}`);
    assert.ok(token.text.includes("Sheet <x>") && !token.html.includes("Sheet <x>"), `api-token-expiry must print the token name as text in ${language}`);

  }
  assert.equal(subjects.size, 6 * EMAIL_LANGUAGES.length, "each notice and language needs its own subject");

  // The token's expiry is the calendar day in UTC, written in the email's language.
  const english = await renderApiTokenExpiryEmail({ language: "en", tokenName: "t", expiresAt: new Date("2026-11-20T23:30:00.000Z"), settingsUrl: "https://a.test/" });
  assert.ok(english.text.includes("20 November 2026") && english.preheader.includes("20 November 2026"), "api-token-expiry must state the date in English");
  const portuguese = await renderApiTokenExpiryEmail({ language: "pt", tokenName: "t", expiresAt: "2026-11-20T23:30:00.000Z", settingsUrl: "https://a.test/" });
  assert.ok(portuguese.text.includes("20 de novembro de 2026"), "api-token-expiry must state the date in Portuguese");
  await assert.rejects(renderApiTokenExpiryEmail({ language: "en", tokenName: "t", expiresAt: "soon", settingsUrl: "https://a.test/" }), /must be a valid date/);

  // Without a bank name the recovery email still reads.
  const noBank = await renderBankRecoveryEmail({ language: "en", recoveryUrl: "https://a.test/", settingsUrl: "https://a.test/settings", unsubscribeUrl });
  assert.ok(noBank.text.includes("Your bank is connected\n"), "bank-recovery must read without a bank name");

  for (const render of [
    () => renderWelcomeEmail({ language: "en", ctaUrl: "javascript:alert(1)", settingsUrl: "https://a.test/" }),
    () => renderWelcomeEmail({ language: "en", ctaUrl: "https://a.test/", settingsUrl: "/settings" }),
    () => renderDataExportReadyEmail({ language: "en", downloadUrl: "data:text/html,x", settingsUrl: "https://a.test/" }),
    () => renderBankRecoveryEmail({ language: "en", recoveryUrl: "ftp://a.test/", settingsUrl: "https://a.test/settings", unsubscribeUrl }),
    () => renderApiTokenExpiryEmail({ language: "en", tokenName: "t", expiresAt: new Date(), settingsUrl: "/settings" }),
    () => renderBankKeySetupLinkEmail({ language: "en", setupUrl: "/en?bankKeyStep=sign_in", settingsUrl: "https://a.test/" }),
  ]) {
    await assert.rejects(render(), /must be an absolute http\(s\) URL/);
  }
}

// The activation nudge: in every language its own subject, a link for each way to add the first
// account (the import one only when the server can import), the reply sentence only when replies
// are read, and the unsubscribe for its own kind beside the notification settings.
{
  const subjects = new Set<string>();
  for (const [language, greeting] of [["en", "Hi Ada,"], ["pt", "Olá Ada,"], ["es", "Hola Ada,"], ["it", "Ciao Ada,"], ["fr", "Bonjour Ada,"], ["de", "Guten Tag Ada,"]] as const) {
    const app = `https://app.wonder.money/${language}`;
    const props = {
      language, firstName: "Ada", ctaUrl: app, connectUrl: `${app}?start=connect`, importUrl: `${app}?start=import`, manualUrl: `${app}?start=manual`,
      settingsUrl: `${app}/settings?tab=notifications`, unsubscribeUrl,
    };
    const nudge = await renderActivationNudgeEmail(props);
    const replying = await renderActivationNudgeEmail({ ...props, replyEnabled: true });
    const { importUrl: _importUrl, ...withoutImport } = props;
    const noImport = await renderActivationNudgeEmail(withoutImport);
    subjects.add(nudge.subject);
    assert.ok(new RegExp(`<html[^>]*lang="${language}"`).test(nudge.html), `activation-nudge must declare ${language}`);
    assert.ok(nudge.text.includes(greeting), `activation-nudge greeting missing for ${language}`);
    for (const start of ["connect", "import", "manual"]) {
      assert.ok(nudge.html.includes(marked(`${app}?start=${start}`, "activation_first_account")), `activation-nudge must link ${start} in ${language}`);
    }
    assert.ok(nudge.html.includes(marked(app, "activation_first_account")), `activation-nudge button must open the app in ${language}`);
    assert.ok(!noImport.html.includes("start=import") && noImport.html.includes("start=manual"), `activation-nudge drops only the import step without imports (${language})`);
    assert.ok(nudge.html.includes(unsubscribeUrl) && nudge.html.includes("tab=notifications"), `activation-nudge must carry its unsubscribe and settings links in ${language}`);
    assert.ok(nudge.text.length < replying.text.length, `activation-nudge invites a reply only when replies are read (${language})`);
  }
  assert.equal(subjects.size, EMAIL_LANGUAGES.length, "activation-nudge needs its own subject in each language");
  await assert.rejects(
    renderActivationNudgeEmail({ language: "en", ctaUrl: "https://a.test/", connectUrl: "https://a.test/", importUrl: "javascript:alert(1)", manualUrl: "https://a.test/", settingsUrl: "https://a.test/", unsubscribeUrl }),
    /must be an absolute http\(s\) URL/,
  );
}

// The bank key lapse rescue email: in every language its own subject, leads with importing a
// statement when file storage is available (with starting a fresh key as secondary option), or
// leads with starting a fresh key when import is unavailable, never carries amounts, and links
// the GROWTH unsubscribe beside the notification settings.
{
  const subjects = new Set<string>();
  for (const [language, greeting] of [["en", "Hi Ada,"], ["pt", "Olá Ada,"], ["es", "Hola Ada,"], ["it", "Ciao Ada,"], ["fr", "Bonjour Ada,"], ["de", "Guten Tag Ada,"]] as const) {
    const app = `https://app.wonder.money/${language}`;
    const importUrl = `${app}?start=import`;
    const freshKeyUrl = `${app}?bankKeyStep=create_application`;
    const shared = { language, firstName: "Ada", freshKeyUrl, settingsUrl: `${app}/settings?tab=notifications`, unsubscribeUrl };
    const withImport = await renderBankKeyLapseRescueEmail({ ...shared, importUrl });
    const noImport = await renderBankKeyLapseRescueEmail(shared);
    const replying = await renderBankKeyLapseRescueEmail({ ...shared, importUrl, replyEnabled: true });
    subjects.add(withImport.subject);
    assert.ok(new RegExp(`<html[^>]*lang="${language}"`).test(withImport.html), `bank-key-lapse-rescue must declare ${language}`);
    assert.ok(withImport.text.includes(greeting), `bank-key-lapse-rescue greeting missing for ${language}`);
    const first = withImport.html.match(/href="[^"]*utm_[^"]*"/)?.[0];
    assert.equal(first, marked(importUrl, "bank_key_lapse_rescue"), `bank-key-lapse-rescue must lead with import in ${language}`);
    assert.equal(withImport.html.split(marked(importUrl, "bank_key_lapse_rescue")).length - 1, 2, `bank-key-lapse-rescue button must open import in ${language}`);
    assert.equal(withImport.html.split(marked(freshKeyUrl, "bank_key_lapse_rescue")).length - 1, 1, `bank-key-lapse-rescue must offer fresh key as secondary option in ${language}`);
    assert.ok(!noImport.html.includes("start=import"), `bank-key-lapse-rescue omits import when unavailable in ${language}`);
    assert.equal(noImport.html.split(marked(freshKeyUrl, "bank_key_lapse_rescue")).length - 1, 1, `bank-key-lapse-rescue button opens fresh key without import in ${language}`);
    assert.ok(withImport.html.includes(unsubscribeUrl) && withImport.html.includes("tab=notifications"), `bank-key-lapse-rescue must carry its unsubscribe and settings links in ${language}`);
    assert.ok(withImport.text.length < replying.text.length, `bank-key-lapse-rescue invites a reply only when replies are read (${language})`);
    assert.ok(!/[€$£]/.test(withImport.text + noImport.text), `bank-key-lapse-rescue must not carry an amount (${language})`);
  }
  assert.equal(subjects.size, EMAIL_LANGUAGES.length, "bank-key-lapse-rescue needs its own subject in each language");
  await assert.rejects(
    renderBankKeyLapseRescueEmail({ language: "en", freshKeyUrl: "javascript:alert(1)", settingsUrl: "https://a.test/", unsubscribeUrl }),
    /must be an absolute http\(s\) URL/,
  );
  await assert.rejects(
    renderBankKeyLapseRescueEmail({ language: "en", freshKeyUrl: "https://a.test/", importUrl: "javascript:alert(1)", settingsUrl: "https://a.test/", unsubscribeUrl }),
    /must be an absolute http\(s\) URL/,
  );
}

// The activation nudge for a waiting bank key: in every language its own subject, the button to the
// setup's activate step, the day the key lapses in the reader's language, the reply sentence only
// when replies are read, and the unsubscribe for tips to get started beside the notification settings.
{
  const subjects = new Set<string>();
  const lapseDays = { en: "22 December 2026", pt: "22 de dezembro de 2026", es: "22 de diciembre de 2026", it: "22 dicembre 2026", fr: "22 décembre 2026", de: "22. Dezember 2026" } as const;
  for (const [language, greeting] of [["en", "Hi Ada,"], ["pt", "Olá Ada,"], ["es", "Hola Ada,"], ["it", "Ciao Ada,"], ["fr", "Bonjour Ada,"], ["de", "Guten Tag Ada,"]] as const) {
    const app = `https://app.wonder.money/${language}`;
    const props = { language, firstName: "Ada", ctaUrl: `${app}?bankKeyStep=resume`, keyExpiresAt: "2026-12-22T09:30:00.000Z", settingsUrl: `${app}/settings?tab=notifications`, unsubscribeUrl };
    const nudge = await renderBankKeyWaitingNudgeEmail(props);
    const replying = await renderBankKeyWaitingNudgeEmail({ ...props, replyEnabled: true });
    const withImport = await renderBankKeyWaitingNudgeEmail({ ...props, importUrl: `${app}?start=import` });
    assert.ok(!nudge.html.includes("start=import"), `bank-key-waiting-nudge offers no import without imports (${language})`);
    assert.equal(withImport.html.split(marked(`${app}?start=import`, "activation_bank_key_waiting")).length - 1, 1, `bank-key-waiting-nudge must link the import once in ${language}`);
    assert.ok(withImport.html.indexOf("bankKeyStep=resume") < withImport.html.indexOf("start=import"), `the setup comes before the import in ${language}`);
    subjects.add(nudge.subject);
    assert.ok(new RegExp(`<html[^>]*lang="${language}"`).test(nudge.html), `bank-key-waiting-nudge must declare ${language}`);
    assert.ok(nudge.text.includes(greeting), `bank-key-waiting-nudge greeting missing for ${language}`);
    assert.ok(nudge.html.includes(marked(`${app}?bankKeyStep=resume`, "activation_bank_key_waiting")), `bank-key-waiting-nudge button must open the setup where they left off in ${language}`);
    assert.ok(nudge.text.includes(lapseDays[language]), `bank-key-waiting-nudge must say when the key lapses in ${language}`);
    assert.ok(!nudge.html.includes("start=manual"), `bank-key-waiting-nudge speaks only of the waiting key (${language})`);
    assert.ok(nudge.html.includes(unsubscribeUrl) && nudge.html.includes("tab=notifications"), `bank-key-waiting-nudge must carry its unsubscribe and settings links in ${language}`);
    assert.ok(nudge.text.length < replying.text.length, `bank-key-waiting-nudge invites a reply only when replies are read (${language})`);
  }
  assert.equal(subjects.size, EMAIL_LANGUAGES.length, "bank-key-waiting-nudge needs its own subject in each language");
  await assert.rejects(
    renderBankKeyWaitingNudgeEmail({ language: "en", ctaUrl: "javascript:alert(1)", keyExpiresAt: new Date(), settingsUrl: "https://a.test/", unsubscribeUrl }),
    /must be an absolute http\(s\) URL/,
  );
  await assert.rejects(
    renderBankKeyWaitingNudgeEmail({ language: "en", ctaUrl: "https://a.test/", importUrl: "javascript:alert(1)", keyExpiresAt: new Date(), settingsUrl: "https://a.test/", unsubscribeUrl }),
    /must be an absolute http\(s\) URL/,
  );
}

// The activation nudge for accounts that are still empty: in every language its own subject, the
// import and add steps on the account's page (the import only when the server imports files), the
// button to add a transaction, the reply sentence only when replies are read, and the unsubscribe for tips
// to get started beside the notification settings.
{
  const subjects = new Set<string>();
  for (const [language, greeting] of [["en", "Hi Ada,"], ["pt", "Olá Ada,"], ["es", "Hola Ada,"], ["it", "Ciao Ada,"], ["fr", "Bonjour Ada,"], ["de", "Guten Tag Ada,"]] as const) {
    const account = `https://app.wonder.money/${language}/accounts/42`;
    const props = { language, firstName: "Ada", addUrl: `${account}?start=add`, importUrl: `${account}?start=import`, settingsUrl: `https://app.wonder.money/${language}/settings?tab=notifications`, unsubscribeUrl };
    const nudge = await renderFirstTransactionsNudgeEmail(props);
    const replying = await renderFirstTransactionsNudgeEmail({ ...props, replyEnabled: true });
    const { importUrl: _importUrl, ...withoutImport } = props;
    const noImport = await renderFirstTransactionsNudgeEmail(withoutImport);
    subjects.add(nudge.subject);
    assert.ok(new RegExp(`<html[^>]*lang="${language}"`).test(nudge.html), `first-transactions-nudge must declare ${language}`);
    assert.ok(nudge.text.includes(greeting), `first-transactions-nudge greeting missing for ${language}`);
    for (const start of ["add", "import"]) {
      assert.ok(nudge.html.includes(marked(`${account}?start=${start}`, "activation_first_transactions")), `first-transactions-nudge must link ${start} in ${language}`);
    }
    assert.ok(!nudge.html.includes(marked(account, "activation_first_transactions")), `no generic account link in ${language}`);
    assert.ok(nudge.html.indexOf("start=add") < nudge.html.indexOf("start=import"), `add comes before the alternative in ${language}`);
    assert.ok(!noImport.html.includes("start=import") && noImport.html.includes("start=add"), `first-transactions-nudge drops only the import step without imports (${language})`);
    assert.ok(!nudge.html.includes("start=manual"), `first-transactions-nudge speaks only of the account's transactions (${language})`);
    assert.ok(nudge.html.includes(unsubscribeUrl) && nudge.html.includes("tab=notifications"), `first-transactions-nudge must carry its unsubscribe and settings links in ${language}`);
    assert.ok(nudge.text.length < replying.text.length, `first-transactions-nudge invites a reply only when replies are read (${language})`);
  }
  assert.equal(subjects.size, EMAIL_LANGUAGES.length, "first-transactions-nudge needs its own subject in each language");
  await assert.rejects(
    renderFirstTransactionsNudgeEmail({ language: "en", addUrl: "javascript:alert(1)", settingsUrl: "https://a.test/", unsubscribeUrl }),
    /must be an absolute http\(s\) URL/,
  );
}

// The last reminder: it leads with the statement import only when there is a link for it, shows only
// the ways in it was given, and asks what stopped them only when replies are read.
for (const language of EMAIL_LANGUAGES) {
  const app = `https://app.wonder.money/${language}`;
  const importUrl = `${app}?start=import`;
  const shared = { language, connectUrl: `${app}?start=connect`, manualUrl: `${app}?start=manual`, settingsUrl: `${app}/settings?tab=notifications`, unsubscribeUrl };
  const withImport = await renderLastActivationNudgeEmail({ ...shared, ctaUrl: importUrl, importUrl });
  const noImport = await renderLastActivationNudgeEmail({ ...shared, ctaUrl: app });
  const replying = await renderLastActivationNudgeEmail({ ...shared, ctaUrl: app, replyEnabled: true });
  const first = withImport.html.match(/href="[^"]*utm_[^"]*"/)?.[0];
  assert.equal(first, marked(importUrl, "activation_last_reminder"), `last-activation-nudge must lead with the import in ${language}`);
  assert.equal(withImport.html.split(marked(importUrl, "activation_last_reminder")).length - 1, 2, `last-activation-nudge's button must start the import in ${language}`);
  assert.ok(!noImport.html.includes("start=import") && noImport.html.includes("start=connect") && noImport.html.includes("start=manual"), `last-activation-nudge drops only the import without imports (${language})`);
  assert.ok(!noImport.html.includes("start=add"), `last-activation-nudge leaves out a way in with no link (${language})`);
  assert.ok(noImport.html.includes(unsubscribeUrl) && noImport.html.includes("tab=notifications"), `last-activation-nudge must carry its unsubscribe and settings links in ${language}`);
  assert.ok(noImport.text.length < replying.text.length, `last-activation-nudge asks what stopped them only when replies are read (${language})`);
}

// The first-data email: in every language its own subject for accounts and portfolios, how many
// transactions and places and since when, one button, the reply sentence only when replies are
// read, and never an amount.
{
  const subjects = new Set<string>();
  for (const [language, count, day] of [["en", "1,234", "8 January 2026"], ["pt", "1234", "8 de janeiro de 2026"], ["es", "1234", "8 de enero de 2026"], ["it", "1234", "8 gennaio 2026"], ["fr", "1\u202f234", "8 janvier 2026"], ["de", "1.234", "8. Januar 2026"]] as const) {
    const ctaUrl = `https://app.wonder.money/${language}/accounts/transactions`;
    const props = { language, firstName: "Ada", arrivedIn: "accounts", ctaUrl, places: 2, settingsUrl: `https://app.wonder.money/${language}/settings?tab=notifications`, since: "2026-01-08T00:00:00.000Z", transactions: 1234, unsubscribeUrl } as const;
    const email = await renderFirstDataEmail(props);
    const portfolio = await renderFirstDataEmail({ ...props, arrivedIn: "portfolios" });
    const single = await renderFirstDataEmail({ ...props, places: 1, transactions: 1 });
    const replying = await renderFirstDataEmail({ ...props, replyEnabled: true });
    const older = await renderFirstDataEmail({ ...props, arrivedIn: "portfolios", ctaShows: "portfolio" });
    const button = { en: ["See your transactions", "See your portfolio"], pt: ["Ver as transações", "Ver a carteira"], es: ["Ver las transacciones", "Ver la cartera"], it: ["Vedi le transazioni", "Vedi il portafoglio"], fr: ["Voir vos transactions", "Voir votre portefeuille"], de: ["Transaktionen ansehen", "Portfolio ansehen"] }[language];
    assert.ok(portfolio.text.includes(button[0]!) && older.text.includes(button[1]!) && !older.text.includes(button[0]!), `first-data's button must name what it opens in ${language}`);
    subjects.add(email.subject).add(portfolio.subject);
    assert.ok(new RegExp(`<html[^>]*lang="${language}"`).test(email.html), `first-data must declare ${language}`);
    for (const fact of [count, day]) {
      assert.ok(email.text.includes(fact) && portfolio.text.includes(fact), `first-data must say ${fact} in ${language}`);
    }
    assert.ok(!single.text.includes("transactions from") && single.text !== email.text, `first-data must agree with a single transaction in ${language}`);
    assert.equal(email.html.split(marked(ctaUrl, "first_data")).length - 1, 1, `first-data has one button in ${language}`);
    assert.ok(email.html.includes(unsubscribeUrl) && email.html.includes("tab=notifications"), `first-data must carry its unsubscribe and settings links in ${language}`);
    assert.ok(email.text.length < replying.text.length, `first-data invites a reply only when replies are read (${language})`);
    assert.ok(!/[€$£]/.test(email.text + portfolio.text), `first-data must not carry an amount (${language})`);
  }
  assert.equal(subjects.size, 2 * EMAIL_LANGUAGES.length, "first-data needs its own subjects in each language");
  const empty = { language: "en", arrivedIn: "accounts", ctaUrl: "https://a.test/", places: 0, settingsUrl: "https://a.test/", since: new Date(), transactions: 0, unsubscribeUrl } as const;
  await assert.rejects(renderFirstDataEmail(empty), /at least 1/);
  await assert.rejects(renderFirstDataEmail({ ...empty, ctaUrl: "javascript:alert(1)", places: 1, transactions: 1 }), /must be an absolute http\(s\) URL/);
}

// The quiet email: in every language its own subject, how many transactions and accounts, one button,
// how often it goes, the reply sentence only when replies are read, and never an amount.
{
  const subjects = new Set<string>();
  for (const [language, count] of [["en", "1,234"], ["pt", "1234"], ["es", "1234"], ["it", "1234"], ["fr", "1\u202f234"], ["de", "1.234"]] as const) {
    const ctaUrl = `https://app.wonder.money/${language}/accounts/transactions`;
    const props = { language, accounts: 3, ctaUrl, settingsUrl: `https://app.wonder.money/${language}/settings?tab=notifications`, transactions: 1234, unsubscribeUrl } as const;
    const email = await renderQuietEmail(props);
    const single = await renderQuietEmail({ ...props, accounts: 1, transactions: 1 });
    const replying = await renderQuietEmail({ ...props, replyEnabled: true });
    subjects.add(email.subject);
    assert.ok(new RegExp(`<html[^>]*lang="${language}"`).test(email.html), `quiet must declare ${language}`);
    assert.ok(email.text.includes(count) && /\b3\b/.test(email.text), `quiet must say how many transactions and accounts in ${language}`);
    const plural = { en: "transactions have", pt: "chegaram", es: "han llegado", it: "sono arrivate", fr: "sont arrivées", de: "neue Transaktionen in" }[language];
    assert.ok(email.text.includes(plural) && !single.text.includes(plural), `quiet must agree with a single transaction in ${language}`);
    assert.equal(email.html.split(marked(ctaUrl, "while_away")).length - 1, 1, `quiet has one button in ${language}`);
    assert.ok(email.html.includes(unsubscribeUrl) && email.html.includes("tab=notifications"), `quiet must carry its unsubscribe and settings links in ${language}`);
    assert.ok(email.text.length < replying.text.length, `quiet invites a reply only when replies are read (${language})`);
    assert.ok(!/[€$£]/.test(email.text), `quiet must not carry an amount (${language})`);
  }
  assert.equal(subjects.size, EMAIL_LANGUAGES.length, "quiet needs its own subject in each language");
  await assert.rejects(renderQuietEmail({ language: "en", accounts: 0, ctaUrl: "https://a.test/", settingsUrl: "https://a.test/", transactions: 0, unsubscribeUrl }), /at least 1/);
}

// The import reminder: in every language the month, each account by name with a link to its own
// import (a single one as the button), no name where a locked phone shows it, and never an amount.
{
  const months = { en: "December", pt: "dezembro", es: "diciembre", it: "dicembre", fr: "décembre", de: "Dezember" } as const;
  for (const language of EMAIL_LANGUAGES) {
    const link = (key: number) => `https://app.wonder.money/${language}/accounts/${key}?start=import`;
    const props = { language, month: "2026-12-01", settingsUrl: `https://app.wonder.money/${language}/settings?tab=notifications`, unsubscribeUrl } as const;
    const single = await renderImportReminderEmail({ ...props, accounts: [{ importUrl: link(1), name: "Joint <account>" }] });
    const both = await renderImportReminderEmail({ ...props, accounts: [{ importUrl: link(1), name: "Everyday" }, { importUrl: link(2), name: "Everyday" }, { importUrl: link(3) }] });
    const unnamed = await renderImportReminderEmail({ ...props, accounts: [{ importUrl: link(1), name: " " }] });
    assert.ok(unnamed.text.includes(months[language]) && !/["“”«»]/.test(unnamed.text), `import-reminder quotes no name when the account has none (${language})`);
    assert.ok(single.subject.includes(months[language]) && single.text.includes(months[language]), `import-reminder names the month in ${language}`);
    assert.ok(single.text.includes("Joint <account>") && !single.html.includes("<account>"), `import-reminder names its account, escaped, in ${language}`);
    for (const email of [single, both]) assert.ok(!/Joint|Everyday/.test(`${email.subject}${email.preheader}`), `import-reminder keeps names out of the subject and preheader (${language})`);
    for (const [email, keys] of [[single, [1]], [both, [1, 2, 3]]] as const) {
      assert.equal(email.html.split("utm_campaign=import_reminder").length - 1, keys.length, `import-reminder has one link per account in ${language}`);
      for (const key of keys) assert.ok(email.html.includes(marked(link(key), "import_reminder")), `import-reminder opens the import of account ${key} in ${language}`);
      assert.ok(email.html.includes(unsubscribeUrl) && email.html.includes("tab=notifications"), `import-reminder must carry its unsubscribe and settings links in ${language}`);
      assert.ok(!/[€$£]/.test(email.text), `import-reminder must not carry an amount (${language})`);
    }
  }
  await assert.rejects(renderImportReminderEmail({ language: "en", accounts: [], month: "2026-12-01", settingsUrl: "https://a.test/", unsubscribeUrl }), /at least one/);
}

// Bank sync alerts: every kind renders in every language with the bank, its date and both links.
{
  const kinds = ["access_ended", "consent_expiring_7d", "consent_expiring_1d", "consent_revoked", "sync_failing"] as const;
  const subjects = new Set<string>();
  for (const language of EMAIL_LANGUAGES) {
    for (const kind of kinds) {
      const alert = await renderBankSyncAlertEmail({
        language, firstName: "Ada", kind, bankName: "Banco Exemplo",
        expiryDate: "14 November", failingSinceDate: "2 November",
        reconnectUrl: "https://app.wonder.money/en/settings?tab=connections",
        settingsUrl: "https://app.wonder.money/en/settings?tab=notifications", unsubscribeUrl: "https://api.wonder.money/v1/marketing/email-opt-out?token=ALERT",
      });
      assert.ok(alert.subject.includes("Banco Exemplo"), `bank-sync-alert ${kind} subject missing bank for ${language}`);
      assert.ok(alert.text.includes("Banco Exemplo"), `bank-sync-alert ${kind} body missing bank for ${language}`);
      assert.ok(alert.html.includes("tab=connections"), `bank-sync-alert ${kind} reconnect link missing for ${language}`);
      assert.ok(alert.html.includes("tab=notifications"), `bank-sync-alert ${kind} settings link missing for ${language}`);
      if (kind === "access_ended" || kind.startsWith("consent_expiring")) assert.ok(alert.text.includes("14 November"), `bank-sync-alert ${kind} missing expiry date`);
      if (kind === "sync_failing") assert.ok(alert.text.includes("2 November"), "bank-sync-alert sync_failing missing failing-since date");
      assert.ok(alert.html.includes(marked("https://app.wonder.money/en/settings?tab=connections", "bank_connection_alert")), "bank-sync-alert must name its campaign");
      subjects.add(alert.subject);
    }
  }
  const spanish = await renderCreditCardDueReminderEmail({
    language: "es", accountName: "Tarjeta", amountDue: "428,30 €",
    periodLabel: "1–31 de octubre", dueDate: "25 de noviembre", daysUntilDue: 3,
    statementUrl: "https://a.test/statements", settingsUrl: "https://a.test/settings", unsubscribeUrl: "https://api.wonder.money/v1/marketing/email-opt-out?token=ALERT",
  });
  assert.ok(spanish.text.includes("extracto"), "credit-card-due-reminder must render Spanish copy");
  assert.equal(subjects.size, kinds.length * EMAIL_LANGUAGES.length, "each bank-sync-alert kind and language needs its own subject");
  await assert.rejects(
    renderBankSyncAlertEmail({ language: "en", kind: "consent_revoked", bankName: "X", reconnectUrl: "javascript:alert(1)", settingsUrl: "https://app.wonder.money/en/settings", unsubscribeUrl: "https://api.wonder.money/v1/marketing/email-opt-out?token=ALERT" }),
    /reconnectUrl must be an absolute http\(s\) URL/,
  );
  await assert.rejects(
    renderBankSyncAlertEmail({ language: "en", kind: "consent_expiring_7d", bankName: "X", reconnectUrl: "https://a.test/", settingsUrl: "https://a.test/", unsubscribeUrl: "https://api.wonder.money/v1/marketing/email-opt-out?token=ALERT" }),
    /expiryDate is required/,
  );
  await assert.rejects(
    renderBankSyncAlertEmail({ language: "en", kind: "sync_failing", bankName: "X", reconnectUrl: "https://a.test/", settingsUrl: "https://a.test/", unsubscribeUrl: "https://api.wonder.money/v1/marketing/email-opt-out?token=ALERT" }),
    /failingSinceDate is required/,
  );
}

// A credit-card payment reminder: the account, the amount and the due date reach both languages,
// the CTA opens the statements, and the link names its campaign.
{
  for (const language of EMAIL_LANGUAGES) {
    const reminder = await renderCreditCardDueReminderEmail({
      language, firstName: "Ada", accountName: "Millennium Card", amountDue: "€428.30",
      periodLabel: "1 – 31 October", dueDate: "25 November", daysUntilDue: 3,
      statementUrl: "https://app.wonder.money/en/accounts/12?tab=statements",
      settingsUrl: "https://app.wonder.money/en/settings?tab=notifications", unsubscribeUrl: "https://api.wonder.money/v1/marketing/email-opt-out?token=ALERT",
    });
    assert.ok(reminder.subject.includes("Millennium Card"), `credit-card-due-reminder subject missing account for ${language}`);
    assert.ok(reminder.text.includes("€428.30"), `credit-card-due-reminder body missing amount for ${language}`);
    assert.ok(reminder.text.includes("25 November"), `credit-card-due-reminder body missing due date for ${language}`);
    assert.ok(reminder.html.includes("tab=statements"), `credit-card-due-reminder statement link missing for ${language}`);
    assert.ok(reminder.html.includes("tab=notifications"), `credit-card-due-reminder settings link missing for ${language}`);
    assert.ok(reminder.html.includes(marked("https://app.wonder.money/en/accounts/12?tab=statements", "card_payment_reminder")), "credit-card-due-reminder must name its campaign");
  }
  // A card with no name is "the card", in the email's own language.
  for (const [language, word] of [["en", "card"], ["pt", "cartão"], ["es", "tarjeta"], ["it", "carta"], ["fr", "carte"], ["de", "Ihre Karte"]] as const) {
    const unnamed = await renderCreditCardDueReminderEmail({
      language, accountName: " ", amountDue: "€10.00", periodLabel: "p", dueDate: "d", daysUntilDue: 3,
      statementUrl: "https://a.test/statements", settingsUrl: "https://a.test/settings", unsubscribeUrl: "https://api.wonder.money/v1/marketing/email-opt-out?token=ALERT",
    });
    assert.ok(unnamed.subject.includes(word), `an unnamed card must read as "${word}" in ${language}`);
  }
  const tomorrow = await renderCreditCardDueReminderEmail({
    language: "en", accountName: "Millennium Card", amountDue: "€10.00",
    periodLabel: "1 – 31 October", dueDate: "12 November", daysUntilDue: 1,
    statementUrl: "https://a.test/statements", settingsUrl: "https://a.test/settings", unsubscribeUrl: "https://api.wonder.money/v1/marketing/email-opt-out?token=ALERT",
  });
  assert.ok(/tomorrow/i.test(tomorrow.subject), "a reminder due in one day must read as tomorrow");
  for (const [language, word] of [["en", /today/i], ["pt", /hoje/i], ["es", /hoy/i], ["it", /oggi/i], ["fr", /aujourd’hui/i], ["de", /heute/i]] as const) {
    const today = await renderCreditCardDueReminderEmail({
      language, accountName: "Millennium Card", amountDue: "€10.00",
      periodLabel: "1 – 31 October", dueDate: "12 November", daysUntilDue: 0,
      statementUrl: "https://a.test/statements", settingsUrl: "https://a.test/settings", unsubscribeUrl: "https://api.wonder.money/v1/marketing/email-opt-out?token=ALERT",
    });
    assert.ok(word.test(today.subject), `a reminder due today must say so in ${language}`);
  }
  await assert.rejects(
    renderCreditCardDueReminderEmail({
      language: "en", accountName: "X", amountDue: "€1.00", periodLabel: "p", dueDate: "d", daysUntilDue: 3,
      statementUrl: "javascript:alert(1)", settingsUrl: "https://a.test/", unsubscribeUrl: "https://api.wonder.money/v1/marketing/email-opt-out?token=ALERT",
    }),
    /statementUrl must be an absolute http\(s\) URL/,
  );
}

// Account emails (password reset, email verification, household invite): each language has its own
// subject and copy, the action link is both the button and written out, and nothing tracks or
// offers an unsubscribe. A name with markup in it arrives as text.
{
  const resetUrl = "https://api.example.test/api/auth/reset-password/T0K3N?callbackURL=https%3A%2F%2Fapp.example.test%2Fes%2Fauth%2Freset";
  const verificationUrl = "https://api.example.test/api/auth/verify-email?token=T0K3N&callbackURL=https%3A%2F%2Fapp.example.test%2Fes";
  const acceptUrl = "https://app.example.test/es/join?token=T0K3N";
  const words = { en: /^Reset your/, pt: /palavra-passe/i, es: /contraseña/i, it: /^Reimposta la tua password/, fr: /^Réinitialisation de votre mot de passe/, de: /^Setzen Sie Ihr WonderMoney-Passwort zurück/ } as const;
  const subjects = new Set<string>();
  for (const language of EMAIL_LANGUAGES) {
    const reset = await renderPasswordResetEmail({ language, firstName: "Ada", resetUrl });
    const verification = await renderEmailVerificationEmail({ language, firstName: "Ada", verificationUrl });
    const invite = await renderHouseholdInviteEmail({ language, inviterName: "Ada", acceptUrl, expiresInDays: 7 });
    assert.ok(words[language].test(reset.subject), `password-reset subject must be in ${language}`);
    assert.ok(invite.subject.includes("Ada"), `household-invite subject must name the inviter in ${language}`);
    assert.ok(invite.text.includes("7"), `household-invite must state the expiry in ${language}`);
    assert.ok(new RegExp(`<html[^>]*lang="${language}"`).test(reset.html), `password-reset must declare ${language}`);
    for (const [name, email, url] of [["password-reset", reset, resetUrl], ["email-verification", verification, verificationUrl], ["household-invite", invite, acceptUrl]] as const) {
      const href = url.replaceAll("&", "&amp;");
      assert.ok(email.html.split(`href="${href}"`).length - 1 >= 2, `${name} must link the button and the written-out link in ${language}`);
      assert.ok(email.text.includes(url), `${name} plain text must carry the link in ${language}`);
      assert.ok(!/utm_|unsubscribe/i.test(email.html), `${name} must not carry tracking or an unsubscribe`);
      subjects.add(email.subject);
    }
  }
  assert.equal(subjects.size, 3 * EMAIL_LANGUAGES.length, "each account email and language needs its own subject");

  const marked = await renderHouseholdInviteEmail({ language: "en", inviterName: '<a href="https://evil.test">Ada</a>', acceptUrl, expiresInDays: 7 });
  assert.ok(!marked.html.includes('<a href="https://evil.test">'), "an inviter name must not become markup");
  for (const render of [
    () => renderPasswordResetEmail({ language: "en", resetUrl: "javascript:alert(1)" }),
    () => renderEmailVerificationEmail({ language: "en", verificationUrl: "/verify" }),
    () => renderHouseholdInviteEmail({ language: "en", inviterName: "Ada", acceptUrl: "data:text/html,x", expiresInDays: 7 }),
  ]) {
    await assert.rejects(render(), /must be an absolute http\(s\) URL/);
  }
}

// A self-hosted instance on a LAN address sends plain-http links.
const lanWelcome = await renderWelcomeEmail({ language: "en", ctaUrl: "http://192.168.1.10:3000/en/accounts", settingsUrl: "http://192.168.1.10:3000/en/settings" });
assert.ok(lanWelcome.html.includes("http://192.168.1.10:3000/en/accounts"), "http link must render");

// A self-hosted instance's emails carry its own name, not WonderMoney's logo, name or legal entity.
{
  const brandName = "Casa Finance";
  const lan = {
    ctaUrl: "http://192.168.1.10:3000/en",
    settingsUrl: "http://192.168.1.10:3000/en/settings",
    privacyUrl: "http://192.168.1.10:3000/privacy",
    unsubscribeUrl: "http://192.168.1.10:3000/en/email/unsubscribe/T",
  };
  const selfHosted = [
    await renderWelcomeEmail({ language: "en", ctaUrl: lan.ctaUrl, settingsUrl: lan.settingsUrl, brandName }),
    await renderWelcomeEmail({ language: "pt", ctaUrl: lan.ctaUrl, settingsUrl: lan.settingsUrl, brandName, replyEnabled: true }),
    await renderBudgetThresholdAlert({ ...budgetProps([budgetItem("near")]), ...lan, language: "en", brandName }),
    await renderDataExportReadyEmail({ language: "en", downloadUrl: lan.settingsUrl, settingsUrl: lan.settingsUrl, brandName }),
    await renderApiTokenExpiryEmail({ language: "en", tokenName: "t", expiresAt: new Date(), settingsUrl: lan.settingsUrl, brandName }),
    await renderBankKeySetupLinkEmail({ language: "en", setupUrl: lan.ctaUrl, settingsUrl: lan.settingsUrl, brandName }),
    await renderBankSyncAlertEmail({ language: "en", kind: "consent_revoked", bankName: "X", reconnectUrl: lan.ctaUrl, settingsUrl: lan.settingsUrl, unsubscribeUrl: lan.unsubscribeUrl, brandName }),
  ];
  for (const email of selfHosted) {
    assert.ok(email.text.includes(brandName), "self-hosted email must name the instance");
    // The links' `utm_source` names the software on every instance; nothing the reader is told does.
    assert.ok(!/Wonder\.?money|Radix Catch/i.test(email.text.replaceAll("utm_source=wondermoney", "")), "self-hosted email must not carry the hosted brand");
    assert.ok(!email.html.includes("app.wonder.money/logo.png"), "self-hosted email must not load the hosted logo");
  }
  assert.ok(selfHosted[0].subject.includes(brandName), "welcome subject must name the instance");

  // Unset or blank, the hosted brand stays.
  const hosted = await renderWelcomeEmail({ language: "en", ctaUrl: "https://app.wonder.money/en/accounts", settingsUrl: "https://app.wonder.money/en/settings", brandName: " " });
  assert.ok(hosted.subject.includes("WonderMoney"));
  assert.ok(hosted.html.includes("app.wonder.money/logo.png") && hosted.text.includes("Radix Catch"));
}

// Spanish: every template reads Spanish, with es-formatted values and /es links.
{
  const esUrls = {
    ctaUrl: "https://app.wonder.money/es/budgets",
    settingsUrl: "https://app.wonder.money/es/settings?tab=notifications",
    privacyUrl: "https://docs.wonder.money/es/about/privacy-policy",
    unsubscribeUrl: "https://app.wonder.money/es/email/unsubscribe/CUSTOM_TOKEN",
  };
  const esItem = { ...budgetItem("over"), formattedSpent: "108,00 €", formattedBudgeted: "100,00 €", formattedRemainingOrOver: "8,00 €" };
  const budget = await renderBudgetThresholdAlert({ ...budgetProps([esItem]), ...esUrls, language: "es", firstName: "Lucía", periodLabel: "julio de 2026" });
  assert.equal(budget.subject, "Hay categorías por encima de lo planificado");
  assert.equal(budget.preheader, "Algunas categorías superan el importe planificado para este mes.");
  for (const fragment of ["Hola Lucía,", "Este es el resumen agregado de julio de 2026.", "108,00 € / 100,00 €", "Excedido", "Ver presupuestos", "Ajustes de notificaciones", "Privacidad"]) {
    assert.ok(budget.text.includes(fragment), `Spanish budget alert missing: ${fragment}`);
  }
  assert.match(budget.html, /next=%2Fes%2Fbudgets/);
  assert.ok(budget.html.includes('lang="es"'), "Spanish budget alert must declare lang=es");

  const weekly = await renderWeeklyInsights({ ...weeklyProps, ...esUrls, ctaUrl: "https://app.wonder.money/es", language: "es", formattedTotalSpending: "90,00 €", previousWeekChangePercent: -12.5, budgetSummary: { status: "over", overCount: 2 } });
  assert.equal(weekly.subject, "Tu resumen financiero semanal");
  assert.equal(weekly.preheader, "Gastos, categoría principal y estado de los presupuestos de la semana completa.");
  assert.equal(weekly.preheader, getWeeklyInsightsPreheader({ status: "over" }, "es"));
  for (const fragment of ["Semana completa del 6 al 12 de julio de 2026.", "Gasto total", "90,00 €", "Comparado con la semana anterior: 12,5\u00a0% por debajo", "2 por encima de lo planificado", "Según las transacciones disponibles actualmente.", "Ver resumen"]) {
    assert.ok(weekly.text.includes(fragment), `Spanish weekly summary missing: ${fragment}`);
  }
  assert.match(weekly.html, /next=%2Fes(?!%2F)/);

  // es-ES leaves four-digit amounts ungrouped ("1200,00 €"); the bars still compare 1200 to 800.
  const story = await renderMonthlyStory({ ...monthlyStorySufficientProps, ...esUrls, ctaUrl: "https://app.wonder.money/es/reports", language: "es", monthLabel: "julio de 2026", formattedIncomeBaseline: "1200,00 €", formattedIncomeSubject: "800,00 €" });
  assert.equal(story.subject, "Tu resumen financiero del mes: julio de 2026");
  for (const fragment of ["Ingresos vs. lo habitual", "Lo que más cambió", "Pagos recurrentes", "Tasa de ahorro", "antes 28%", "Ver tus informes"]) {
    assert.ok(story.text.includes(fragment), `Spanish monthly story missing: ${fragment}`);
  }
  assert.equal(comparisonBarWidths(story.html, "#efecf8")[0], 100, "es income baseline bar width should be 100%");
  assert.equal(comparisonBarWidths(story.html, "#6044b5")[0], 67, "es income subject bar width should be ~67% (800/1200)");
  assert.match(story.html, /next=%2Fes%2Freports/);
  const thin = await renderMonthlyStory({ ...monthlyStoryInsufficientProps, ...esUrls, ctaUrl: "https://app.wonder.money/es/reports", language: "es", monthsNeeded: 1 });
  assert.equal(thin.subject, "Preparando tu resumen financiero");
  assert.match(thin.preheader, /^Necesitamos 1 mes más de historial/);
  const thinner = await renderMonthlyStory({ ...monthlyStoryInsufficientProps, ...esUrls, ctaUrl: "https://app.wonder.money/es/reports", language: "es", monthsNeeded: 2 });
  assert.match(thinner.preheader, /^Necesitamos 2 meses más de historial/);

  const sync = await renderBankSyncAlertEmail({
    language: "es", kind: "consent_expiring_7d", bankName: "Banco Ejemplo", expiryDate: "14 de noviembre",
    reconnectUrl: "https://app.wonder.money/es/settings?tab=connections", settingsUrl: "https://app.wonder.money/es/settings?tab=notifications", unsubscribeUrl: "https://api.wonder.money/v1/marketing/email-opt-out?token=ALERT",
  });
  assert.equal(sync.subject, "Tu conexión con Banco Ejemplo termina el 14 de noviembre");
  assert.ok(sync.text.includes("Dejar de recibir alertas de conexiones bancarias") && sync.text.includes("Ajustes de notificaciones") && sync.html.includes("/es/settings?tab=connections"), "Spanish bank-sync alert copy or link missing");

  const nudge = await renderDataExportReadyEmail({ language: "es", downloadUrl: esUrls.settingsUrl, settingsUrl: esUrls.settingsUrl });
  for (const fragment of ["Hola,", "Recibes este correo porque pediste una exportación de tus datos de WonderMoney.", "Configuración"]) {
    assert.ok(nudge.text.includes(fragment), `Spanish account footer missing: ${fragment}`);
  }
}

// Italian: every template reads Italian, with it-formatted values and /it links.
{
  const itUrls = {
    ctaUrl: "https://app.wonder.money/it/budgets",
    settingsUrl: "https://app.wonder.money/it/settings?tab=notifications",
    privacyUrl: "https://docs.wonder.money/en/about/privacy-policy",
    unsubscribeUrl: "https://app.wonder.money/it/email/unsubscribe/CUSTOM_TOKEN",
  };
  const itItem = { ...budgetItem("over"), formattedSpent: "108,00 €", formattedBudgeted: "100,00 €", formattedRemainingOrOver: "8,00 €" };
  const budget = await renderBudgetThresholdAlert({ ...budgetProps([itItem]), ...itUrls, language: "it", firstName: "Giulia", periodLabel: "luglio 2026" });
  assert.equal(budget.subject, "Alcune categorie sono oltre il previsto");
  assert.equal(budget.preheader, "Alcune categorie hanno superato l'importo previsto per questo mese.");
  for (const fragment of ["Ciao Giulia,", "Questo è il riepilogo aggregato di luglio 2026.", "108,00 € / 100,00 €", "Oltre il previsto", "Vedi i budget", "Impostazioni delle notifiche", "Privacy (in inglese)"]) {
    assert.ok(budget.text.includes(fragment), `Italian budget alert missing: ${fragment}`);
  }
  assert.match(budget.html, /next=%2Fit%2Fbudgets/);
  assert.ok(budget.html.includes('lang="it"'), "Italian budget alert must declare lang=it");

  assert.ok(budget.html.includes("Privacy (in inglese)"));
  for (const privacyUrl of ["https://docs.wonder.money/about/privacy-policy", "https://docs.wonder.money/it/about/privacy-policy"]) {
    const official = await renderBudgetThresholdAlert({ ...budgetProps([itItem]), ...itUrls, language: "it", privacyUrl });
    assert.ok(official.text.includes("Privacy (in inglese)"));
  }
  const own = await renderBudgetThresholdAlert({ ...budgetProps([itItem]), ...itUrls, language: "it", privacyUrl: "https://example.com/privacy" });
  assert.ok(own.text.includes("Privacy") && !own.text.includes("in inglese"), "a server's own policy page may be in Italian");

  const weekly = await renderWeeklyInsights({ ...weeklyProps, ...itUrls, ctaUrl: "https://app.wonder.money/it", language: "it", formattedTotalSpending: "90,00 €", previousWeekChangePercent: 0, budgetSummary: { status: "over", overCount: 2 } });
  assert.equal(weekly.subject, "Il riepilogo finanziario della tua settimana");
  assert.equal(weekly.preheader, "Spese, categoria principale e stato dei budget della settimana conclusa.");
  assert.equal(weekly.preheader, getWeeklyInsightsPreheader({ status: "over" }, "it"));
  for (const fragment of ["Settimana conclusa: dal 6 al 12 luglio 2026.", "Spese totali", "90,00 €", "Rispetto alla settimana precedente: nessuna variazione", "2 oltre il previsto", "Vedi il riepilogo"]) {
    assert.ok(weekly.text.includes(fragment), `Italian weekly summary missing: ${fragment}`);
  }
  assert.match(weekly.html, /next=%2Fit(?!%2F)/);
  // Italian elides the preposition before a day said with a vowel, across months and years too.
  const elided = await renderWeeklyInsights({ ...weeklyProps, language: "it", week: { start: "2026-12-28T00:00:00.000Z", end: "2027-01-04T00:00:00.000Z", timeZone: "Europe/Lisbon" } });
  assert.ok(elided.text.includes("dal 28 dicembre 2026 al 3 gennaio 2027"), "Italian week across years");
  const eighth = await renderWeeklyInsights({ ...weeklyProps, language: "it", week: { start: "2026-06-01T00:00:00.000Z", end: "2026-06-08T00:00:00.000Z", timeZone: "UTC" } });
  assert.ok(eighth.text.includes("dall'1 al 7 giugno 2026"), "Italian elision before 1");

  // it-IT, like es-ES, leaves four-digit amounts ungrouped ("1200,00 €"); the bars still compare 1200 to 800.
  const story = await renderMonthlyStory({ ...monthlyStorySufficientProps, ...itUrls, ctaUrl: "https://app.wonder.money/it/reports", language: "it", monthLabel: "luglio 2026", formattedIncomeBaseline: "1200,00 €", formattedIncomeSubject: "800,00 €" });
  assert.equal(story.subject, "La tua storia finanziaria del mese: luglio 2026");
  for (const fragment of ["Entrate rispetto al solito", "Cosa è cambiato di più", "Pagamenti ricorrenti", "Tasso di risparmio", "prima 28%", "Vedi i tuoi report"]) {
    assert.ok(story.text.includes(fragment), `Italian monthly story missing: ${fragment}`);
  }
  assert.equal(comparisonBarWidths(story.html, "#efecf8")[0], 100, "it income baseline bar width should be 100%");
  assert.equal(comparisonBarWidths(story.html, "#6044b5")[0], 67, "it income subject bar width should be ~67% (800/1200)");
  assert.match(story.html, /next=%2Fit%2Freports/);
  const thin = await renderMonthlyStory({ ...monthlyStoryInsufficientProps, ...itUrls, ctaUrl: "https://app.wonder.money/it/reports", language: "it", monthsNeeded: 1 });
  assert.equal(thin.subject, "Stiamo preparando la tua storia finanziaria");
  assert.match(thin.preheader, /^Ci servono ancora 1 mese di storico/);
  const thinner = await renderMonthlyStory({ ...monthlyStoryInsufficientProps, ...itUrls, ctaUrl: "https://app.wonder.money/it/reports", language: "it", monthsNeeded: 2 });
  assert.match(thinner.preheader, /^Ci servono ancora 2 mesi di storico/);

  const sync = await renderBankSyncAlertEmail({
    language: "it", kind: "consent_expiring_7d", bankName: "Banca Esempio", expiryDate: "14 novembre",
    reconnectUrl: "https://app.wonder.money/it/settings?tab=connections", settingsUrl: "https://app.wonder.money/it/settings?tab=notifications", unsubscribeUrl: "https://api.wonder.money/v1/marketing/email-opt-out?token=ALERT",
  });
  assert.equal(sync.subject, "La tua connessione con Banca Esempio scade il 14 novembre");
  assert.ok(sync.text.includes("Annulla l'iscrizione agli avvisi sulle connessioni bancarie") && sync.text.includes("Impostazioni delle notifiche") && sync.html.includes("/it/settings?tab=connections"), "Italian bank-sync alert copy or link missing");

  const reminder = await renderCreditCardDueReminderEmail({
    language: "it", accountName: "Carta", amountDue: "428,30 €",
    periodLabel: "1–31 ottobre", dueDate: "25 novembre", daysUntilDue: 3,
    statementUrl: "https://a.test/statements", settingsUrl: "https://a.test/settings", unsubscribeUrl: "https://api.wonder.money/v1/marketing/email-opt-out?token=ALERT",
  });
  assert.equal(reminder.subject, "Il pagamento di Carta scade tra 3 giorni");
  assert.ok(reminder.text.includes("estratto conto"), "credit-card-due-reminder must render Italian copy");

  const nudge = await renderDataExportReadyEmail({ language: "it", downloadUrl: itUrls.settingsUrl, settingsUrl: itUrls.settingsUrl });
  for (const fragment of ["Ciao,", "Ricevi questa email perché hai richiesto un'esportazione dei tuoi dati di WonderMoney.", "Impostazioni"]) {
    assert.ok(nudge.text.includes(fragment), `Italian account footer missing: ${fragment}`);
  }
}

// French: the values the copy cannot settle by itself. A week or a deadline on the 1st, months that
// elide "de", amounts grouped with a narrow space, the space before a colon, and a privacy link that
// says when its page is in English.
{
  const urls = {
    privacyUrl: "https://docs.example.com/en/privacy",
    settingsUrl: "https://app.wonder.money/en/settings?tab=notifications",
    unsubscribeUrl: "https://app.wonder.money/en/unsubscribe?token=EXAMPLE",
  };
  const week = (start: string, end: string) => renderWeeklyInsights({ ...weeklyProps, ...urls, language: "fr", previousWeekChangePercent: 12.5, week: { end: `${end}T00:00:00.000Z`, start: `${start}T00:00:00.000Z`, timeZone: "UTC" } });
  for (const [start, end, range] of [
    ["2026-06-01", "2026-06-08", "du 1er au 7 juin 2026"],
    ["2026-05-26", "2026-06-02", "du 26 mai au 1er juin 2026"],
    ["2026-05-11", "2026-05-18", "du 11 au 17 mai 2026"],
    ["2026-12-28", "2027-01-04", "du 28 décembre 2026 au 3 janvier 2027"],
  ] as const) {
    assert.ok((await week(start, end)).text.includes(range), `French week: ${range}`);
  }
  const weekly = await week("2026-06-01", "2026-06-08");
  assert.ok(weekly.text.includes("Par rapport à la semaine précédente\u202f: 12,5\u00a0% de plus"));
  assert.ok(weekly.text.includes("Confidentialité (en anglais)"), "a French reader is told the policy is in English");
  const own = await renderWeeklyInsights({ ...weeklyProps, ...urls, language: "fr", privacyUrl: "https://example.com/confidentialite" });
  assert.ok(own.text.includes("Confidentialité") && !own.text.includes("en anglais"), "a server's own policy page may be in French");

  for (const [month, words] of [["2026-10-01", "relevé d’octobre"], ["2026-08-01", "relevé d’août"], ["2026-03-01", "relevé de mars"]] as const) {
    const reminder = await renderImportReminderEmail({ accounts: [{ importUrl: "https://app.wonder.money/en/accounts/1?start=import" }], language: "fr", month, settingsUrl: urls.settingsUrl, unsubscribeUrl: urls.unsubscribeUrl });
    assert.ok(reminder.subject.endsWith(words), reminder.subject);
  }

  const token = await renderApiTokenExpiryEmail({ expiresAt: "2026-07-01T12:00:00Z", language: "fr", settingsUrl: urls.settingsUrl, tokenName: "Tableur" });
  assert.ok(token.text.includes("« Tableur »".replaceAll(" ", "\u202f")) && token.text.includes("le 1er juillet 2026"), token.text);

  const signIn = await renderSecurityAlertEmail({ event: "new_sign_in", language: "fr", occurredAt: "2026-12-01T14:05:00Z", securityUrl: urls.settingsUrl });
  assert.ok(signIn.text.includes("Date\u202f: 1er décembre 2026 à 14:05 UTC"), signIn.text);

  const arrival = { arrivedIn: "accounts", ctaUrl: "https://app.wonder.money/en/accounts/1", language: "fr", places: 1, settingsUrl: urls.settingsUrl, since: "2026-06-01T12:00:00.000Z", unsubscribeUrl: urls.unsubscribeUrl } as const;
  assert.ok((await renderFirstDataEmail({ ...arrival, transactions: 1 })).text.includes("1 transaction a été ajoutée dans WonderMoney. Elle date du 1er juin 2026."));
  assert.ok((await renderFirstDataEmail({ ...arrival, transactions: 214 })).text.includes("214 transactions de 1 compte ont été ajoutées dans WonderMoney. La plus ancienne date du 1er juin 2026."));

  const quiet = { ctaUrl: "https://app.wonder.money/en/accounts/transactions", language: "fr", settingsUrl: urls.settingsUrl, transactions: 3, unsubscribeUrl: urls.unsubscribeUrl } as const;
  assert.ok((await renderQuietEmail({ ...quiet, accounts: 1 })).text.includes("dans l’un de vos comptes."));
  assert.ok((await renderQuietEmail({ ...quiet, accounts: 2 })).text.includes("dans 2 de vos comptes."));

  const story = await renderMonthlyStory({ ...monthlyStorySufficientProps, ...urls, ctaUrl: "https://app.wonder.money/en/reports", appLocale: "en", language: "fr", monthLabel: "juillet 2026", formattedIncomeBaseline: "1\u202f200,00\u00a0€", formattedIncomeSubject: "800,00\u00a0€" });
  assert.equal(story.subject, "Votre résumé du mois\u202f: juillet 2026");
  assert.equal(comparisonBarWidths(story.html, "#efecf8")[0], 100, "fr income baseline bar width should be 100%");
  assert.equal(comparisonBarWidths(story.html, "#6044b5")[0], 67, "fr income subject bar width should be ~67% (800/1200)");
  // The links follow `appLocale`, not the email's language.
  assert.match(story.html, /next=%2Fen%2Freports/);
}

// German: the values the copy cannot settle by itself. A week whose days are ordinals, the article in
// "Der Dezember", a case that follows the number of accounts, amounts with a comma, and a privacy
// link that says when its page is in English.
{
  const urls = {
    privacyUrl: "https://docs.example.com/en/privacy",
    settingsUrl: "https://app.wonder.money/en/settings?tab=notifications",
    unsubscribeUrl: "https://app.wonder.money/en/unsubscribe?token=EXAMPLE",
  };
  const week = (start: string, end: string) => renderWeeklyInsights({ ...weeklyProps, ...urls, language: "de", previousWeekChangePercent: 12.5, week: { end: `${end}T00:00:00.000Z`, start: `${start}T00:00:00.000Z`, timeZone: "UTC" } });
  for (const [start, end, range] of [
    ["2026-06-01", "2026-06-08", "vom 1. bis 7. Juni 2026"],
    ["2026-05-26", "2026-06-02", "vom 26. Mai bis 1. Juni 2026"],
    ["2026-12-28", "2027-01-04", "vom 28. Dezember 2026 bis 3. Januar 2027"],
  ] as const) {
    assert.ok((await week(start, end)).text.includes(range), `German week: ${range}`);
  }
  const weekly = await week("2026-06-01", "2026-06-08");
  assert.ok(weekly.text.includes("Im Vergleich zur Vorwoche: 12,5\u00a0% mehr"));
  assert.ok(weekly.text.includes("Datenschutz (auf Englisch)"), "a German reader is told the policy is in English");
  const own = await renderWeeklyInsights({ ...weeklyProps, ...urls, language: "de", privacyUrl: "https://example.com/datenschutz" });
  assert.ok(own.text.includes("Datenschutz") && !own.text.includes("auf Englisch"), "a server's own policy page may be in German");

  const reminder = await renderImportReminderEmail({ accounts: [{ importUrl: "https://app.wonder.money/en/accounts/1?start=import" }], language: "de", month: "2026-03-01", settingsUrl: urls.settingsUrl, unsubscribeUrl: urls.unsubscribeUrl });
  assert.equal(reminder.subject, "Importieren Sie Ihren Kontoauszug für März");
  assert.match(reminder.text, /der märz ist vorbei/i);

  const token = await renderApiTokenExpiryEmail({ expiresAt: "2026-07-01T12:00:00Z", language: "de", settingsUrl: urls.settingsUrl, tokenName: "Tabelle" });
  assert.ok(token.text.includes("Das API-Token „Tabelle“") && token.text.includes("läuft am 1. Juli 2026 ab"), token.text);

  const signIn = await renderSecurityAlertEmail({ event: "new_sign_in", language: "de", occurredAt: "2026-12-01T14:05:00Z", securityUrl: urls.settingsUrl });
  assert.ok(signIn.text.includes("Zeitpunkt: 1. Dezember 2026 um 14:05 UTC"), signIn.text);

  const arrival = { arrivedIn: "accounts", ctaUrl: "https://app.wonder.money/en/accounts/1", language: "de", places: 1, settingsUrl: urls.settingsUrl, since: "2026-06-01T12:00:00.000Z", unsubscribeUrl: urls.unsubscribeUrl } as const;
  assert.ok((await renderFirstDataEmail({ ...arrival, transactions: 1 })).text.includes("1 Transaktion vom 1. Juni 2026 ist in WonderMoney angekommen."));
  assert.ok((await renderFirstDataEmail({ ...arrival, transactions: 214 })).text.includes("214 Transaktionen aus 1 Konto sind in WonderMoney angekommen. Die älteste ist vom 1. Juni 2026."));

  const quiet = { ctaUrl: "https://app.wonder.money/en/accounts/transactions", language: "de", settingsUrl: urls.settingsUrl, unsubscribeUrl: urls.unsubscribeUrl } as const;
  assert.ok((await renderQuietEmail({ ...quiet, accounts: 1, transactions: 1 })).text.includes("ist 1 neue Transaktion in einem Ihrer Konten angekommen."));
  assert.ok((await renderQuietEmail({ ...quiet, accounts: 2, transactions: 3 })).text.includes("sind 3 neue Transaktionen in 2 Ihrer Konten angekommen."));

  const story = await renderMonthlyStory({ ...monthlyStorySufficientProps, ...urls, ctaUrl: "https://app.wonder.money/en/reports", appLocale: "en", language: "de", monthLabel: "Juli 2026", formattedIncomeBaseline: "1.200,00\u00a0€", formattedIncomeSubject: "800,00\u00a0€" });
  assert.equal(story.subject, "Ihr Monatsrückblick: Juli 2026");
  assert.equal(comparisonBarWidths(story.html, "#efecf8")[0], 100, "de income baseline bar width should be 100%");
  assert.equal(comparisonBarWidths(story.html, "#6044b5")[0], 67, "de income subject bar width should be ~67% (800/1200)");
  // The links follow `appLocale`: until the web app has German pages, a German email's open in English.
  assert.match(story.html, /next=%2Fen%2Freports/);
}

// The notification footer: each notification links an unsubscribe for its own kind, named in the
// footer, beside the notification settings. (Account mail has none; see above.)
{
  const own = (kind: string) => `https://api.example.test/v1/marketing/email-opt-out?token=${kind}`;
  const settingsUrl = "https://app.example.test/en/settings?tab=notifications";
  const notifications = [
    ["budget alerts", await renderBudgetThresholdAlert({ ...budgetProps([budgetItem("near")]), language: "en", settingsUrl, unsubscribeUrl: own("BUDGET") }), own("BUDGET")],
    ["weekly insights", await renderWeeklyInsights({ ...weeklyProps, language: "en", settingsUrl, unsubscribeUrl: own("WEEKLY") }), own("WEEKLY")],
    ["the monthly story", await renderMonthlyStory({ ...monthlyStorySufficientProps, language: "en", settingsUrl, unsubscribeUrl: own("MONTHLY") }), own("MONTHLY")],
    ["the monthly story", await renderMonthlyStory({ ...monthlyStoryInsufficientProps, language: "en", settingsUrl, unsubscribeUrl: own("MONTHLY") }), own("MONTHLY")],
    ["bank connection alerts", await renderBankSyncAlertEmail({ language: "en", kind: "consent_revoked", bankName: "X", reconnectUrl: "https://a.test/", settingsUrl, unsubscribeUrl: own("SYNC") }), own("SYNC")],
    ["card payment reminders", await renderCreditCardDueReminderEmail({ language: "en", amountDue: "€1.00", periodLabel: "p", dueDate: "d", daysUntilDue: 3, statementUrl: "https://a.test/", settingsUrl, unsubscribeUrl: own("CARD") }), own("CARD")],
    ["account recovery emails", await renderBankRecoveryEmail({ language: "en", recoveryUrl: "https://a.test/", settingsUrl, unsubscribeUrl: own("RECOVERY") }), own("RECOVERY")],
    ["tips to get started", await renderActivationNudgeEmail({ language: "en", ctaUrl: "https://a.test/", connectUrl: "https://a.test/", manualUrl: "https://a.test/", settingsUrl, unsubscribeUrl: own("GROWTH") }), own("GROWTH")],
    ["tips to get started", await renderBankKeyLapseRescueEmail({ language: "en", freshKeyUrl: "https://a.test/", settingsUrl, unsubscribeUrl: own("GROWTH") }), own("GROWTH")],
    ["tips to get started", await renderBankKeyWaitingNudgeEmail({ language: "en", ctaUrl: "https://a.test/", keyExpiresAt: new Date(), settingsUrl, unsubscribeUrl: own("GROWTH") }), own("GROWTH")],
    ["tips to get started", await renderFirstDataEmail({ language: "en", arrivedIn: "accounts", ctaUrl: "https://a.test/", places: 1, settingsUrl, since: new Date(), transactions: 3, unsubscribeUrl: own("GROWTH") }), own("GROWTH")],
    ["tips to get started", await renderQuietEmail({ language: "en", accounts: 1, ctaUrl: "https://a.test/", settingsUrl, transactions: 3, unsubscribeUrl: own("GROWTH") }), own("GROWTH")],
    ["import reminders", await renderImportReminderEmail({ language: "en", accounts: [{ importUrl: "https://a.test/" }], month: "2026-12-01", settingsUrl, unsubscribeUrl: own("IMPORT_REMINDERS") }), own("IMPORT_REMINDERS")],
    ["tips to get started", await renderFirstTransactionsNudgeEmail({ language: "en", addUrl: "https://a.test/", settingsUrl, unsubscribeUrl: own("GROWTH") }), own("GROWTH")],
  ] as const;
  for (const [kind, email, url] of notifications) {
    assert.ok(email.html.includes(`href="${url}"`), `the ${kind} email must link its own unsubscribe`);
    assert.ok(email.text.includes(`Unsubscribe from ${kind}`), `the ${kind} email must name what its unsubscribe turns off`);
    assert.ok(email.html.includes(`href="${settingsUrl.replaceAll("&", "&amp;")}"`) && email.text.includes("Notification settings"), `the ${kind} email must link the notification settings`);
    assert.ok(!/product updates|billing notice/i.test(email.text), `the ${kind} email must not carry the old footers`);
  }
}

// The account deletion confirmation: account mail with no account left, so no unsubscribe, no
// settings link and no button; help by reply only when the server reads replies.
{
  const subjects = new Set<string>();
  for (const [language, greeting] of [["en", "Hi Ada,"], ["pt", "Olá Ada,"], ["es", "Hola Ada,"], ["it", "Ciao Ada,"], ["fr", "Bonjour Ada,"], ["de", "Guten Tag Ada,"]] as const) {
    const quiet = await renderAccountDeletedEmail({ language, firstName: "Ada" });
    const replying = await renderAccountDeletedEmail({ language, firstName: "Ada", replyEnabled: true });
    assert.ok(new RegExp(`<html[^>]*lang="${language}"`).test(quiet.html), `account-deleted must declare ${language}`);
    assert.ok(quiet.text.includes(greeting), `account-deleted greeting missing for ${language}`);
    assert.ok(quiet.text.includes("30"), `account-deleted must say what goes after 30 days in ${language}`);
    assert.ok(!/href=/i.test(replying.html), `account-deleted links nothing: there is no account to open (${language})`);
    assert.ok(!/utm_|unsubscribe|email-opt-out/i.test(replying.html), `account-deleted carries no tracking or unsubscribe in ${language}`);
    assert.equal(quiet.text.split("\n\n").length + 1, replying.text.split("\n\n").length, `account-deleted adds exactly the reply paragraph when replies are read (${language})`);
    assert.equal(quiet.preheader, replying.preheader, `account-deleted preheader does not depend on replies (${language})`);
    subjects.add(quiet.subject);
  }
  assert.equal(subjects.size, EMAIL_LANGUAGES.length, "account-deleted needs its own subject in each language");
}

// Household invitation accepted: in every language its own subject, names who joined (escaped,
// with a neutral fallback), one CTA to choose accounts to share, and no unsubscribe or tracking.
{
  const subjects = new Set<string>();
  for (const [language, greeting] of [["en", "Hi Ada,"], ["pt", "Olá Ada,"], ["es", "Hola Ada,"], ["it", "Ciao Ada,"], ["fr", "Bonjour Ada,"], ["de", "Guten Tag Ada,"]] as const) {
    const accountsUrl = `https://app.wonder.money/${language}/accounts`;
    const settingsUrl = `https://app.wonder.money/${language}/settings`;
    const accepted = await renderHouseholdInviteAcceptedEmail({ language, firstName: "Ada", memberName: "Rui <b>", accountsUrl, settingsUrl });
    const unnamed = await renderHouseholdInviteAcceptedEmail({ language, accountsUrl, settingsUrl });
    assert.ok(new RegExp(`<html[^>]*lang="${language}"`).test(accepted.html), `household-invite-accepted must declare ${language}`);
    assert.ok(accepted.text.includes(greeting), `household-invite-accepted greeting missing for ${language}`);
    assert.ok(!accepted.html.includes("Rui <b>") && accepted.html.includes("Rui &lt;b&gt;"), `household-invite-accepted must escape the member's name in ${language}`);
    assert.ok(accepted.html.includes(`href="${accountsUrl}"`), `household-invite-accepted CTA must open Accounts in ${language}`);
    assert.ok(accepted.html.includes(`href="${settingsUrl}"`), `household-invite-accepted must link Settings in ${language}`);
    assert.ok(!/utm_|unsubscribe|email-opt-out/i.test(accepted.html), `household-invite-accepted is account mail: no tracking or unsubscribe in ${language}`);
    assert.ok(!/undefined|null/.test(unnamed.subject) && unnamed.subject.trim().length > 0, `household-invite-accepted without a member name must use its neutral phrase in ${language}`);
    subjects.add(accepted.subject);
  }
  assert.equal(subjects.size, EMAIL_LANGUAGES.length, "household-invite-accepted needs its own subject in each language");
  await assert.rejects(
    renderHouseholdInviteAcceptedEmail({ language: "en", accountsUrl: "javascript:alert(1)", settingsUrl: "https://a.test/settings" }),
    /accountsUrl must be an absolute http\(s\) URL/,
  );
  await assert.rejects(
    renderHouseholdInviteAcceptedEmail({ language: "en", accountsUrl: "https://a.test/accounts", settingsUrl: "/settings" }),
    /settingsUrl must be an absolute http\(s\) URL/,
  );
}

// Household member removed: in every language its own subject, plain factual copy with no CTA, no
// links, no unsubscribe and no tracking.
{
  const subjects = new Set<string>();
  for (const [language, greeting] of [["en", "Hi Ada,"], ["pt", "Olá Ada,"], ["es", "Hola Ada,"], ["it", "Ciao Ada,"], ["fr", "Bonjour Ada,"], ["de", "Guten Tag Ada,"]] as const) {
    const removed = await renderHouseholdMemberRemovedEmail({ language, firstName: "Ada", signedOut: true });
    assert.ok(new RegExp(`<html[^>]*lang="${language}"`).test(removed.html), `household-member-removed must declare ${language}`);
    assert.ok(removed.text.includes(greeting), `household-member-removed greeting missing for ${language}`);
    assert.ok(!/href=/i.test(removed.html), `household-member-removed carries no CTA or links in ${language}`);
    assert.ok(!/utm_|unsubscribe|email-opt-out/i.test(removed.html), `household-member-removed carries no tracking or unsubscribe in ${language}`);
    subjects.add(removed.subject);
  }
  assert.equal(subjects.size, EMAIL_LANGUAGES.length, "household-member-removed needs its own subject in each language");
}

console.log("Production library renderers verified.");

for (const language of EMAIL_LANGUAGES) {
  const subjects = new Set<string>();
  const ctaUrl = "https://app.wonder.money/en/goals";
  for (const step of ["budget", "card", "portfolio", "goal"] as const) {
    const email = await renderGoalFirstPlanEmail({ language, step, ctaUrl, settingsUrl: "https://app.wonder.money/en/settings?tab=notifications", unsubscribeUrl });
    subjects.add(email.subject);
    assert.equal(email.html.split(marked(ctaUrl, "goal_first_plan")).length - 1, 1);
    assert.ok(email.html.includes(unsubscribeUrl) && email.html.includes("tab=notifications"));
    assert.doesNotMatch(email.subject + email.text, /[€$£]/);
  }
  assert.equal(subjects.size, 4);
}
