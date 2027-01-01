// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, test, vi } from "vitest";

import { RadioCardGroup, RadioInput, SegmentedRadioGroup } from "./radio";

afterEach(cleanup);

test("RadioInput renders a native radio button and forwards change events", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(
    <label>
      <RadioInput
        name="choice"
        value="a"
        checked={false}
        onChange={onChange}
      />
      Option A
    </label>,
  );

  await user.click(screen.getByRole("radio", { name: "Option A" }));
  assert.equal(onChange.mock.calls.length, 1);
});

test("RadioCardGroup renders labelled cards and calls onChange with the selected value", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(
    <RadioCardGroup
      name="cost-basis"
      legend="Cost basis"
      value="fifo"
      onChange={onChange}
      options={[
        { value: "fifo", label: "FIFO", description: "First in, first out" },
        { value: "average", label: "Average", description: "Weighted average" },
      ]}
    />,
  );

  const avg = screen.getByRole<HTMLInputElement>("radio", { name: /Average/ });
  assert.equal(avg.checked, false);
  await user.click(avg);
  assert.deepEqual(onChange.mock.calls, [["average"]]);
});

test("SegmentedRadioGroup renders options inside a fieldset and updates selection", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(
    <SegmentedRadioGroup
      name="split-method"
      legend="Split method"
      value="equal"
      onChange={onChange}
      options={[
        { value: "equal", label: "Equally" },
        { value: "amounts", label: "By amount" },
      ]}
    />,
  );

  await user.click(screen.getByRole("radio", { name: "By amount" }));
  assert.deepEqual(onChange.mock.calls, [["amounts"]]);
});
