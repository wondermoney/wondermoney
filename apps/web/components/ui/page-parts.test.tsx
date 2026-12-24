// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, test } from "vitest";

import { CategoryTile } from "./CategoryTile";
import { DateBlock } from "./DateBlock";

afterEach(cleanup);

const show = (node: ReactNode, locale = "pt") =>
  render(
    <NextIntlClientProvider locale={locale} messages={{}}>
      {node}
    </NextIntlClientProvider>,
  ).container;

test("a date block names its day and month in the reader's language", () => {
  const date = new Date(2026, 11, 22);

  const pt = show(<DateBlock date={date} />).querySelector("time");
  assert.equal(pt?.getAttribute("datetime"), "2026-12-22");
  assert.match(pt?.textContent ?? "", /^22 dez/);

  cleanup();
  assert.match(
    show(<DateBlock date={date} />, "en").textContent ?? "",
    /^22 Dec/,
  );
});

test("a date block shows nothing for a date it cannot read", () => {
  assert.equal(
    show(<DateBlock date={new Date("not a date")} />).textContent,
    "",
  );
});

test("a category tile is on the category's own colour, and a missing category still holds its place", () => {
  const tile = show(
    <CategoryTile
      category={{ name: "FOOD", icon: "cooking-pot", bgColor: "#99f6e4" }}
    />,
  ).firstElementChild as HTMLElement;
  assert.equal(tile.style.getPropertyValue("--category"), "#99f6e4");
  assert.ok(tile.querySelector("svg"));

  cleanup();
  const empty = show(<CategoryTile category={null} />).firstElementChild;
  assert.ok(empty?.querySelector("svg"));
});
