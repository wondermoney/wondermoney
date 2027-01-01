// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { householdQueryKeys } from "@/lib/api/household/queryKeys";

import { WritersOnly } from "./WritersOnly";

const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@/lib/api/api", () => ({ default: api }));

let client: QueryClient;
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => {
  cleanup();
  client.clear();
  api.get.mockReset();
});

const as = (role: string) => ({
  data: { viewerAppuserKey: 1, members: [{ appuserKey: 1, role }] },
});
const neverAnswers = () => new Promise(() => {});

function show() {
  render(
    <QueryClientProvider client={client}>
      <WritersOnly>
        <button type="button">Add</button>
      </WritersOnly>
    </QueryClientProvider>,
  );
}
const readAgain = () =>
  act(async () => {
    await client.refetchQueries({ queryKey: householdQueryKeys.all });
  });
/** By role: what can be seen, focused and read out. */
const offered = () => screen.queryByRole("button", { name: "Add" });
/** By text: whether its place is kept. */
const inPlace = () => screen.queryByText("Add");

test.each(["owner", "member"])("offers the change to the household's %s", async (role) => {
  api.get.mockResolvedValue(as(role));
  show();
  await waitFor(() => expect(offered()).toBeTruthy());
});

test("offers a viewer nothing and leaves no gap", async () => {
  api.get.mockResolvedValue(as("viewer"));
  show();
  await waitFor(() => expect(inPlace()).toBeNull());
});

test("keeps the place, and offers nothing, until the household has loaded", () => {
  api.get.mockImplementation(neverAnswers);
  show();
  expect(offered()).toBeNull();
  expect(inPlace()).toBeTruthy();
});

test("a household that could not be read takes no change away, also while it is read again", async () => {
  api.get.mockRejectedValueOnce(new Error("offline"));
  show();
  await waitFor(() => expect(offered()).toBeTruthy());
  const button = offered();

  api.get.mockImplementation(neverAnswers);
  act(() => {
    void client.refetchQueries({ queryKey: householdQueryKeys.all });
  });
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
  // The same element: a form around it keeps what was typed.
  expect(offered()).toBe(button);
});

test("it goes away once the household says the person can only view", async () => {
  api.get.mockRejectedValueOnce(new Error("offline"));
  show();
  await waitFor(() => expect(offered()).toBeTruthy());

  api.get.mockResolvedValue(as("viewer"));
  await readAgain();
  await waitFor(() => expect(inPlace()).toBeNull());
});

test.each([
  ["member", true],
  ["viewer", false],
])("a failed refresh keeps the last answer for a %s", async (role, isOffered) => {
  api.get.mockResolvedValueOnce(as(role));
  show();
  await waitFor(() => expect(offered() !== null).toBe(isOffered));
  await waitFor(() => expect(inPlace() !== null).toBe(isOffered));

  api.get.mockRejectedValue(new Error("offline"));
  await readAgain();
  expect(inPlace() !== null).toBe(isOffered);
  expect(offered() !== null).toBe(isOffered);
});
