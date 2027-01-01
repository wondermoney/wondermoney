// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { useState } from "react";
import { afterEach, beforeAll, test } from "vitest";

import type {
  StatementColumns,
  StatementMapping,
  StatementPreview as Preview,
} from "@/lib/api/account/usePreviewAccountCsvImport";

import messages from "../../messages/en/common.json";
import StatementPreview from "./StatementPreview";

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.scrollIntoView ??= () => {};
});
afterEach(cleanup);

const HEADERS = ["Data", "Descrição", "Saiu", "Entrou", "Tipo"];

/** The pickers of a file nobody could match, holding their mapping as the import does. */
function renderPickers(columns: StatementColumns, ambiguousDirection = false) {
  const latest: { mapping?: StatementMapping } = {};
  function Harness() {
    const [mapping, setMapping] = useState<StatementMapping>({
      columns,
      dateFormat: "DMY",
      decimalSeparator: ",",
      headerRowIndex: 0,
      invertAmounts: false,
    });
    latest.mapping = mapping;
    return (
      <StatementPreview
        aiHidden={false}
        mapping={mapping}
        onMappingChange={setMapping}
        preview={
          {
            ambiguousDirection,
            headers: HEADERS,
            invalidRows: 0,
            sample: [],
            source: "none",
            totalRows: 0,
          } as unknown as Preview
        }
      />
    );
  }
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <Harness />
    </NextIntlClientProvider>,
  );
  return latest;
}

/** A boolean, so a failure does not print the whole DOM element. */
const hasPicker = (name: string) =>
  screen.queryByRole("combobox", { name }) !== null;
const LAYOUT = messages["import-statement-amount-layout"];
const AMOUNT = messages["import-statement-column-amount"];
const DEBIT = messages["import-statement-column-debit"];
const CREDIT = messages["import-statement-column-credit"];

async function choose(name: string, option: string) {
  const user = userEvent.setup();
  await user.click(screen.getByRole("combobox", { name }));
  await user.click(await screen.findByRole("option", { name: option }));
}

test("an unclear direction opens the optional picker for a single amount", async () => {
  const latest = renderPickers({ date: 0, description: 1 }, true);
  assert.ok(screen.getByText(messages["import-statement-ambiguous-direction"]));
  const direction = messages["import-statement-column-direction"];
  await choose(direction, "Tipo");
  assert.equal(latest.mapping?.columns.direction, 4);
  await choose(direction, messages.none);
  assert.equal(latest.mapping?.columns.direction, undefined);
  await choose(direction, "Tipo");
  await choose(LAYOUT, messages["import-statement-amount-two"]);
  assert.equal(latest.mapping?.columns.direction, undefined);
  assert.equal(hasPicker(direction), false);
});

test("money out and money in can be picked when no amount column was found", async () => {
  const latest = renderPickers({ date: 0 });
  assert.equal(hasPicker(AMOUNT), true);

  await choose(LAYOUT, messages["import-statement-amount-two"]);
  assert.equal(hasPicker(AMOUNT), false);
  await choose(DEBIT, "Saiu");
  await choose(CREDIT, "Entrou");

  assert.deepEqual(
    { ...latest.mapping?.columns },
    { credit: 3, date: 0, debit: 2 },
  );

  await choose(LAYOUT, messages["import-statement-amount-one"]);
  assert.equal(hasPicker(AMOUNT), true);
  assert.equal(hasPicker(DEBIT), false);
});

test("clearing the only one of the two columns keeps both pickers", async () => {
  renderPickers({ date: 0, debit: 2 });

  await choose(DEBIT, messages.none);

  assert.equal(hasPicker(DEBIT), true);
  assert.equal(hasPicker(CREDIT), true);
});

test.each([
  ["DMY", "import-statement-ambiguous-dates-dmy"],
  ["MDY", "import-statement-ambiguous-dates-mdy"],
] as const)(
  "dates that could be either say they are read %s, with picked columns too",
  (dateFormat, message) => {
    const mapping: StatementMapping = {
      columns: { amount: 2, date: 0, description: 1 },
      dateFormat,
      decimalSeparator: ",",
      headerRowIndex: 0,
      invertAmounts: false,
    };
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <StatementPreview
          mapping={mapping}
          onMappingChange={() => {}}
          preview={{
            ambiguousDateFormat: true,
            headers: HEADERS,
            invalidRows: 0,
            mapping,
            sample: [],
            source: "person",
            totalRows: 3,
          }}
        />
      </NextIntlClientProvider>,
    );
    assert.ok(screen.getByText(messages[message]));
  },
);
