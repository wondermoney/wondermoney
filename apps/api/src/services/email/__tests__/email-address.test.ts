import type { Transporter } from 'nodemailer';
import addressparser from 'nodemailer/lib/addressparser';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { formatAddress } from '../email-address';

/**
 * A display name from the public contact form must stay one mailbox in every header it reaches.
 * Unquoted, `Support <attacker@example.test>, x` put a second address in the Reply-To.
 */

const mocked = vi.hoisted(() => ({ raw: [] as string[], resendSend: vi.fn() }));

vi.mock('resend', () => ({ Resend: vi.fn(function () { return { emails: { send: mocked.resendSend } }; }) }));
// SMTP: nodemailer itself builds the message, through its stream transport instead of a socket.
vi.mock('nodemailer', async (importOriginal) => {
  const actual = (await importOriginal<{ default: typeof import('nodemailer') }>()).default;
  const createTransport = () => {
    const stream: Transporter = actual.createTransport({ buffer: true, newline: 'unix', streamTransport: true });
    return {
      sendMail: async (message: Parameters<Transporter['sendMail']>[0]) => {
        const info = (await stream.sendMail(message)) as { message: Buffer; messageId: string };
        mocked.raw.push(info.message.toString('utf8'));
        return info;
      },
      use: () => { /* the connection's stages are not under test here */ },
    };
  };
  return { default: { ...actual, createTransport } };
});

const HOSTILE_NAMES = [
  'Support <attacker@example.test>, x',
  'Ada\r\nBcc: attacker@example.test',
  'Quote " and \\ backslash',
  'Semi; colon: (comment) @ [brackets]',
  'Lucía Ñandú',
];

const submitter = 'person@example.test';

/** The mailboxes a header value holds, read the way nodemailer reads it. */
const mailboxes = (value: string) => addressparser(value, { flatten: true });

describe('formatAddress', () => {
  it.each(HOSTILE_NAMES)('keeps %j one mailbox, with the address untouched', (name) => {
    const parsed = mailboxes(formatAddress(submitter, name));
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.address).toBe(submitter);
    expect(parsed[0]?.name).toBe(name.replace(/[\r\n]+/gu, ' ').replace(/\s+/gu, ' ').trim());
  });

  it('gives a bare address when there is no name, or only blanks and control characters', () => {
    expect(formatAddress(submitter)).toBe(submitter);
    expect(formatAddress(submitter, ' \r\n\t ')).toBe(submitter);
  });
});

const loadEmail = async (driver: 'resend' | 'smtp') => {
  vi.resetModules();
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('EMAIL_DRIVER', driver);
  vi.stubEnv('RESEND_API_KEY', driver === 'resend' ? 'resend-key' : '');
  vi.stubEnv('SMTP_HOST', 'smtp.example.test');
  vi.stubEnv('EMAIL_FROM', 'hello@example.test');
  vi.stubEnv('SUPPORT_EMAIL', 'support@example.test');
  return import('../email');
};

/** The value of one header in a raw message, with folded lines joined. */
const header = (raw: string, name: string) => {
  const head = raw.split('\n\n')[0]?.replace(/\n[ \t]+/gu, ' ') ?? '';
  return head.split('\n').filter((line) => line.toLowerCase().startsWith(`${name.toLowerCase()}:`)).map((line) => line.slice(name.length + 1).trim());
};

describe('a hostile name on the contact form', () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    mocked.raw.length = 0;
    mocked.resendSend.mockReset();
    mocked.resendSend.mockResolvedValue({ data: { id: '11111111-2222-4333-8444-555555555555' }, error: null });
  });

  it.each(HOSTILE_NAMES)('replies to the submitter alone through Resend (%j)', async (name) => {
    const { sendSupportEmail } = await loadEmail('resend');
    await sendSupportEmail({ email: submitter, message: 'Hello', name });

    const payload = mocked.resendSend.mock.calls[0]?.[0] as { replyTo: string; to: string };
    expect(mailboxes(payload.replyTo).map((mailbox) => mailbox.address)).toEqual([submitter]);
    expect(payload.replyTo).not.toMatch(/[\r\n]/u);
    expect(payload.to).toBe('support@example.test');
  });

  it.each(HOSTILE_NAMES)('replies to the submitter alone through SMTP (%j)', async (name) => {
    const { sendSupportEmail } = await loadEmail('smtp');
    await expect(sendSupportEmail({ email: submitter, message: 'Hello', name })).resolves.toMatchObject({ type: 'accepted' });

    const [raw] = mocked.raw;
    expect(raw).toBeDefined();
    const replyTo = header(raw ?? '', 'Reply-To');
    expect(replyTo).toHaveLength(1);
    expect(mailboxes(replyTo[0] ?? '').map((mailbox) => mailbox.address)).toEqual([submitter]);
    expect(header(raw ?? '', 'Bcc')).toEqual([]);
    expect(header(raw ?? '', 'To').flatMap((value) => mailboxes(value).map((mailbox) => mailbox.address))).toEqual(['support@example.test']);
  });
});
