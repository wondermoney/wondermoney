// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const pushGtmEvent = vi.fn();
vi.mock("@/lib/gtm", () => ({
  pushGtmEvent: (payload: unknown) => pushGtmEvent(payload),
  getPageType: () => "tools/portugal-porta-65-jovem-calculator",
}));

const { default: Porta65CalculatorComp } = await import("./Porta65CalculatorComp");

afterEach(() => {
  cleanup();
  pushGtmEvent.mockClear();
});

it("shows the example's grant, lists the conditions and tracks one edit with metadata only", () => {
  render(<Porta65CalculatorComp locale="en" />);
  // 1 800 a month, a 900 rent and a T2 in Porto, whose 2027 reference rent is 1 146.62: half the rent back.
  expect(screen.getByText("€450.00", { selector: "#porta65-subsidy" })).toBeTruthy();
  expect(screen.getByText("€450.00", { selector: "#porta65-outOfPocket" })).toBeTruthy();
  expect(screen.getByText("€1,146.62")).toBeTruthy();
  expect(document.getElementById("porta65-condition-age")?.textContent).toContain("Met.");
  expect(document.getElementById("porta65-condition-effortRate")?.textContent).toContain("50.0%");
  expect(document.getElementById("porta65-condition-landlord")?.textContent).toContain("Confirm");
  // Every line the panel prints is interpolated: no placeholder reaches the page.
  expect(document.body.textContent).not.toContain("{{");
  expect(pushGtmEvent).not.toHaveBeenCalled();

  const income = screen.getByRole("spinbutton", { name: /gross monthly income/ });
  fireEvent.change(income, { target: { value: "" } });
  expect(income.getAttribute("aria-invalid")).toBe("true");
  expect(screen.queryByText("€450.00", { selector: "#porta65-subsidy" })).toBeNull();
  expect(screen.getByText("Check the marked fields to see the estimate.")).toBeTruthy();

  fireEvent.change(income, { target: { value: "1800" } });
  expect(pushGtmEvent).toHaveBeenCalledExactlyOnceWith({
    event: "tool_used",
    tool: "porta65",
    page_type: "tools/portugal-porta-65-jovem-calculator",
  });
});

it("stops the grant and says why when a condition the programme requires fails", () => {
  render(<Porta65CalculatorComp locale="en" />);

  fireEvent.change(screen.getByRole("spinbutton", { name: "Monthly rent" }), { target: { value: "1200" } });

  expect(document.getElementById("porta65-condition-effortRate")?.textContent).toContain("Not met.");
  expect(screen.getByText("No grant with these figures")).toBeTruthy();
  expect(screen.getByText("€1,200.00", { selector: "#porta65-outOfPocket" })).toBeTruthy();
});

it("follows the household's ages as people are added and removed", () => {
  render(<Porta65CalculatorComp locale="en" />);

  // The example's couple and child: two people may rent up to T2 and the third allows T3.
  expect(screen.getByLabelText("Age of person 1")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Remove person 2" }));
  expect(screen.queryByLabelText("Age of person 2")).toBeNull();
  expect(document.getElementById("porta65-condition-age")?.textContent).toContain("Met.");

  fireEvent.click(screen.getByRole("button", { name: "Add a person" }));
  fireEvent.change(screen.getByLabelText("Age of person 2"), { target: { value: "40" } });
  expect(document.getElementById("porta65-condition-age")?.textContent).toContain("Not met.");
});

it("takes the reference rent by hand for a municipality the table does not have", () => {
  render(<Porta65CalculatorComp locale="en" />);

  fireEvent.change(screen.getByLabelText("Municipality"), { target: { value: "" } });
  fireEvent.change(screen.getByRole("spinbutton", { name: /Reference rent for the municipality/ }), {
    target: { value: "900" },
  });

  expect(screen.getByText(/The reference rent you entered/)).toBeTruthy();
});

it("updates the reference rent and the minimum wage with the year of the application", () => {
  render(<Porta65CalculatorComp locale="en" />);
  const note = () => document.getElementById("porta65-reference-source")?.textContent;
  expect(note()).toContain("€1,146.62");
  expect(note()).toContain("raised by 2.56%");
  expect(document.getElementById("porta65-condition-incomeRmmg")?.textContent).toContain("€3,880.00");

  fireEvent.change(screen.getByLabelText("Year of the application"), { target: { value: "2026" } });
  expect(note()).toContain("€1,118.00");
  expect(note()).not.toContain("2.56%");
  expect(document.getElementById("porta65-condition-incomeRmmg")?.textContent).toContain("€3,680.00");
});
