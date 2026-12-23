// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

import commonMessages from "../../messages/en/common.json";
import transactionsMessages from "../../messages/en/transactions.json";
import { TransactionAttachments } from "./TransactionAttachments";

const attachments = vi.hoisted(() => ({
  deleteAsync: vi.fn(),
  data: [] as {
    contentType: string;
    createdAt: string;
    fileName: string;
    sizeBytes: number;
    transactionAttachmentKey: number;
    url: string;
  }[],
  loadFailed: false,
  refetch: vi.fn(),
  uploadAsync: vi.fn(),
  showError: vi.fn(),
}));

const configs = vi.hoisted(() => ({ fileStorage: true }));

vi.mock("@/lib/api/account/useTransactionAttachments", () => ({
  TRANSACTION_ATTACHMENT_MAX_FILES: 10,
  TRANSACTION_ATTACHMENT_MAX_SIZE_BYTES: 10 * 1024 * 1024,
  useDeleteTransactionAttachment: () => ({ mutateAsync: attachments.deleteAsync }),
  useTransactionAttachments: () => ({
    data: attachments.loadFailed ? undefined : attachments.data,
    isError: attachments.loadFailed,
    refetch: attachments.refetch,
  }),
  useUploadTransactionAttachment: () => ({ mutateAsync: attachments.uploadAsync }),
}));
vi.mock("sonner", () => ({ toast: { error: attachments.showError } }));

vi.mock("@/lib/api/configs/useConfigs", () => ({
  default: () => ({ data: { fileStorage: configs.fileStorage } }),
}));

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(cleanup);
beforeEach(() => {
  attachments.data = [];
  attachments.deleteAsync.mockReset();
  attachments.uploadAsync.mockReset();
  attachments.refetch.mockReset();
  attachments.showError.mockReset();
  attachments.loadFailed = false;
  configs.fileStorage = true;
});

function renderSection() {
  return render(
    <NextIntlClientProvider
      locale="en"
      messages={{ ...commonMessages, ...transactionsMessages }}
    >
      <TransactionAttachments transactionKey={7} />
    </NextIntlClientProvider>,
  );
}

describe("transaction attachments", () => {
  test("shows a drop zone and the limits when storage is configured", () => {
    renderSection();

    expect(screen.getByText("Attachments")).toBeTruthy();
    expect(
      screen.getByText("Drag files here, or click to choose"),
    ).toBeTruthy();
  });

  test("is hidden entirely when the server has no file storage", () => {
    configs.fileStorage = false;

    renderSection();

    expect(screen.queryByText("Attachments")).toBeNull();
  });

  test("shows a thumbnail per image and a PDF icon for a document", () => {
    attachments.data = [
      {
        contentType: "image/png",
        createdAt: "2026-07-20T10:00:00.000Z",
        fileName: "receipt.png",
        sizeBytes: 2048,
        transactionAttachmentKey: 1,
        url: "https://storage.test/receipt.png",
      },
      {
        contentType: "application/pdf",
        createdAt: "2026-07-20T10:00:00.000Z",
        fileName: "invoice.pdf",
        sizeBytes: 4096,
        transactionAttachmentKey: 2,
        url: "https://storage.test/invoice.pdf",
      },
    ];

    renderSection();

    expect(screen.getByAltText("receipt.png")).toBeTruthy();
    expect(screen.getByText("invoice.pdf")).toBeTruthy();
    expect(screen.getByTitle("invoice.pdf")).toBeTruthy();
  });

  test("deletes the attachment the person removes", () => {
    attachments.data = [
      {
        contentType: "image/png",
        createdAt: "2026-07-20T10:00:00.000Z",
        fileName: "receipt.png",
        sizeBytes: 2048,
        transactionAttachmentKey: 42,
        url: "https://storage.test/receipt.png",
      },
    ];

    renderSection();

    fireEvent.click(screen.getByRole("button", { name: "Delete receipt.png" }));

    expect(attachments.deleteAsync).toHaveBeenCalledWith(42);
  });

  test("offers to retry the attachment list when it failed to load", async () => {
    attachments.loadFailed = true;
    renderSection();
    expect(screen.queryByText("Drag files here, or click to choose")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: commonMessages["try-again"] }));
    expect(attachments.refetch).toHaveBeenCalledOnce();
  });

  test("attempts the remaining files when one attachment upload fails", async () => {
    attachments.uploadAsync.mockRejectedValueOnce(new Error("First upload failed")).mockResolvedValueOnce(undefined);
    const view = renderSection();
    const first = new File(["first"], "first.pdf", { type: "application/pdf" });
    const second = new File(["second"], "second.pdf", { type: "application/pdf" });
    const input = view.container.querySelector<HTMLInputElement>("input[type=file]")!;
    await userEvent.upload(input, [first, second]);
    await waitFor(() => expect(attachments.uploadAsync.mock.calls).toEqual([[first], [second]]));
    expect(attachments.showError).toHaveBeenCalledOnce();
    expect(attachments.showError).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ description: first.name }),
    );
  });

  test("blocks repeated deletion of the same attachment while it is pending", async () => {
    attachments.data = [{
      contentType: "application/pdf",
      createdAt: "2026-07-20T10:00:00.000Z",
      fileName: "receipt.pdf",
      sizeBytes: 2048,
      transactionAttachmentKey: 42,
      url: "https://storage.test/receipt.pdf",
    }];
    let finish = () => {};
    attachments.deleteAsync.mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));
    renderSection();
    const button = screen.getByRole<HTMLButtonElement>("button", { name: "Delete receipt.pdf" });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(button.disabled).toBe(true);
    expect(attachments.deleteAsync).toHaveBeenCalledOnce();
    await act(async () => finish());
  });
});
