// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeAll, test, vi } from "vitest";

import type { Category } from "@/lib/api/category/useCategories";

import esCategories from "../messages/es/categories.json";
import esCommon from "../messages/es/common.json";
import frCategories from "../messages/fr/categories.json";
import frCommon from "../messages/fr/common.json";
import itCategories from "../messages/it/categories.json";
import itCommon from "../messages/it/common.json";
import ptCategories from "../messages/pt/categories.json";
import ptCommon from "../messages/pt/common.json";
import { CategoryComboBoxForm } from "./CategoryComboBoxForm";
import CategorySelect from "./CategorySelect";

vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));
// The field's context is the form's business; the trigger's props still reach the button.
vi.mock("./ui/Form", async () => {
  const { Slot } = await import("@radix-ui/react-slot");
  return { FormControl: Slot };
});

const viewport = { desktop: true };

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
  window.matchMedia = ((media: string) => ({
    addEventListener() {},
    matches: viewport.desktop,
    media,
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia;
});

afterEach(() => {
  cleanup();
  viewport.desktop = true;
});

const category = (
  categoryKey: number,
  name: string,
  isSystemCategory: boolean,
  childCategory: Category[] = [],
): Category => ({
  bgColor: "#99f6e4",
  categoryKey,
  childCategory,
  icon: "shield",
  isSystemCategory,
  name,
  textColor: "#000000",
});

const categories = [
  category(1, "DEPENDENTS", true, [category(2, "EDUCATION", true)]),
  category(3, "WELLNESS", true, [category(4, "HEALTH", true)]),
  // A person's own group keeps the name they gave it, even one a system category also has.
  category(5, "Income", false, [category(6, "Side jobs", false)]),
];

const locales = {
  pt: { ...ptCommon, ...ptCategories },
  es: { ...esCommon, ...esCategories },
  it: { ...itCommon, ...itCategories },
  fr: { ...frCommon, ...frCategories },
};
type Locale = keyof typeof locales;

const pickers = {
  CategorySelect: (value?: string) => (
    <CategorySelect
      categories={categories}
      initialValue={value}
      onChange={() => {}}
    />
  ),
  CategoryComboBoxForm: (value?: string) => (
    <CategoryComboBoxForm categories={categories} field={{ value }} />
  ),
};

function renderPicker(
  picker: keyof typeof pickers,
  locale: Locale,
  value?: string,
) {
  render(
    <NextIntlClientProvider locale={locale} messages={locales[locale]}>
      {pickers[picker](value)}
    </NextIntlClientProvider>,
  );
}

const headings = () =>
  [...document.querySelectorAll("[cmdk-group-heading]")].map(
    (heading) => heading.textContent,
  );

for (const picker of Object.keys(pickers) as (keyof typeof pickers)[]) {
  for (const locale of Object.keys(locales) as Locale[]) {
    test(`${picker} names its groups in ${locale}, and keeps a person's own group name`, async () => {
      renderPicker(picker, locale);
      await userEvent.click(screen.getByRole("combobox"));

      const names = locales[locale].categories;
      assert.deepEqual(headings(), [
        names.dependents,
        names.wellness,
        "Income",
      ]);
    });
  }

  for (const desktop of [true, false]) {
    test(`${picker} shows a built-in main category already chosen (${desktop ? "desktop" : "phone"})`, () => {
      viewport.desktop = desktop;
      renderPicker(picker, "pt", "3");

      assert.ok(
        within(screen.getByRole("combobox")).getByText(
          ptCategories.categories.wellness,
        ),
      );
    });
  }

  test(`${picker} still offers no built-in main category to choose`, async () => {
    renderPicker(picker, "pt", "3");
    await userEvent.click(screen.getByRole("combobox"));

    assert.deepEqual(
      screen.getAllByRole("option").map((option) => option.textContent),
      [
        ptCategories.categories.education,
        ptCategories.categories.health,
        "Income",
        "Side jobs",
      ],
    );
  });
}

test("the form picker finds a category by the name it shows", async () => {
  renderPicker("CategoryComboBoxForm", "pt");
  await userEvent.click(screen.getByRole("combobox"));
  await userEvent.type(
    screen.getByPlaceholderText(ptCommon["search-category"]),
    ptCategories.categories.health,
  );

  assert.ok(
    screen.getByRole("option", { name: ptCategories.categories.health }),
  );
});

test.each([true, false])("a rule can change from one built-in main category to another (desktop=%s)", async (desktop) => {
  viewport.desktop = desktop;
  const onChange = vi.fn();
  render(
    <NextIntlClientProvider locale="pt" messages={locales.pt}>
      <CategorySelect
        categories={categories}
        includeSystemParents
        initialValue="3"
        onChange={onChange}
      />
    </NextIntlClientProvider>,
  );
  const trigger = screen.getByRole("combobox");
  assert.ok(within(trigger).getByText(ptCategories.categories.wellness));
  await userEvent.click(trigger);
  await userEvent.click(
    screen.getByRole("option", { name: ptCategories.categories.dependents }),
  );
  assert.equal(onChange.mock.calls[0]?.[0], "1");
  assert.ok(within(trigger).getByText(ptCategories.categories.dependents));
});
