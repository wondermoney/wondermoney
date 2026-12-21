import { fireEvent, render, waitFor } from '@testing-library/react-native'
import * as WebBrowser from 'expo-web-browser'
import { I18nextProvider } from 'react-i18next'

import { initMobileI18n } from '@/lib/i18n'

import { TransactionAttachmentsSection } from './transaction-attachments-section'

const mockState = {
  attachments: [] as { transactionAttachmentKey: number; fileName: string; contentType: string; sizeBytes: number; createdAt: string; url: string }[],
  deleteAsync: jest.fn(),
  listFailed: false,
  refetch: jest.fn(),
  pickCamera: jest.fn(),
  pickFiles: jest.fn(),
  storage: true,
  uploadAsync: jest.fn(),
}

jest.mock('@/lib/server/use-instance', () => ({
  useConfirmedFeature: () => mockState.storage,
}))

jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn() }))

jest.mock('./attachment-picker', () => ({
  pickAttachmentFromCamera: () => mockState.pickCamera(),
  pickAttachmentsFromFiles: () => mockState.pickFiles(),
}))

jest.mock('./use-transaction-attachments', () => ({
  classifyAttachmentFailure: () => 'general',
  useDeleteTransactionAttachment: () => ({ mutateAsync: mockState.deleteAsync }),
  useTransactionAttachments: () => ({
    data: mockState.listFailed ? undefined : { attachments: mockState.attachments },
    isError: mockState.listFailed,
    refetch: mockState.refetch,
  }),
  useUploadTransactionAttachment: () => ({ mutateAsync: mockState.uploadAsync }),
}))

async function renderSection(readOnly = false) {
  const i18n = await initMobileI18n('en')
  return render(
    <I18nextProvider i18n={i18n}>
      <TransactionAttachmentsSection readOnly={readOnly} transactionId={7} />
    </I18nextProvider>,
  )
}

describe('TransactionAttachmentsSection', () => {
  beforeEach(() => {
    mockState.attachments = []
    mockState.listFailed = false
    mockState.refetch.mockClear()
    mockState.deleteAsync.mockReset().mockResolvedValue(undefined)
    mockState.pickCamera.mockReset().mockResolvedValue(null)
    mockState.pickFiles.mockReset().mockResolvedValue([])
    mockState.storage = true
    mockState.uploadAsync.mockReset().mockResolvedValue({})
  })

  it('on an account the caller can only view, opens the files and offers nothing to add or delete', async () => {
    mockState.attachments = [{ transactionAttachmentKey: 1, fileName: 'receipt.pdf', contentType: 'application/pdf', sizeBytes: 10, createdAt: '2026-07-17T10:00:00Z', url: 'https://files.example/receipt.pdf' }]
    const view = await renderSection(true)
    expect(view.getByRole('link', { name: /receipt\.pdf/ })).toBeOnTheScreen()
    expect(view.queryByRole('button', { name: /Delete/ })).toBeNull()
    expect(view.queryByRole('button', { name: /Add photo|Choose files/ })).toBeNull()
    mockState.attachments = []
    const empty = await renderSection(true)
    expect(empty.queryByText('Attachments')).toBeNull()
  })

  it('is hidden on a server without file storage', async () => {
    mockState.storage = false
    const view = await renderSection()
    expect(view.queryByText('Attachments')).toBeNull()
  })

  it('lists the files and opens one in the browser', async () => {
    mockState.attachments = [
      { transactionAttachmentKey: 1, fileName: 'invoice.pdf', contentType: 'application/pdf', sizeBytes: 2048, createdAt: '2026-07-20T10:00:00.000Z', url: 'https://storage.test/invoice.pdf' },
    ]
    const view = await renderSection()

    expect(view.getByText('Attachments')).toBeOnTheScreen()
    await fireEvent.press(view.getByLabelText('Open invoice.pdf'))

    expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith('https://storage.test/invoice.pdf')
  })

  it('deletes the file the person removes', async () => {
    mockState.attachments = [
      { transactionAttachmentKey: 41, fileName: 'receipt.png', contentType: 'image/png', sizeBytes: 1024, createdAt: '2026-07-20T10:00:00.000Z', url: 'https://storage.test/receipt.png' },
    ]
    const view = await renderSection()

    await fireEvent.press(view.getByLabelText('Delete receipt.png'))

    expect(mockState.deleteAsync).toHaveBeenCalledWith(41)
  })

  it('takes a photo and uploads it', async () => {
    mockState.pickCamera.mockResolvedValue({ uri: 'file:///tmp/photo.jpg', name: 'photo.jpg', mimeType: 'image/jpeg', sizeBytes: 1024 })
    const view = await renderSection()

    await fireEvent.press(view.getByRole('button', { name: 'Add photo' }))

    expect(mockState.pickCamera).toHaveBeenCalledTimes(1)
    expect(mockState.uploadAsync).toHaveBeenCalledWith({ uri: 'file:///tmp/photo.jpg', name: 'photo.jpg', mimeType: 'image/jpeg', sizeBytes: 1024 })
  })

  it('keeps the other picker closed until the document picker completes', async () => {
    let finish!: (value: []) => void
    mockState.pickFiles.mockImplementation(() => new Promise<[]>((resolve) => { finish = resolve }))
    const view = await renderSection()

    await fireEvent.press(view.getByRole('button', { name: 'Choose files' }))

    expect(view.getByRole('button', { name: 'Choose files' })).toBeDisabled()
    finish([])
    await waitFor(() => expect(view.getByRole('button', { name: 'Add photo' })).toBeEnabled())
    expect(mockState.uploadAsync).not.toHaveBeenCalled()
  })

  it('reports a picker failure and lets the person choose again', async () => {
    mockState.pickFiles.mockRejectedValueOnce(new Error('Picker unavailable'))
    const view = await renderSection()

    await fireEvent.press(view.getByRole('button', { name: 'Choose files' }))

    expect(await view.findByText('Could not finish that. Try again.')).toBeOnTheScreen()
    expect(view.getByRole('button', { name: 'Choose files' })).toBeEnabled()
    expect(mockState.uploadAsync).not.toHaveBeenCalled()
  })

  it('offers to retry the attachment list after a failed lookup', async () => {
    mockState.listFailed = true
    const view = await renderSection(true)

    expect(view.queryByText('No files yet.')).not.toBeOnTheScreen()
    await fireEvent.press(view.getByRole('button', { name: 'Retry' }))

    expect(mockState.refetch).toHaveBeenCalledTimes(1)
  })

  it('chooses files and uploads each one', async () => {
    mockState.pickFiles.mockResolvedValue([
      { uri: 'file:///tmp/a.pdf', name: 'a.pdf', mimeType: 'application/pdf', sizeBytes: 2048 },
      { uri: 'file:///tmp/b.png', name: 'b.png', mimeType: 'image/png', sizeBytes: 1024 },
    ])
    const view = await renderSection()

    await fireEvent.press(view.getByRole('button', { name: 'Choose files' }))

    expect(mockState.uploadAsync).toHaveBeenCalledTimes(2)
  })
})
