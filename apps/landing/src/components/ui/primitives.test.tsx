// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Checkbox, CheckboxField, ToggleChip } from "./checkbox";
import { DateField } from "./dateField";
import { Disclosure } from "./disclosure";
import { Field, fieldDescribedBy } from "./field";
import { RadioGroup } from "./radioGroup";
import { SelectField } from "./selectField";
import { ToggleGroup } from "./toggleGroup";

afterEach(cleanup);

describe("Field and fieldDescribedBy", () => {
  it("combines error and help ids in aria-describedby order", () => {
    expect(fieldDescribedBy("rate", {})).toEqual({
      errorId: undefined,
      helpId: undefined,
      describedBy: undefined,
    });
    expect(fieldDescribedBy("rate", { help: "Annual rate" })).toEqual({
      errorId: undefined,
      helpId: "rate-help",
      describedBy: "rate-help",
    });
    expect(fieldDescribedBy("rate", { error: "Required", help: "Annual rate" })).toEqual({
      errorId: "rate-error",
      helpId: "rate-help",
      describedBy: "rate-error rate-help",
    });
  });

  it("renders label, error and help using FieldMessage", () => {
    render(
      <Field id="demo" label="Amount" help="Gross monthly amount" error="Must be positive">
        <span data-testid="control">control</span>
      </Field>,
    );
    expect(screen.getByText("Amount").getAttribute("for")).toBe("demo");
    expect(document.getElementById("demo-error")?.textContent).toBe("Must be positive");
    expect(document.getElementById("demo-help")?.textContent).toBe("Gross monthly amount");
  });
});

describe("SelectField", () => {
  it("renders labelled options and wires error + help via aria-describedby", () => {
    const onChange = vi.fn();
    render(
      <SelectField
        id="region"
        label="Region"
        value="mainland"
        options={[
          { value: "mainland", label: "Mainland" },
          { value: "madeira", label: "Madeira" },
        ]}
        onChange={onChange}
        help="Pick your tax region"
        error="Invalid region"
      />,
    );

    const select = screen.getByLabelText<HTMLSelectElement>("Region");
    expect(select.value).toBe("mainland");
    expect(select.getAttribute("aria-invalid")).toBe("true");
    expect(select.getAttribute("aria-describedby")).toBe("region-error region-help");

    fireEvent.change(select, { target: { value: "madeira" } });
    expect(onChange).toHaveBeenCalledWith("madeira");
  });
});

describe("DateField", () => {
  it("renders a labelled date input with consistent error and help wiring", () => {
    const onChange = vi.fn();
    render(
      <DateField
        id="start"
        label="Start date"
        value="2026-01-15"
        onChange={onChange}
        help="Contract start"
        error="Must precede end date"
      />,
    );

    const input = screen.getByLabelText<HTMLInputElement>("Start date");
    expect(input.type).toBe("date");
    expect(input.value).toBe("2026-01-15");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBe("start-error start-help");

    fireEvent.change(input, { target: { value: "2026-03-01" } });
    expect(onChange).toHaveBeenCalledWith("2026-03-01");
  });
});

describe("Checkbox, CheckboxField and ToggleChip", () => {
  it("toggles CheckboxField and links help text", () => {
    const onChange = vi.fn();
    render(
      <CheckboxField
        id="joint"
        label="Joint filing"
        description="Combine both incomes"
        help="Optional for couples"
        checked={false}
        onChange={onChange}
      />,
    );

    const box = screen.getByRole<HTMLInputElement>("checkbox", { name: /Joint filing/ });
    expect(box.checked).toBe(false);
    expect(box.getAttribute("aria-describedby")).toBe("joint-help");

    fireEvent.click(box);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("renders base Checkbox and ToggleChip as native checkboxes", () => {
    const onCheck = vi.fn();
    const onChip = vi.fn();
    render(
      <>
        <Checkbox aria-label="Standalone" checked={false} onChange={(e) => onCheck(e.currentTarget.checked)} />
        <ToggleChip id="green" label="100% renewable" checked={true} onChange={onChip} />
      </>,
    );

    fireEvent.click(screen.getByRole("checkbox", { name: "Standalone" }));
    expect(onCheck).toHaveBeenCalledWith(true);

    const chip = screen.getByRole<HTMLInputElement>("checkbox", { name: "100% renewable" });
    expect(chip.checked).toBe(true);
    fireEvent.click(chip);
    expect(onChip).toHaveBeenCalledWith(false);
  });
});

describe("RadioGroup", () => {
  it.each(["pills", "segmented", "cards", "list"] as const)("supports %s variant with native radio semantics", (variant) => {
    const onChange = vi.fn();
    render(
      <RadioGroup
        name={`mode-${variant}`}
        legend="Filing mode"
        value="a"
        variant={variant}
        options={[
          { value: "a", label: "Single", description: "One holder" },
          { value: "b", label: "Joint", description: "Two holders" },
        ]}
        onChange={onChange}
        help="Choose a mode"
      />,
    );

    const radioB = screen.getByRole<HTMLInputElement>("radio", { name: /Joint/ });
    expect(radioB.checked).toBe(false);
    fireEvent.click(radioB);
    expect(onChange).toHaveBeenCalledWith("b");
  });
});

describe("ToggleGroup", () => {
  it("renders pressed toggle buttons inside a labelled group", () => {
    const onChange = vi.fn();
    render(
      <ToggleGroup
        ariaLabel="Months"
        value={6}
        options={[
          { value: 3, label: "3" },
          { value: 6, label: "6" },
        ]}
        onChange={onChange}
        mono
      />,
    );

    expect(screen.getByRole("group", { name: "Months" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "6" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "3" }));
    expect(onChange).toHaveBeenCalledWith(3);
  });
});

describe("Disclosure", () => {
  it("renders summary and collapsible content", () => {
    render(
      <Disclosure summary="Details" variant="card">
        <p>Hidden panel body</p>
      </Disclosure>,
    );

    expect(screen.getByText("Details")).toBeTruthy();
    expect(screen.getByText("Hidden panel body")).toBeTruthy();
  });
});
