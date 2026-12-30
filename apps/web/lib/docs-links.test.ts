import assert from "node:assert/strict";

import { test } from "vitest";

import {
  docsHomeUrl,
  docsPageUrl,
  enableBankingSetupDocsUrl,
  getDocsLink,
} from "./docs-links";
import { instanceConfig } from "./instance";

const docs = instanceConfig.docsUrl;

test("opens a docs page in the app's language", () => {
  assert.equal(getDocsLink("connectBankAccount", "en"), `${docs}/en/docs/accounts-transactions/connect-bank-account`);
  assert.equal(getDocsLink("accountsTransactions", "pt"), `${docs}/pt/docs/accounts-transactions`);
  assert.equal(getDocsLink("portfolioMetrics", "es"), `${docs}/es/docs/portfolio-investments/portfolio-metrics-explained`);
  assert.equal(getDocsLink("selfHosting", "fr"), `${docs}/en/docs/self-hosting`);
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
