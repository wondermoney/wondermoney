// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ComponentType } from "react";
import { afterEach, test } from "vitest";

import { currentOpening, isStillOpen } from "@/lib/hooks/use-opening";

import common from "../../../messages/en/common.json";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "../dialog";
import {
  Drawer,
  DrawerContent,
  DrawerTitle,
  DrawerTrigger,
} from "../drawer";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "../sheet";

afterEach(cleanup);

// A form's request key ends with its dialog, so a root that does not tell would keep it.
test.each<[string, ...ComponentType<any>[]]>([
  ["a dialog", Dialog, DialogTrigger, DialogContent, DialogTitle],
  ["a sheet", Sheet, SheetTrigger, SheetContent, SheetTitle],
  ["a drawer", Drawer, DrawerTrigger, DrawerContent, DrawerTitle],
])("%s records each time it is open", (_name, Root, Trigger, Content, Title) => {
  const show = (open?: boolean) => (
    <NextIntlClientProvider locale="en" messages={common}>
      <Root open={open}>
        <Trigger>open</Trigger>
        <Content aria-describedby={undefined}>
          <Title>Title</Title>
        </Content>
      </Root>
    </NextIntlClientProvider>
  );
  // Opened by its parent.
  const { rerender, unmount } = render(show(false));
  assert.equal(currentOpening(), undefined);
  rerender(show(true));
  const first = currentOpening();
  assert.ok(first);
  rerender(show(false));
  assert.equal(isStillOpen(first), false);
  rerender(show(true));
  assert.notEqual(currentOpening(), first);
  unmount();
  assert.equal(currentOpening(), undefined);

  // Opened by its own trigger.
  render(show());
  assert.equal(currentOpening(), undefined);
  fireEvent.click(screen.getByText("open"));
  assert.ok(currentOpening());
  fireEvent.keyDown(document.body, { key: "Escape" });
  assert.equal(currentOpening(), undefined);
});
