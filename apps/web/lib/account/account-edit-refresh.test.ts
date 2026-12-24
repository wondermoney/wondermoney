import assert from "node:assert/strict";

import { test } from "vitest";

import {
  ACCOUNT_SCREENS,
  inScreenOrder,
  MEMBER_SPENDING_SCREENS,
  type Screen,
  screensRefetchedBy,
} from "@/lib/query/refetch-test-utils";

import {
  type AccountEditSaved,
  refreshAfterAccountEdit,
} from "./account-edit-refresh";

const nothing: AccountEditSaved = {
  account: false,
  cardCycle: false,
  joint: false,
  sharing: false,
  ownership: false,
};

async function assertRefreshesOnce(saved: AccountEditSaved, screens: Screen[]) {
  const { refetched, twice } = await screensRefetchedBy((qc) =>
    refreshAfterAccountEdit(qc, "7", saved),
  );
  assert.deepEqual(twice, []);
  assert.deepEqual(refetched, inScreenOrder(screens));
}

const ROW: Screen[] = [
  "accounts",
  "account",
  "cardStatements",
  "cardStatementDetail",
  "cardSummaries",
];

const INSTALLMENTS: Screen[] = [
  "installmentPlans",
  "billsCalendar",
  "accountForecast",
];

test("a new card cycle also refreshes the card's installments wherever they are projected", async () => {
  await assertRefreshesOnce({ ...nothing, account: true, cardCycle: true }, [
    ...ROW,
    ...INSTALLMENTS,
  ]);
  await assertRefreshesOnce(
    { ...nothing, account: true, cardCycle: true, joint: true },
    [...ROW, ...MEMBER_SPENDING_SCREENS, "netWorthHistory", ...INSTALLMENTS],
  );
});

test("a rename or another card setting refreshes the accounts list, the account, its statements and Home's cards", async () => {
  await assertRefreshesOnce({ ...nothing, account: true }, ROW);
});

test("a failed save still refreshes the account, in case a step before it went through", async () => {
  await assertRefreshesOnce(nothing, ROW);
});

test("the joint flag moves every total read per member, net worth among them, not Home's insights", async () => {
  await assertRefreshesOnce({ ...nothing, account: true, joint: true }, [
    ...ROW,
    ...MEMBER_SPENDING_SCREENS,
    "netWorthHistory",
  ]);
});

test("a joint flag that did not save refreshes only the account", async () => {
  await assertRefreshesOnce({ ...nothing, joint: true }, ROW);
});

test("ownership shares move net worth today and over time", async () => {
  await assertRefreshesOnce({ ...nothing, account: true, ownership: true }, [
    ...ROW,
    "netWorth",
    "netWorthHistory",
  ]);
});

test("the joint flag and ownership together refresh each screen once", async () => {
  await assertRefreshesOnce(
    { ...nothing, account: true, joint: true, ownership: true },
    [...ROW, ...MEMBER_SPENDING_SCREENS],
  );
});

test("sharing moves everything an account feeds, each screen once, whatever else saved", async () => {
  await assertRefreshesOnce(
    { account: true, cardCycle: true, joint: true, sharing: true, ownership: true },
    ACCOUNT_SCREENS,
  );
});
