// @vitest-environment jsdom
import assert from "node:assert/strict";

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { useForm } from "react-hook-form";
import { afterEach, beforeAll, beforeEach, test, vi } from "vitest";

import { FileUploader } from "@/components/ui/FileUploader";
import { Form, FormControl, FormField, FormItem } from "@/components/ui/Form";

import messages from "../../../messages/en/common.json";

const mocks = vi.hoisted(() => ({
  toastError: vi.fn(),
  toastPromise: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { error: mocks.toastError, promise: mocks.toastPromise },
}));

beforeAll(() => {
  URL.createObjectURL ??= () => "blob:preview";
  URL.revokeObjectURL ??= () => {};
});
beforeEach(() => {
  mocks.toastError.mockClear();
  mocks.toastPromise.mockClear();
});
afterEach(cleanup);

const CSV = { "text/csv": [".csv"] };

function renderUploader(props: Partial<React.ComponentProps<typeof FileUploader>>) {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <FileUploader accept={CSV} maxFileCount={1} {...props} />
    </NextIntlClientProvider>,
  );
  const input = document.querySelector("input[type=file]");
  assert.ok(input instanceof HTMLInputElement);
  return input.parentElement as HTMLElement;
}

function drop(target: HTMLElement, files: File[]) {
  fireEvent.drop(target, {
    dataTransfer: {
      files,
      items: files.map((file) => ({ kind: "file", type: file.type, getAsFile: () => file })),
      types: ["Files"],
    },
  });
}

const csv = (name: string) => new File(["date;amount\n"], name, { type: "text/csv" });

test("a drop over the file limit adds no file and says there are too many", async () => {
  const onValueChange = vi.fn();
  const onUpload = vi.fn(async () => {});
  const root = renderUploader({ onValueChange, onUpload });

  drop(root, [csv("january.csv"), csv("february.csv")]);

  await waitFor(() => assert.equal(mocks.toastError.mock.calls.length, 1));
  assert.equal(onValueChange.mock.calls.length, 0);
  assert.equal(onUpload.mock.calls.length, 0);
  assert.equal(screen.queryByText("january.csv"), null);
});

test("a drop within the file limit adds the file and uploads it", async () => {
  const onUpload = vi.fn(async () => {});
  const root = renderUploader({ onUpload });

  drop(root, [csv("january.csv")]);

  await screen.findByText("january.csv");
  assert.equal(mocks.toastError.mock.calls.length, 0);
  assert.equal(mocks.toastPromise.mock.calls.length, 1);
});

/** As in the import dialogs, where the form passes the uploader an id, a description and a ref. */
function UploaderInForm() {
  const form = useForm<{ files: File[] }>({ defaultValues: { files: [] } });
  return (
    <Form {...form}>
      <FormField
        control={form.control}
        name="files"
        render={() => (
          <FormItem>
            <FormControl>
              <FileUploader accept={CSV} />
            </FormControl>
          </FormItem>
        )}
      />
    </Form>
  );
}

test("in a form, Enter and Space open the file picker as a click does", async () => {
  const user = userEvent.setup();
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <UploaderInForm />
    </NextIntlClientProvider>,
  );
  const input = document.querySelector<HTMLInputElement>("input[type=file]");
  assert.ok(input);
  const open = vi.spyOn(input, "click").mockImplementation(() => {});

  await user.tab();
  // Its own text and nothing before it: the hidden file input has an English name.
  const picker = screen.getByRole("button", { name: /^Choose a file/ });
  assert.equal(document.activeElement, picker);
  await user.keyboard("{Enter}");
  assert.equal(open.mock.calls.length, 1);
  await user.keyboard(" ");
  assert.equal(open.mock.calls.length, 2);
  await user.click(picker);
  assert.equal(open.mock.calls.length, 3);
});
