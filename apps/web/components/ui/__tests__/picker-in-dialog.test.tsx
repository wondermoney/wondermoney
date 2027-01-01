// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render as renderTree,
  waitFor,
} from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { type ReactElement, type ReactNode, useState } from "react";
import { useForm } from "react-hook-form";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vitest";

import { CategoryComboBoxForm } from "@/components/CategoryComboBoxForm";
import CategorySelect from "@/components/CategorySelect";
import CategoryIconPicker from "@/components/settings/CategoryIconPicker";
import { TagPicker } from "@/components/tags/TagPicker";
import { ComboBox, ComboBoxForm } from "@/components/ui/combobox";
import { ComboboxCreatable } from "@/components/ui/combobox-creatable";
import { ComboBoxMulti } from "@/components/ui/combobox-multi";
import { VirtualizedCombobox } from "@/components/ui/combobox-virtualized";
import DatePicker from "@/components/ui/DatePicker";
import { DrawerDialog } from "@/components/ui/dialog-responsive";
import { Form, FormField } from "@/components/ui/Form";
import { MultiSelect } from "@/components/ui/MultiSelect";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";

import common from "../../../messages/en/common.json";
import transactions from "../../../messages/en/transactions.json";

const messages = { ...common, ...transactions };

const screenSize = vi.hoisted(() => ({ isDesktop: true }));

vi.mock("@/lib/utils/useMediaQuery", () => ({
  useMediaQuery: () => screenSize.isDesktop,
}));
vi.mock("@/i18n/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/api/tag/useTags", () => ({
  MAX_TAGS_PER_TRANSACTION: 50,
  tagsKey: ["tags"],
  default: () => ({
    data: { tags: [{ tagKey: 1, name: "Alpha", color: "#112233" }] },
    isLoading: false,
    isError: false,
  }),
  getTags: vi.fn(),
  useCreateTag: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

beforeAll(() => {
  // jsdom lacks the layout APIs that Radix Popper, vaul and cmdk call.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia;
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
});

beforeEach(() => {
  screenSize.isDesktop = true;
  setFormOpen.mockReset();
});

afterEach(cleanup);

const options = [
  { value: "1", label: "Alpha" },
  { value: "2", label: "Beta" },
];
const categories = [
  {
    categoryKey: 1,
    name: "Alpha",
    icon: "circle",
    bgColor: "#112233",
    parentCategoryKey: null,
    children: [],
  },
] as unknown as React.ComponentProps<typeof CategorySelect>["categories"];

/** Every list the app opens from a form, by the component it is written with. */
const pickers: Record<string, ReactElement> = {
  ComboBox: <ComboBox options={options} onSelect={() => {}} />,
  ComboBoxForm: (
    <ComboBoxForm field={{}} options={options} onSelect={() => {}} />
  ),
  ComboboxCreatable: (
    <ComboboxCreatable options={options} onChange={() => {}} />
  ),
  ComboBoxMulti: <ComboBoxMulti options={options} onSelect={() => {}} />,
  VirtualizedCombobox: <VirtualizedCombobox options={options} />,
  CategoryComboBoxForm: (
    <CategoryComboBoxForm field={{}} categories={categories} />
  ),
  CategorySelect: (
    <CategorySelect categories={categories} onChange={() => {}} />
  ),
  TagPicker: <TagPicker value={[]} onChange={() => {}} />,
  MultiSelect: (
    <MultiSelect
      options={options}
      selected={[]}
      onChange={() => {}}
      label="Options"
      placeholder="Options"
      searchPlaceholder="Search"
      emptyText="None"
      clearText="Clear"
      formatSelectedCount={String}
    />
  ),
  DatePicker: <DatePicker onSelect={() => {}} />,
  CategoryIconPicker: <CategoryIconPicker onIconSelect={() => {}} />,
};
const names = Object.keys(pickers);

function Fields({ children }: { children: ReactNode }) {
  const form = useForm();
  return (
    <Form {...form}>
      <input aria-label="note" />
      <div data-testid="picker">
        <FormField name="picker" render={() => <>{children}</>} />
      </div>
    </Form>
  );
}

/** The form's own open state: a closed one stays in the page until its animation ends. */
const setFormOpen = vi.fn();

function InDialog({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(true);
  const onOpenChange = (next: boolean) => {
    setFormOpen(next);
    setOpen(next);
  };
  return (
    <DrawerDialog
      open={open}
      onOpenChange={onOpenChange}
      title="form"
      description="form"
    >
      <Fields>{children}</Fields>
    </DrawerDialog>
  );
}

function InSheet({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(true);
  const onOpenChange = (next: boolean) => {
    setFormOpen(next);
    setOpen(next);
  };
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent>
        <SheetTitle>form</SheetTitle>
        <SheetDescription>form</SheetDescription>
        <Fields>{children}</Fields>
      </SheetContent>
    </Sheet>
  );
}

const render = (tree: ReactElement) =>
  renderTree(
    <NextIntlClientProvider locale="en" messages={messages}>
      <QueryClientProvider client={new QueryClient()}>
        {tree}
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );

const trigger = () =>
  document.querySelector<HTMLElement>("[data-testid=picker] button")!;
const note = () =>
  document.querySelector<HTMLInputElement>("[aria-label=note]");

async function openPicker() {
  fireEvent.click(trigger());
  await waitFor(() => expect(trigger().dataset.state).toBe("open"));
  // Radix starts listening for outside clicks a tick after the list opens.
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
}

function clickOutside() {
  fireEvent.pointerDown(document.body);
  fireEvent.click(document.body);
}

describe.each([
  ["a dialog", InDialog, true],
  ["a sheet", InSheet, true],
  ["a phone drawer", InDialog, false],
] as const)("in %s", (_, Container, isDesktop) => {
  beforeEach(() => {
    screenSize.isDesktop = isDesktop;
  });

  test.each(names)(
    "a click outside an open %s closes the list and keeps the form",
    async (name) => {
      render(<Container>{pickers[name]}</Container>);
      fireEvent.change(note()!, { target: { value: "kept" } });
      await openPicker();

      clickOutside();

      await waitFor(() => expect(trigger()?.dataset.state).not.toBe("open"));
      expect(setFormOpen).not.toHaveBeenCalled();
      expect(note()?.value).toBe("kept");
    },
  );

  test.each(names)(
    "Escape in an open %s closes the list and keeps the form",
    async (name) => {
      render(<Container>{pickers[name]}</Container>);
      fireEvent.change(note()!, { target: { value: "kept" } });
      await openPicker();

      fireEvent.keyDown(document.activeElement!, { key: "Escape" });

      await waitFor(() => expect(trigger()?.dataset.state).not.toBe("open"));
      expect(setFormOpen).not.toHaveBeenCalled();
      expect(note()?.value).toBe("kept");
    },
  );
});

test.each(names)(
  "an open %s on a page leaves the page scrollable and clickable",
  async (name) => {
    render(<Fields>{pickers[name]}</Fields>);
    await openPicker();

    expect(document.body.hasAttribute("data-scroll-locked")).toBe(false);
    expect(document.body.style.pointerEvents).not.toBe("none");
  },
);
