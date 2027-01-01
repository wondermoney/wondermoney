// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const pushGtmEvent = vi.fn();
vi.mock("@/lib/gtm", () => ({
  pushGtmEvent: (payload: unknown) => pushGtmEvent(payload),
  getPageType: () => "tools/portugal-rent-update-calculator",
}));

const { default: RentUpdateCalculatorComp } = await import("./RentUpdateCalculatorComp");

afterEach(() => {
  cleanup();
  pushGtmEvent.mockClear();
});

it("shows the example, validates, and tracks one edit with metadata only", () => {
  render(<RentUpdateCalculatorComp locale="en" />);
  // 800 × 1.0256 = 820.48, and the year's coefficient is shown beside it.
  expect(screen.getByText("€820.48")).toBeTruthy();
  expect(screen.getByText("1.0256")).toBeTruthy();
  expect(screen.getByText("+2.56%")).toBeTruthy();
  expect(screen.getByText("+€245.76")).toBeTruthy();
  expect(screen.getByText("€9,845.76")).toBeTruthy();
  expect(pushGtmEvent).not.toHaveBeenCalled();

  const rent = screen.getByRole("spinbutton", { name: "Rent in force" });
  fireEvent.change(rent, { target: { value: "" } });
  expect(rent.getAttribute("aria-invalid")).toBe("true");
  expect(screen.queryByText("€820.48")).toBeNull();
  expect(pushGtmEvent).not.toHaveBeenCalled();

  fireEvent.change(rent, { target: { value: "800" } });
  fireEvent.change(screen.getByLabelText("Year of the update"), { target: { value: "2024" } });
  // 800 × 1.0694 = 855.52.
  expect(screen.getByText("€855.52")).toBeTruthy();
  expect(pushGtmEvent).toHaveBeenCalledExactlyOnceWith({
    event: "tool_used", tool: "rent_update", page_type: "tools/portugal-rent-update-calculator",
  });
});

it("converts a rent that is not paid monthly", () => {
  render(<RentUpdateCalculatorComp locale="en" />);
  fireEvent.change(screen.getByLabelText("Year of the update"), { target: { value: "2026" } });

  fireEvent.change(screen.getByLabelText("How often the rent is paid"), { target: { value: "quarterly" } });
  expect(screen.getByText("Monthly equivalent")).toBeTruthy();
  // 817.92 a quarter is 272.64 a month, and four payments make 3,271.68 over the year.
  expect(screen.getByText("€272.64")).toBeTruthy();
  expect(screen.getByText("€3,271.68")).toBeTruthy();
});

it("catches up on the years without an update", () => {
  render(<RentUpdateCalculatorComp locale="en" />);
  fireEvent.change(screen.getByLabelText("Year of the update"), { target: { value: "2026" } });

  fireEvent.change(screen.getByLabelText("Update"), {
    target: { value: "accumulated" },
  });
  fireEvent.change(screen.getByLabelText("Year of the last update"), { target: { value: "2023" } });
  // 2024, 2025 and 2026 on 800: 893.58, the product applied and rounded up once.
  expect(screen.getByText("€893.58")).toBeTruthy();
  expect(screen.getByText("1.116971")).toBeTruthy();
  expect(screen.getByText("+11.70%")).toBeTruthy();
  expect(document.getElementById("rentUpdate-year-2024")?.textContent).toContain("1.0694");
  expect(document.getElementById("rentUpdate-year-2026")?.textContent).toContain("1.0224");
});

it("withholds the tenant's IRS and says what reaches the landlord", () => {
  render(<RentUpdateCalculatorComp locale="en" />);
  fireEvent.change(screen.getByLabelText("Year of the update"), { target: { value: "2026" } });

  fireEvent.change(screen.getByLabelText("Who pays the rent"), { target: { value: "company" } });
  expect(screen.getByText("IRS withheld")).toBeTruthy();
  // 25% of 817.92 is 204.48, so 613.44 reaches the landlord.
  expect(screen.getByText("−€204.48")).toBeTruthy();
  expect(screen.getByText("€613.44")).toBeTruthy();

  fireEvent.change(screen.getByLabelText("Who pays the rent"), { target: { value: "companyModerate" } });
  expect(screen.getByText("−€81.79")).toBeTruthy();
  expect(document.getElementById("rentUpdate-moderate")?.textContent).toContain("only covers rent paid up to 31 December 2026");
});

it("withholds 25% on a moderate rent from 2027, and says which article ended the 10%", () => {
  render(<RentUpdateCalculatorComp locale="en" />);
  fireEvent.change(screen.getByLabelText("Who pays the rent"), { target: { value: "companyModerate" } });

  // 25% of 820.48.
  expect(screen.getByText("−€205.12")).toBeTruthy();
  expect(screen.getByText("€615.36")).toBeTruthy();
  const note = document.getElementById("rentUpdate-moderate")?.textContent;
  expect(note).toContain("since 1 January 2027");
  expect(note).toContain("article 106.º, no. 1, of Lei n.º 71-D/2026");
  expect(note).toContain("may still show the old text");

  fireEvent.change(screen.getByLabelText("Who pays the rent"), { target: { value: "company" } });
  expect(document.getElementById("rentUpdate-moderate")).toBeNull();
});

it("withholds nothing when each retention would be under 25 euros", () => {
  render(<RentUpdateCalculatorComp locale="en" />);

  // A 2010 rent keeps its value, so 99.96 at 25% would withhold 24.99: under the threshold.
  fireEvent.change(screen.getByRole("spinbutton", { name: "Rent in force" }), { target: { value: "99.96" } });
  fireEvent.change(screen.getByLabelText("Year of the update"), { target: { value: "2010" } });
  fireEvent.change(screen.getByLabelText("Who pays the rent"), { target: { value: "company" } });

  expect(screen.getByText(/each retention would come to €24.99, under €25.00/)).toBeTruthy();
  expect(screen.getByText(/article 101.º-B no. 1, alínea d\) dispenses it/)).toBeTruthy();
  expect(screen.queryByText("IRS withheld")).toBeNull();
  expect(screen.queryByText("−€24.99")).toBeNull();
});

it("shows the old-rent reference only for a lease signed before 1990", () => {
  render(<RentUpdateCalculatorComp locale="en" />);
  expect(screen.getByText(/1\/15 of the VPT comes to €833.34 a month/)).toBeTruthy();
  expect(screen.getByText(/stays below that reference/)).toBeTruthy();
  expect(screen.getByText(/a compensation of about €33.34 a month/)).toBeTruthy();
  expect(screen.getByText(/Not legal or tax advice/)).toBeTruthy();

  fireEvent.click(screen.getByLabelText("Lease signed before 1990"));
  expect(screen.queryByText(/1\/15 of the VPT/)).toBeNull();
  expect(screen.queryByRole("spinbutton", { name: /Property tax value/ })).toBeNull();
  expect(screen.getByText(/Not legal or tax advice/)).toBeTruthy();
});

it("asks for a positive rent, and says which years it covers", () => {
  render(<RentUpdateCalculatorComp locale="en" />);
  fireEvent.change(screen.getByRole("spinbutton", { name: "Rent in force" }), {
    target: { value: "0" },
  });
  expect(screen.getByText("Enter a positive number.")).toBeTruthy();
  expect(screen.getByText("Check the fields marked to see the estimate.")).toBeTruthy();
});
