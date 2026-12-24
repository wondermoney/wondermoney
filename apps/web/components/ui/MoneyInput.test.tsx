// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { MoneyInput } from "./MoneyInput";

afterEach(cleanup);

const messages = {
  "amount-expression-result": "Expression result: {amount}",
};

/** A controlled field, the way a form binds it. */
function ControlledMoneyInput({
  onEvaluated,
}: {
  onEvaluated?: (value: string) => void;
}) {
  const [value, setValue] = useState("");
  return (
    <MoneyInput
      aria-label="Amount"
      onChange={(event) => setValue(event.target.value)}
      onEvaluated={onEvaluated}
      value={value}
    />
  );
}

function renderMoneyInput(node: React.ReactElement, locale = "en") {
  return render(
    <NextIntlClientProvider locale={locale} messages={messages}>
      {node}
    </NextIntlClientProvider>,
  );
}

describe("MoneyInput", () => {
  it("hints the decimals of its currency, and leaves a stored amount as it is", () => {
    renderMoneyInput(
      <>
        <MoneyInput aria-label="Yen" currency="JPY" />
        <MoneyInput aria-label="Dinars" currency="KWD" />
        <MoneyInput aria-label="Euros" currency="EUR" />
        <MoneyInput aria-label="Stored" currency="JPY" value={12.345} readOnly />
      </>,
    );

    const field = (label: string) =>
      screen.getByLabelText<HTMLInputElement>(label);
    expect(field("Yen").placeholder).toBe("0");
    expect(field("Dinars").placeholder).toBe("0.000");
    expect(field("Euros").placeholder).toBe("0.00");
    expect(field("Stored").value).toBe("12.345");
  });

  it("shows the quiet result while the text is an expression", async () => {
    const user = userEvent.setup();
    renderMoneyInput(<ControlledMoneyInput onEvaluated={() => {}} />);

    await user.type(screen.getByLabelText("Amount"), "12.40+3.15");

    expect(screen.getByText("= 15.55")).toBeTruthy();
  });

  it("uses the reader's decimal separator in the hint", async () => {
    const user = userEvent.setup();
    renderMoneyInput(
      <ControlledMoneyInput onEvaluated={() => {}} />,
      "pt",
    );

    await user.type(screen.getByLabelText("Amount"), "12,40+3,15");

    expect(screen.getByText("= 15,55")).toBeTruthy();
  });

  it("shows no hint for a plain number", async () => {
    const user = userEvent.setup();
    renderMoneyInput(<ControlledMoneyInput onEvaluated={() => {}} />);

    await user.type(screen.getByLabelText("Amount"), "12.50");

    expect(screen.queryByText(/^= /)).toBeNull();
  });

  it("settles the expression on blur", async () => {
    const user = userEvent.setup();
    const onEvaluated = vi.fn();
    renderMoneyInput(<ControlledMoneyInput onEvaluated={onEvaluated} />);

    await user.type(screen.getByLabelText("Amount"), "12.40+3.15");
    await user.tab();

    expect(onEvaluated).toHaveBeenCalledWith("15.55");
  });

  it("settles the expression on Enter without submitting the form", async () => {
    const user = userEvent.setup();
    const onEvaluated = vi.fn();
    const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());
    renderMoneyInput(
      <form onSubmit={onSubmit}>
        <ControlledMoneyInput onEvaluated={onEvaluated} />
      </form>,
    );

    await user.type(screen.getByLabelText("Amount"), "12.40+3.15");
    await user.keyboard("{Enter}");

    expect(onEvaluated).toHaveBeenCalledWith("15.55");
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("leaves a plain number exactly as typed", async () => {
    const user = userEvent.setup();
    const onEvaluated = vi.fn();
    renderMoneyInput(<ControlledMoneyInput onEvaluated={onEvaluated} />);

    const input = screen.getByLabelText("Amount") as HTMLInputElement;
    await user.type(input, "12.50");
    await user.tab();

    expect(onEvaluated).not.toHaveBeenCalled();
    expect(input.value).toBe("12.50");
  });

  /** A field that stores what it settles, beside the currency it is in. */
  function MoneyForm({ slot = false }: { slot?: boolean }) {
    const [value, setValue] = useState("");
    const [currency, setCurrency] = useState("EUR");
    return (
      <>
        <MoneyInput
          aria-label="Amount"
          {...(slot
            ? { currencySlot: <span>picker</span>, amountCurrency: currency }
            : { currency })}
          onChange={(event) => setValue(event.target.value)}
          onEvaluated={setValue}
          value={value}
        />
        {["EUR", "JPY", "KWD"].map((code) => (
          <button key={code} type="button" onClick={() => setCurrency(code)}>
            {`to ${code}`}
          </button>
        ))}
      </>
    );
  }
  const amountValue = () =>
    screen.getByLabelText<HTMLInputElement>("Amount").value;

  it.each([
    ["EUR", "33.33"],
    ["JPY", "33"],
    ["KWD", "33.333"],
  ])("settles a sum to the decimals of %s, as its hint said", async (code, expected) => {
    const user = userEvent.setup();
    renderMoneyInput(<MoneyForm />);
    await user.click(screen.getByText(`to ${code}`));

    await user.type(screen.getByLabelText("Amount"), "100/3");
    expect(screen.getByText(`= ${expected}`)).toBeTruthy();
    await user.tab();

    expect(amountValue()).toBe(expected);
  });

  it.each([false, true])(
    "works a settled sum out again when its currency changes (own picker: %s)",
    async (slot) => {
      const user = userEvent.setup();
      renderMoneyInput(<MoneyForm slot={slot} />);

      await user.type(screen.getByLabelText("Amount"), "100/3");
      await user.click(screen.getByText("to JPY"));
      expect(amountValue()).toBe("33");

      // From the sum itself, not from the 33 it had become.
      await user.click(screen.getByText("to KWD"));
      expect(amountValue()).toBe("33.333");
      await user.click(screen.getByText("to EUR"));
      expect(amountValue()).toBe("33.33");
    },
  );

  it("leaves a plain number alone when the currency changes, even one typed over a sum", async () => {
    const user = userEvent.setup();
    renderMoneyInput(<MoneyForm />);

    await user.type(screen.getByLabelText("Amount"), "100/3");
    await user.tab();
    await user.clear(screen.getByLabelText("Amount"));
    await user.type(screen.getByLabelText("Amount"), "33.33");
    await user.click(screen.getByText("to JPY"));

    expect(amountValue()).toBe("33.33");
  });

  it("does not evaluate when the field is not opted in", async () => {
    const user = userEvent.setup();
    renderMoneyInput(<ControlledMoneyInput />);

    await user.type(screen.getByLabelText("Amount"), "12.40+3.15");

    expect(screen.queryByText(/^= /)).toBeNull();
  });
});
