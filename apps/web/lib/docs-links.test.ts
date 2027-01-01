import assert from "node:assert/strict";

import { test } from "vitest";

import {
  docsHomeUrl,
  docsPageUrl,
  enableBankingSetupDocsUrl,
  getDocsLink,
  legalLinkSuffix,
} from "./docs-links";
import { instanceConfig } from "./instance";

const docs = instanceConfig.docsUrl;

test("opens a docs page in the app's language", () => {
  assert.equal(getDocsLink("connectBankAccount", "en"), `${docs}/en/docs/accounts-transactions/connect-bank-account`);
  assert.equal(getDocsLink("accountsTransactions", "pt"), `${docs}/pt/docs/accounts-transactions`);
  assert.equal(getDocsLink("portfolioMetrics", "es"), `${docs}/es/docs/portfolio-investments/portfolio-metrics-explained`);
  assert.equal(getDocsLink("selfHosting", "fr"), `${docs}/en/docs/self-hosting`);
  assert.equal(getDocsLink("whatsNew", "pt"), `${docs}/pt/docs/whats-new`);
  assert.equal(getDocsLink("whatsNew", "de"), `${docs}/en/docs/whats-new`);
  assert.equal(getDocsLink("selfHosting", "de"), `${docs}/en/docs/self-hosting`);
});

test("sends Italian through a URL that works before and after the docs have Italian", () => {
  assert.equal(
    enableBankingSetupDocsUrl("it"),
    `${docs}/en/docs/start-here/connect-first-bank-account?lang=it`,
  );
  assert.equal(
    docsPageUrl("self-hosting/configure#email", "it", "https://docs.example.com/"),
    "https://docs.example.com/en/docs/self-hosting/configure?lang=it#email",
  );
});

test("asks the docs front page for the app's language", () => {
  assert.equal(docsHomeUrl("it"), `${docs}/?lang=it`);
  assert.equal(docsHomeUrl("pt"), `${docs}/?lang=pt`);
});

test("identifies only the official English legal pages and their redirects", () => {
  for (const prefix of ["", "/it", "/en"]) {
    const href = `https://docs.wonder.money${prefix}/about/privacy-policy`;
    assert.equal(legalLinkSuffix(href, "it", "in inglese"), " (in inglese)");
    assert.equal(legalLinkSuffix(href, "en", "in English"), "");
  }
  assert.equal(legalLinkSuffix("https://docs.wonder.money/pt/about/terms-of-service", "it", "in inglese"), "");
  assert.equal(legalLinkSuffix("https://example.org/about/privacy-policy", "it", "in inglese"), "");
});
