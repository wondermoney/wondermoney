// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const pushGtmEvent = vi.fn();
vi.mock("@/lib/gtm", () => ({
  pushGtmEvent: (payload: unknown) => pushGtmEvent(payload),
  getPageType: () => "tools/property-purchase-taxes-calculator",
}));

const { default: PurchaseTaxesCalculatorComp } = await import("./PurchaseTaxesCalculatorComp");

afterEach(() => {
  cleanup();
  pushGtmEvent.mockClear();
});

it("adds the down payment, the taxes, the registration and the bank charges to the deed-day total", () => {
  render(<PurchaseTaxesCalculatorComp locale="en" />);
  expect(screen.getByText("€61,245.10", { selector: "#purchaseTaxes-total" })).toBeTruthy();
  expect(screen.getByText("€259,051.50", { selector: "#purchaseTaxes-cash-total" })).toBeTruthy();
  expect(screen.getByText("€11,245.10 of that is beyond the price: taxes, registration and bank charges.")).toBeTruthy();
  expect(screen.getByText("The mortgage is 80.0% of the lower of price and appraisal.")).toBeTruthy();
  expect(pushGtmEvent).not.toHaveBeenCalled();
});

it("takes the quoted emoluments and charge defaults from the data, with nothing left to interpolate", () => {
  render(<PurchaseTaxesCalculatorComp locale="en" />);
  // The help texts name the published figures, and a new price list can only change them there.
  expect(screen.getByText("€250 to register a purchase (Regulamento Emolumentar, art. 21.º, n.º 2.12).")).toBeTruthy();
  expect(screen.getByText("Another €250 when the bank registers the mortgage at the same time: n.º 2.1 charges €500 for both."))
    .toBeTruthy();
  expect(screen.getByText(/€290 at CGD/)).toBeTruthy();
  expect(screen.getByText(/€230 at CGD and at Millennium bcp/)).toBeTruthy();
  expect(screen.getByText(/€195 at CGD/)).toBeTruthy();
  expect(document.body.textContent).not.toContain("{{");
});

it("keeps a bank charge editable and charges 4% of stamp duty on the commissions", () => {
  render(<PurchaseTaxesCalculatorComp locale="en" />);
  fireEvent.change(screen.getByRole("spinbutton", { name: /Dossier commission/ }), { target: { value: "0" } });
  // 230 € of appraisal plus 195 € of other charges, and 4 % of 425 € of stamp duty.
  expect(screen.getByText("€60,943.50", { selector: "#purchaseTaxes-total" })).toBeTruthy();
  expect(pushGtmEvent).toHaveBeenCalledExactlyOnceWith({
    event: "tool_used", tool: "purchase_taxes", page_type: "tools/property-purchase-taxes-calculator",
  });
});

it("drops the bank, the appraisal and the mortgage stamp duty on a cash purchase", () => {
  render(<PurchaseTaxesCalculatorComp locale="en" />);
  fireEvent.click(screen.getByRole("checkbox", { name: "Paying in cash, with no mortgage" }));
  // The down payment field goes away and the deed day is the price plus the taxes and the deed.
  expect(screen.queryByRole("spinbutton", { name: /Down payment/ })).toBeNull();
  expect(screen.queryByRole("spinbutton", { name: /Dossier commission/ })).toBeNull();
  // One bill, not two: the financed block goes away with its duplicated total.
  expect(screen.queryByText("With a mortgage: cash on the deed day")).toBeNull();
  expect(document.querySelector("#purchaseTaxes-total")).toBeNull();
  expect(document.querySelectorAll("#purchaseTaxes-total, #purchaseTaxes-cash-total")).toHaveLength(1);
  expect(screen.getByText("€259,051.50", { selector: "#purchaseTaxes-cash-total" })).toBeTruthy();
  expect(screen.getByText("€9,051.50 beyond the price: taxes and the registration of the purchase.")).toBeTruthy();

  // Unticking brings the financed bill back beside it, for the comparison.
  fireEvent.click(screen.getByRole("checkbox", { name: "Paying in cash, with no mortgage" }));
  expect(screen.getByText("€61,245.10", { selector: "#purchaseTaxes-total" })).toBeTruthy();
  expect(screen.getByText("€259,051.50", { selector: "#purchaseTaxes-cash-total" })).toBeTruthy();
});

it("rejects a down payment above the price and a blank field, and links the next steps", () => {
  render(<PurchaseTaxesCalculatorComp locale="en" />);
  const price = screen.getByRole("spinbutton", { name: /Purchase price/ });
  fireEvent.change(price, { target: { value: "" } });
  expect(price.getAttribute("aria-invalid")).toBe("true");
  expect(screen.queryByText("€61,245.10")).toBeNull();
  expect(pushGtmEvent).not.toHaveBeenCalled();

  fireEvent.change(price, { target: { value: "100000" } });
  const down = screen.getByRole("spinbutton", { name: /Down payment/ });
  fireEvent.change(down, { target: { value: "120000" } });
  expect(down.getAttribute("aria-invalid")).toBe("true");
  expect(screen.getByText("The down payment cannot be more than the price.")).toBeTruthy();

  fireEvent.change(down, { target: { value: "20000" } });
  expect(screen.getByRole("link", { name: /youth mortgage calculator/ }).getAttribute("href"))
    .toBe("/en/tools/youth-mortgage-calculator-portugal");
  expect(screen.getByRole("link", { name: /savings goal/ }).getAttribute("href"))
    .toBe("/en/tools/savings-goal-calculator");
});

it("keeps the young-buyer exemption as a separate toggle", () => {
  render(<PurchaseTaxesCalculatorComp locale="pt" />);
  fireEvent.change(screen.getByRole("spinbutton", { name: /Preço de compra/ }), { target: { value: "200000" } });
  fireEvent.change(screen.getByRole("spinbutton", { name: /Entrada/ }), { target: { value: "0" } });
  const total = () => document.querySelector("#purchaseTaxes-total")?.textContent;
  const totalBefore = total();
  fireEvent.click(screen.getByRole("checkbox", { name: "Cumpro as condições para jovens" }));
  const totalAfter = total();
  expect(totalAfter).not.toBe(totalBefore);
  // The mortgage stamp duty survives the exemption.
  expect(screen.getByText(/Isenção para jovens aplicada/)).toBeTruthy();
  fireEvent.click(screen.getByRole("radio", { name: "Habitação secundária ou outra" }));
  expect(screen.queryByRole("checkbox", { name: "Cumpro as condições para jovens" })).toBeNull();
});

it("keeps the 2026 bill for a deed signed in 2026 and says which table it uses", () => {
  render(<PurchaseTaxesCalculatorComp locale="en" />);
  expect(screen.getByText(/Tax table for 2027, reviewed on 2027-01-01/)).toBeTruthy();
  fireEvent.click(screen.getByRole("radio", { name: "2026" }));
  expect(screen.getByText("€61,485.64", { selector: "#purchaseTaxes-total" })).toBeTruthy();
  expect(screen.getByText("€259,292.04", { selector: "#purchaseTaxes-cash-total" })).toBeTruthy();
  expect(screen.getByText(/Tax table for 2026, reviewed on 2026-11-19/)).toBeTruthy();
});
