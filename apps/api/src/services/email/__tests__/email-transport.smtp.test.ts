import { createServer, type Server, type Socket } from 'node:net';

import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@utils/logger', () => ({ default: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));

import { formatAddress } from '../email-address';
import { type OutgoingEmail, sendWithTransport } from '../email-transport';

/**
 * The real nodemailer against a local SMTP server. `email-transport.test.ts` replaces nodemailer,
 * so only this file notices when an update changes the message we send or the error fields
 * `classifySmtpError` reads.
 */

interface SmtpServer { commands: string[]; message: () => string; port: number }

const open: { server: Server; sockets: Set<Socket> }[] = [];

/** A plain SMTP server; `replies` overrides its answer to a command, and `null` drops the connection. */
async function smtpServer(replies: Record<string, null | string> = {}): Promise<SmtpServer> {
  const commands: string[] = [];
  const sockets = new Set<Socket>();
  let message = '';
  const answers: Record<string, null | string> = { AUTH: '235 ok', DATA: '354 go', EHLO: '250-local\r\n250 AUTH PLAIN', END: '250 queued', MAIL: '250 ok', QUIT: '221 bye', RCPT: '250 ok', ...replies };
  const server = createServer((socket) => {
    let buffer = '';
    let inData = false;
    const answer = (verb: string) => {
      const reply = answers[verb];
      if (reply === null) return socket.destroy();
      return socket.write(`${reply ?? '502 unknown'}\r\n`);
    };
    sockets.add(socket);
    socket.on('error', () => { /* the client may hang up first */ });
    socket.write('220 local\r\n');
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      for (;;) {
        const terminator = inData ? '\r\n.\r\n' : '\r\n';
        const end = buffer.indexOf(terminator);
        if (end < 0) return;
        const text = buffer.slice(0, end);
        buffer = buffer.slice(end + terminator.length);
        if (inData) {
          message = text;
          inData = false;
          answer('END');
          continue;
        }
        const verb = text.split(' ')[0] ?? '';
        commands.push(text);
        inData = verb === 'DATA' && answers['DATA']?.startsWith('354') === true;
        answer(verb);
      }
    });
  });
  open.push({ server, sockets });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('The SMTP server has no port');
  return { commands, message: () => message, port: address.port };
}

const close = async ({ server, sockets }: (typeof open)[number]) => {
  for (const socket of sockets) socket.destroy();
  await new Promise<void>((resolve) => { server.close(() => { resolve(); }); });
};

afterEach(async () => {
  await Promise.all(open.splice(0).map(close));
});

const email: OutgoingEmail = {
  from: formatAddress('hello@example.test', 'Família Ñandú'),
  headers: { 'List-Unsubscribe': '<https://api.example.test/opt-out?token=abc>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
  html: '<p>Hello</p>',
  replyTo: formatAddress('support@example.test', 'Support, team'),
  subject: 'Olá, Márta',
  text: 'Hello',
  to: formatAddress('marta+wm@example.test', 'O\'Neil, Jr.'),
};

const send = (port: number, overrides: Partial<OutgoingEmail> = {}, env: Record<string, string> = {}) =>
  sendWithTransport({ ...email, ...overrides }, {}, { EMAIL_DRIVER: 'smtp', SMTP_HOST: '127.0.0.1', SMTP_PORT: String(port), ...env });

describe('sending through a real SMTP connection', () => {
  it('delivers the message to the recipient alone, without TLS or a login', async () => {
    const server = await smtpServer();
    const outcome = await send(server.port);

    expect(outcome).toEqual({ providerMessageIds: [expect.stringMatching(/^<[^@>]+@example\.test>$/u)], type: 'accepted' });
    expect(server.commands.filter((command) => /^(?:AUTH|MAIL|RCPT|STARTTLS)/u.test(command))).toEqual(['MAIL FROM:<hello@example.test>', 'RCPT TO:<marta+wm@example.test>']);
    const headers = (server.message().split('\r\n\r\n')[0] ?? '').replace(/\r\n[ \t]+/gu, ' ').split('\r\n');
    expect(headers).toEqual(expect.arrayContaining([
      'From: =?UTF-8?Q?Fam=C3=ADlia_=C3=91and=C3=BA?= <hello@example.test>',
      'To: "O\'Neil, Jr." <marta+wm@example.test>',
      'Reply-To: "Support, team" <support@example.test>',
      'Subject: =?UTF-8?Q?Ol=C3=A1=2C_M=C3=A1rta?=',
      'List-Unsubscribe: <https://api.example.test/opt-out?token=abc>',
      'List-Unsubscribe-Post: List-Unsubscribe=One-Click',
    ]));
    expect(server.message()).toMatch(/Content-Type: text\/plain[\s\S]+Hello[\s\S]+Content-Type: text\/html[\s\S]+<p>Hello<\/p>/u);
  });

  it('logs in over a connection without TLS, as a mail server on a private network may need', async () => {
    const server = await smtpServer();
    await expect(send(server.port, {}, { SMTP_PASSWORD: 'pw', SMTP_USER: 'mailer' })).resolves.toMatchObject({ type: 'accepted' });
    expect(server.commands).toContain(`AUTH PLAIN ${Buffer.from('\0mailer\0pw').toString('base64')}`);
  });

  it.each([
    ['a refused recipient', { RCPT: '550 no such user' }, { errorCode: 'smtp_550', recipient: true, retryable: false, type: 'rejected' }],
    ['a temporary refusal', { RCPT: '451 try later' }, { errorCode: 'smtp_451', retryable: true, type: 'rejected' }],
    ['a refused message', { END: '554 spam' }, { errorCode: 'smtp_554', retryable: false, type: 'rejected' }],
    ['a wrong password', { AUTH: '535 no' }, { errorCode: 'smtp_535', retryable: false, type: 'rejected' }],
    ['a connection closed before any message', { EHLO: null }, { errorCode: 'econnection', retryable: true, type: 'rejected' }],
  ])('reads %s from the error nodemailer throws', async (_case, replies, outcome) => {
    const server = await smtpServer(replies);
    await expect(send(server.port, {}, { SMTP_PASSWORD: 'pw', SMTP_USER: 'mailer' })).resolves.toEqual(outcome);
  });

  it('retries when nothing listens on the port', async () => {
    const server = await smtpServer();
    await Promise.all(open.splice(0).map(close));
    await expect(send(server.port)).resolves.toEqual({ errorCode: 'esocket', retryable: true, type: 'rejected' });
  });

  // Before nodemailer 11, `person@exa mple.test` went to person@exa and `person@example.test x` to
  // person@example.test. An identity provider's address is the one we do not validate ourselves.
  it.each(['person@exa mple.test', 'person@example.test x', '@example.test'])('sends nothing for the malformed recipient %j instead of repairing it', async (address) => {
    const server = await smtpServer();
    await expect(send(server.port, { to: formatAddress(address, 'Ana') })).resolves.toEqual({ type: 'unknown' });
    expect(server.commands.filter((command) => command.startsWith('RCPT'))).toEqual([]);
    expect(server.message()).toBe('');
  });
});
