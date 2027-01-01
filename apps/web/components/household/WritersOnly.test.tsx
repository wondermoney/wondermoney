// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { WritersOnly } from "./WritersOnly";

const household = vi.hoisted(() => ({
  query: {} as { data?: object; isError: boolean },
}));
vi.mock("@/lib/api/household/useHousehold", () => ({
  default: () => household.query,
}));

afterEach(cleanup);

const as = (role: string) => ({
  viewerAppuserKey: 1,
  members: [{ appuserKey: 1, role }],
});

function show(query: { data?: object; isError: boolean }) {
  household.query = query;
  render(
    <WritersOnly>
      <button type="button">Add</button>
    </WritersOnly>,
  );
}
/** By role: what can be seen, focused and read out. */
const offered = () => screen.queryByRole("button", { name: "Add" });
/** By text: whether its place is kept. */
const inPlace = () => screen.queryByText("Add");

test.each(["owner", "member"])("offers the change to the household's %s", (role) => {
  show({ data: as(role), isError: false });
  expect(offered()).toBeTruthy();
});

test("offers a viewer nothing and leaves no gap", () => {
  show({ data: as("viewer"), isError: false });
  expect(inPlace()).toBeNull();
});

test("keeps the place, and offers nothing, until the household has loaded", () => {
  show({ isError: false });
  expect(offered()).toBeNull();
  expect(inPlace()).toBeTruthy();
});

test("offers nothing when the household could not be loaded", () => {
  show({ isError: true });
  expect(inPlace()).toBeNull();
});

test("a failed refresh keeps the last answer", () => {
  show({ data: as("member"), isError: true });
  expect(offered()).toBeTruthy();
  cleanup();
  show({ data: as("viewer"), isError: true });
  expect(inPlace()).toBeNull();
});
