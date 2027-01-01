// @vitest-environment jsdom
import assert from "node:assert/strict";

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, test, vi } from "vitest";

import { ReCaptchaProvider, useRecaptchaReload } from "./ReCaptchaProvider";

vi.mock("@/lib/utils/env", () => ({
  env: { NEXT_PUBLIC_APP_URL: "https://app.example.test", NEXT_PUBLIC_RECAPTCHA_SITE_KEY: "site-key" },
}));

afterEach(() => {
  cleanup();
  document.head.innerHTML = "";
});

/** Renders the provider and hands back its reload, as the sign-up form uses it. */
function renderProvider() {
  const handle: { reload: () => void } = { reload: () => {} };
  function Probe() {
    handle.reload = useRecaptchaReload();
    return null;
  }
  render(
    <ReCaptchaProvider>
      <Probe />
    </ReCaptchaProvider>,
  );
  return handle;
}

/** The reCAPTCHA tags in the page (jsdom never downloads them: tests fire their events). */
function scriptTags(): HTMLScriptElement[] {
  return [...document.querySelectorAll<HTMLScriptElement>('script[src*="/recaptcha/api.js"]')];
}

function onlyTag(): HTMLScriptElement {
  const tags = scriptTags();
  assert.equal(tags.length, 1, `expected one reCAPTCHA tag, found ${tags.length}`);
  return tags[0];
}

test("a reload while the script is still downloading adds no second tag", () => {
  const { reload } = renderProvider();
  const first = onlyTag();

  act(() => reload());
  act(() => reload());

  assert.equal(onlyTag(), first);
});

test("a reload after the script failed replaces its tag with one new one", () => {
  const handle = renderProvider();
  const first = onlyTag();

  act(() => {
    first.dispatchEvent(new Event("error"));
  });
  act(() => handle.reload());

  const second = onlyTag();
  assert.notEqual(second, first);
  assert.equal(first.isConnected, false);
  // The new tag is on its way: pressing again does not add a third.
  act(() => handle.reload());
  assert.equal(onlyTag(), second);
});

test("a late load from a replaced tag is ignored", () => {
  const handle = renderProvider();
  const first = onlyTag();
  act(() => {
    first.dispatchEvent(new Event("error"));
  });
  act(() => handle.reload());
  const second = onlyTag();

  // The library's handler is gone from the old tag, so it cannot set the old script up.
  assert.equal(first.onload, null);
  // Nor does its load count for the new tag: once that one fails, a reload still goes ahead.
  act(() => {
    first.dispatchEvent(new Event("load"));
    second.dispatchEvent(new Event("error"));
  });
  act(() => handle.reload());

  const third = onlyTag();
  assert.notEqual(third, second);
});
