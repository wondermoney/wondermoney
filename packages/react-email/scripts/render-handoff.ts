/**
 * Render every preview in `emails/` in every email language and check what a reader would get.
 *
 *   tsx scripts/render-handoff.ts                              # write out/<preview>.<language>.html and .txt
 *   tsx scripts/render-handoff.ts --check                      # render and check only
 *   tsx scripts/render-handoff.ts --check --update-snapshots   # rewrite snapshots/ (`pnpm snapshots`)
 *
 * The check fails when:
 *  - a template in `src/templates/` has no preview in `emails/`, so an email can ship without
 *    anyone having looked at it;
 *  - a preview renders empty, declares another language than its copy, or leaks a value that was
 *    never filled in ("undefined", "NaN", "[object Object]", a `[[PLACEHOLDER]]`);
 *  - a tracked email (budget alert, weekly summary, monthly story) loses its `next` path or UTM
 *    parameters;
 *  - what the API would send for a preview (the subject, preheader and plain text its `render*`
 *    function returns, in every language) differs from `snapshots/<preview>.txt`. The snapshots are
 *    committed, so a change to an email's words shows up in review as a diff of what readers get;
 *    after an intended change, `pnpm snapshots` rewrites them.
 *
 * Each preview is rendered in its own language, then once more in each of the other languages:
 * `pnpm export` is the way to read an email in a language that has no preview of its own.
 */
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";

import { render } from "@react-email/render";
import { createElement, type ComponentType } from "react";

import {
  renderAccountDeletedEmail,
  renderAccountSharedEmail,
  renderActivationNudgeEmail,
  renderApiTokenExpiryEmail,
  renderBankKeyWaitingNudgeEmail,
  renderBankRecoveryEmail,
  renderBankSyncAlertEmail,
  renderBudgetThresholdAlert,
  renderCreditCardDueReminderEmail,
  renderDataExportReadyEmail,
  renderEmailVerificationEmail,
  renderFirstTransactionsNudgeEmail,
  renderHouseholdInviteEmail,
  renderInternalAlertEmail,
  renderMonthlyStory,
  renderPasswordResetEmail,
  renderSecurityAlertEmail,
  renderWeeklyInsights,
  renderWelcomeEmail,
  type RenderedEmail,
} from "../src/index";
import { getBudgetThresholdPreheader, getBudgetThresholdSubject } from "../src/templates/budget-threshold-alert";
import type { TransactionalEmailLanguage } from "../src/types";

const LANGUAGES: readonly TransactionalEmailLanguage[] = ["en", "pt", "es", "it"];
const isCheck = process.argv.includes("--check");
const updateSnapshots = process.argv.includes("--update-snapshots");
const root = resolve(import.meta.dirname, "..");
const outputDirectory = resolve(process.cwd(), "out");
const snapshotDirectory = resolve(root, "snapshots");
const failures: string[] = [];

/** Each template's public render function: what the API calls, so what a reader gets. Each preview's props fit its own template. */
const RENDERERS: Record<string, (props: any) => Promise<RenderedEmail>> = {
  "account-deleted": renderAccountDeletedEmail,
  "account-shared": renderAccountSharedEmail,
  "activation-nudge": renderActivationNudgeEmail,
  "api-token-expiry": renderApiTokenExpiryEmail,
  "bank-key-waiting-nudge": renderBankKeyWaitingNudgeEmail,
  "bank-recovery": renderBankRecoveryEmail,
  "bank-sync-alert": renderBankSyncAlertEmail,
  "budget-threshold-alert": renderBudgetThresholdAlert,
  "credit-card-due-reminder": renderCreditCardDueReminderEmail,
  "data-export-ready": renderDataExportReadyEmail,
  "email-verification": renderEmailVerificationEmail,
  "first-transactions-nudge": renderFirstTransactionsNudgeEmail,
  "household-invite": renderHouseholdInviteEmail,
  "internal-alert": renderInternalAlertEmail,
  "monthly-story": renderMonthlyStory,
  "password-reset": renderPasswordResetEmail,
  "security-alert": renderSecurityAlertEmail,
  "weekly-insights": renderWeeklyInsights,
  welcome: renderWelcomeEmail,
};

