// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { ReactElement } from "react";
import { FormProvider, useForm } from "react-hook-form";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { ComboBox, ComboBoxForm } from "@/components/ui/combobox";
import { ComboboxCreatable } from "@/components/ui/combobox-creatable";
import { ComboBoxMulti } from "@/components/ui/combobox-multi";
import { VirtualizedCombobox } from "@/components/ui/combobox-virtualized";
import { FormField, FormItem } from "@/components/ui/Form";

import messages from "../../../messages/pt/common.json";

const screenSize = vi.hoisted(() => ({ desktop: true }));
vi.mock("@/lib/utils/useMediaQuery", () => ({
  useMediaQuery: () => screenSize.desktop,
}));

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
});
beforeEach(() => {
  screenSize.desktop = true;
});
afterEach(cleanup);

const options = ["Um", "Dois", "Três"].map((label) => ({
  label,
  value: label,
}));

function InForm() {
  const form = useForm<{ pick: string }>({ defaultValues: { pick: "" } });
  return (
    <FormProvider {...form}>
      <FormField
        control={form.control}
        name="pick"
        render={({ field }) => (
          <FormItem>
            <ComboBoxForm field={field} options={options} onSelect={() => {}} />
          </FormItem>
        )}
      />
    </FormProvider>
  );
}

const show = (picker: ReactElement) =>
  render(
    <NextIntlClientProvider locale="pt" messages={messages}>
      {picker}
    </NextIntlClientProvider>,
  );

/** Everything a picker with no texts of its own shows: closed, open, and with nothing found. */
async function wordsOf(picker: ReactElement) {
  const user = userEvent.setup();
  show(picker);
  const trigger = screen.getByRole("combobox");
  const closed = trigger.textContent;
  await user.click(trigger);
  const search = await screen.findByPlaceholderText(/./);
  const placeholder = search.getAttribute("placeholder");
  await user.type(search, "zzz");
  return { closed, empty: document.body.textContent, placeholder };
}

test.each([true, false])(
  "the pickers speak the reader's language (desktop: %s)",
  async (desktop) => {
    screenSize.desktop = desktop;
    const nothing = expect.stringContaining("Sem resultados");
    expect(
      await wordsOf(<ComboBox options={options} onSelect={() => {}} />),
    ).toEqual({
      closed: "Selecionar opção",
      empty: nothing,
      placeholder: "Procurar",
    });
    cleanup();
    expect(await wordsOf(<InForm />)).toEqual({
      closed: "Selecionar opção",
      empty: nothing,
      placeholder: "Procurar",
    });
    cleanup();
    expect(
      await wordsOf(<ComboBoxMulti options={options} onSelect={() => {}} />),
    ).toEqual({
      closed: "Selecionar opção",
      empty: nothing,
      placeholder: "Procurar",
    });
    cleanup();
    expect(await wordsOf(<VirtualizedCombobox options={options} />)).toEqual({
      closed: "Procurar",
      empty: nothing,
      placeholder: "Procurar",
    });
    cleanup();
    expect(
      await wordsOf(<ComboboxCreatable options={options} />),
    ).toMatchObject({
      closed: "Selecionar opção",
      placeholder: "Selecionar opção",
    });
  },
);

test.each([true, false])(
  "a filter with several picks counts them in the reader's language (desktop: %s)",
  (desktop) => {
    screenSize.desktop = desktop;
    show(
      <ComboBoxMulti
        options={options}
        defaultValue={options.map(({ value }) => value)}
        onSelect={() => {}}
      />,
    );
    expect(screen.getByRole("combobox").textContent).toBe("3 selecionados");
  },
);
