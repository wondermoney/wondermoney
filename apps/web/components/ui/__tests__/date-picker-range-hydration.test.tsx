// @vitest-environment jsdom
import assert from "node:assert/strict";

import { NextIntlClientProvider } from "next-intl";
import { act } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { test } from "vitest";

import messages from "../../../messages/en/common.json";
import DatePickerRange from "../DatePickerRange";

test("the date range picker hydrates when a browser is in a different timezone", async () => {
  const value = {
    from: new Date("2026-01-01T00:00:00.000Z"),
    to: new Date("2026-01-31T23:59:59.999Z"),
  };
  const picker = (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <DatePickerRange value={value} onSelect={() => {}} compactOnMobile />
    </NextIntlClientProvider>
  );

  const container = document.createElement("div");
  const previousTimezone = process.env.TZ;
  const hydrationErrors: string[] = [];
  let root: Root | undefined;

  try {
    process.env.TZ = "UTC";
    container.innerHTML = renderToString(picker);
    document.body.appendChild(container);
    assert.equal(
      container.querySelector("button")?.title,
      "Jan 1, 2026 – Jan 31, 2026",
    );

    process.env.TZ = "Europe/Paris";
    assert.equal(value.to.getDate(), 1);
    await act(async () => {
      root = hydrateRoot(container, picker, {
        onRecoverableError: (error) => hydrationErrors.push(String(error)),
      });
    });

    assert.equal(hydrationErrors.length, 0, hydrationErrors.join("\n"));
    assert.equal(
      container.querySelector("button")?.title,
      "Jan 1, 2026 – Feb 1, 2026",
    );
  } finally {
    await act(async () => root?.unmount());
    container.remove();
    if (previousTimezone === undefined) delete process.env.TZ;
    else process.env.TZ = previousTimezone;
  }
});