/** The emails whose button carries campaign tracking and the app path it lands on. */
const TRACKED: Record<string, { campaign: string; content: string; next: (language: TransactionalEmailLanguage) => string }> = {
  "budget-threshold-alert": { campaign: "budget_threshold_alert", content: "daily_aggregated_thresholds", next: (l) => `next=%2F${l}%2Fbudgets` },
  "weekly-insights": { campaign: "weekly_insights", content: "completed_lisbon_week", next: (l) => `next=%2F${l}` },
  "monthly-story": { campaign: "monthly_story", content: "monthly_story", next: (l) => `next=%2F${l}%2Freports` },
  "monthly-story-insufficient": { campaign: "monthly_story", content: "monthly_story_insufficient", next: (l) => `next=%2F${l}%2Freports` },
};

const UNFILLED = [/\bundefined\b/, /\bNaN\b/, /\[object Object\]/, /\[\[[A-Z_]+\]\]/, /\bnull\b/];

type Preview = ComponentType<Record<string, unknown>> & { PreviewProps?: Record<string, unknown> };

const previewFiles = (await readdir(resolve(root, "emails"))).filter((file) => file.endsWith(".tsx")).sort();
const templateFiles = (await readdir(resolve(root, "src/templates"))).filter((file) => file.endsWith(".tsx")).sort();

// Every template is rendered by at least one preview.
const previewSources = await Promise.all(previewFiles.map((file) => readFile(resolve(root, "emails", file), "utf8")));
for (const template of templateFiles) {
  const name = basename(template, ".tsx");
  if (!previewSources.some((source) => source.includes(`"../src/templates/${name}"`))) {
    failures.push(`src/templates/${template}: no preview in emails/ renders it`);
  }
  if (!RENDERERS[name]) failures.push(`src/templates/${template}: add its render function to RENDERERS in scripts/render-handoff.ts`);
}

/** The template a preview renders: the one it imports, or the one its parent preview imports (`welcome-pt` → `welcome`). */
const templateOf = (file: string): string | undefined => {
  const source = previewSources[previewFiles.indexOf(file)] ?? "";
  const direct = source.match(/"\.\.\/src\/templates\/([\w-]+)"/)?.[1];
  if (direct) return direct;
  const parent = source.match(/from "\.\/([\w-]+)"/)?.[1];
  return parent ? templateOf(`${parent}.tsx`) : undefined;
};
const snapshots = new Map<string, string[]>();

if (!isCheck) await mkdir(outputDirectory, { recursive: true });

let rendered = 0;
for (const file of previewFiles) {
  const name = basename(file, ".tsx");
  const module = (await import(resolve(root, "emails", file))) as { default?: Preview };
  const Preview = module.default;
  if (!Preview?.PreviewProps) {
    failures.push(`emails/${file}: the default export needs PreviewProps`);
    continue;
  }

  const ownLanguage = Preview.PreviewProps.language as TransactionalEmailLanguage | undefined;
  // Team notices (internal alerts) are English only and take no language.
  const languages = ownLanguage ? [ownLanguage, ...LANGUAGES.filter((l) => l !== ownLanguage)] : ["en" as const];

  for (const language of languages) {
    const props = ownLanguage ? { ...Preview.PreviewProps, language } : Preview.PreviewProps;
    const element = createElement(Preview, props);
    const [html, text] = await Promise.all([render(element, { pretty: true }), render(element, { plainText: true })]);
    const where = `emails/${file} (${language})`;
    rendered += 1;

    if (!text.trim()) failures.push(`${where}: the plain-text output is empty`);
    if (!new RegExp(`<html[^>]*lang="${language}"`).test(html)) failures.push(`${where}: <html> does not declare lang="${language}"`);
    for (const pattern of UNFILLED) {
      if (pattern.test(text)) failures.push(`${where}: the text carries an unfilled value (${pattern})`);
    }

    const tracked = TRACKED[name];
    if (tracked) {
      if (!html.includes(tracked.next(language))) failures.push(`${where}: the CTA lost its next path (${tracked.next(language)})`);
      for (const parameter of ["utm_source=mailjet", "utm_medium=email", `utm_campaign=${tracked.campaign}`, `utm_content=${tracked.content}`]) {
        if (!html.includes(parameter)) failures.push(`${where}: the CTA lost ${parameter}`);
      }
    }

    const renderer = RENDERERS[templateOf(file) ?? ""];
    if (renderer) {
      try {
        const email = await renderer(props);
        const heading = ownLanguage ? `## ${language}` : "## en (team alert, English only)";
        snapshots.set(name, [...(snapshots.get(name) ?? []), [heading, `Subject: ${email.subject}`, `Preheader: ${email.preheader}`, "", email.text.trim(), ""].join("\n")]);
      } catch (error) {
        failures.push(`${where}: its render function refuses the preview props (${(error as Error).message})`);
      }
    } else {
      failures.push(`emails/${file}: cannot tell which template it renders`);
    }

    if (!isCheck) {
      await Promise.all([
        writeFile(resolve(outputDirectory, `${name}.${language}.html`), html),
        writeFile(resolve(outputDirectory, `${name}.${language}.txt`), text),
      ]);
    }
  }
}

