/**
 * Render every preview in `emails/` in every email language and check what a reader would get.
 *
 *   tsx scripts/render-handoff.ts           # write out/<preview>.<language>.html and .txt
 *   tsx scripts/render-handoff.ts --check   # render and check only
 *
 * The check fails when:
 *  - a template in `src/templates/` has no preview in `emails/`, so an email can ship without
 *    anyone having looked at it;
 *  - a preview renders empty, declares another language than its copy, or leaks a value that was
 *    never filled in ("undefined", "NaN", "[object Object]", a `[[PLACEHOLDER]]`);
 *  - a tracked email (budget alert, weekly summary, monthly story) loses its `next` path or UTM
 *    parameters.
 *
 * Each preview is rendered in its own language, then once more in each of the other languages:
 * `pnpm export` is the way to read an email in a language that has no preview of its own.
 */
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";

import { render } from "@react-email/render";
import { createElement, type ComponentType } from "react";

import { getBudgetThresholdPreheader, getBudgetThresholdSubject } from "../src/templates/budget-threshold-alert";
import type { TransactionalEmailLanguage } from "../src/types";

const LANGUAGES: readonly TransactionalEmailLanguage[] = ["en", "pt", "es", "it"];
const isCheck = process.argv.includes("--check");
const root = resolve(import.meta.dirname, "..");
const outputDirectory = resolve(process.cwd(), "out");
const failures: string[] = [];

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
}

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

    if (!isCheck) {
      await Promise.all([
        writeFile(resolve(outputDirectory, `${name}.${language}.html`), html),
        writeFile(resolve(outputDirectory, `${name}.${language}.txt`), text),
      ]);
    }
  }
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
    ? `Rendered ${previewFiles.length} previews covering ${templateFiles.length} templates (${rendered} renders across en, pt, es and it).`
    : `HTML and TXT for ${previewFiles.length} previews written to ${outputDirectory}`,
);