// What every preview sends, in every language, matches its committed snapshot.
if (!isCheck && !updateSnapshots) snapshots.clear();
if (updateSnapshots) await mkdir(snapshotDirectory, { recursive: true });
const existingSnapshots = new Set((await readdir(snapshotDirectory).catch(() => [] as string[])).filter((file) => file.endsWith(".txt")));
for (const [name, sections] of snapshots) {
  const file = `${name}.txt`;
  existingSnapshots.delete(file);
  const expected = `# ${name}: subject, preheader and plain text as sent (pnpm snapshots rewrites this file)\n\n${sections.join("\n")}`;
  if (updateSnapshots) {
    await writeFile(resolve(snapshotDirectory, file), expected);
    continue;
  }
  const actual = await readFile(resolve(snapshotDirectory, file), "utf8").catch(() => null);
  if (actual === null) failures.push(`snapshots/${file}: missing; run pnpm snapshots and commit it`);
  else if (actual !== expected) {
    const expectedLines = expected.split("\n");
    const actualLines = actual.split("\n");
    const line = expectedLines.findIndex((text, index) => text !== actualLines[index]);
    failures.push(`snapshots/${file}: what the email sends changed (line ${line + 1}: ${JSON.stringify(actualLines[line] ?? "")} is now ${JSON.stringify(expectedLines[line] ?? "")}); run pnpm snapshots if intended and commit the diff`);
  }
}
for (const stale of isCheck || updateSnapshots ? existingSnapshots : []) {
  if (updateSnapshots) await rm(resolve(snapshotDirectory, stale));
  else failures.push(`snapshots/${stale}: no preview renders it any more; run pnpm snapshots`);
}

// The budget alert's subject and preheader follow the worst state among its items.
const budgetCopyCases = [
  { items: [{ state: "over" as const }, { state: "at_limit" as const }], subject: "Há categorias acima do valor planeado", preheader: "Algumas categorias estão acima do valor planeado para este mês." },
  { items: [{ state: "at_limit" as const }, { state: "near" as const }], subject: "Há categorias que atingiram o valor definido", preheader: "Algumas categorias atingiram o valor definido para este mês." },
  { items: [{ state: "near" as const }], subject: "Há categorias perto do valor definido", preheader: "Algumas categorias estão perto do valor definido para este mês." },
];
for (const copyCase of budgetCopyCases) {
  if (getBudgetThresholdSubject(copyCase.items, "pt") !== copyCase.subject) failures.push("budget-threshold-alert: the subject does not follow the worst state");
  if (getBudgetThresholdPreheader(copyCase.items, "pt") !== copyCase.preheader) failures.push("budget-threshold-alert: the preheader does not follow the worst state");
}

if (failures.length > 0) {
  console.error(`Email render check failed (${failures.length}):\n`);
  for (const failure of failures) console.error(`  • ${failure}`);
  process.exit(1);
}

console.log(
  isCheck
    ? `Rendered ${previewFiles.length} previews covering ${templateFiles.length} templates (${rendered} renders across en, pt, es and it); ${updateSnapshots ? "snapshots rewritten" : "snapshots match"}.`
    : `HTML and TXT for ${previewFiles.length} previews written to ${outputDirectory}`,
);
