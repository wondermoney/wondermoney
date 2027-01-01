import net, { createServer, type Server, type Socket } from 'node:net';

import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@utils/logger', () => ({ default: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));
// The real nodemailer, with timeouts short enough to wait for.
vi.mock('nodemailer', async (importOriginal) => {
  const actual = (await importOriginal<{ default: typeof import('nodemailer') }>()).default;
  const createTransport = (options: object) => actual.createTransport({ ...options, connectionTimeout: 300, greetingTimeout: 300, socketTimeout: 300 });
  return { default: { ...actual, createTransport } };
});

import { formatAddress } from '../email-address';
import { type OutgoingEmail, sendWithTransport } from '../email-transport';

/**
 * The real nodemailer against a local SMTP server. `email-transport.test.ts` replaces nodemailer,
 * so only this file notices when an update changes the message we send or the error fields
 * `classifySmtpError` reads.
 */

interface SmtpServer { commands: string[]; message: () => string; port: number }

/** How a server answers a command: with a line, or by failing there. */
type Reply = 'close' | 'reset' | 'silence' | (string & {});

const FAILURES = ['close', 'reset', 'silence'];

const open: { server: Server; sockets: Set<Socket> }[] = [];

/**
 * A plain SMTP server. `replies` overrides its answer to a command; `GREETING` is its first line,
 * `HANDSHAKE` what follows its answer to STARTTLS, `BODY` its reaction to the first part of a
 * message and `END` its answer to the whole of one.
 */
async function smtpServer(replies: Record<string, Reply> = {}): Promise<SmtpServer> {
  const commands: string[] = [];
  const sockets = new Set<Socket>();
  let message = '';
  const answers: Record<string, Reply> = { AUTH: '235 ok', DATA: '354 go', EHLO: '250-local\r\n250 AUTH PLAIN', END: '250 queued', GREETING: '220 local', MAIL: '250 ok', QUIT: '221 bye', RCPT: '250 ok', ...replies };
  const server = createServer((socket) => {
    let buffer = '';
    let inData = false;
    let secured = false;
    const answer = (verb: string) => {
      const reply = answers[verb] ?? '502 unknown';
      if (reply === 'close') socket.destroy();
      else if (reply === 'reset') socket.resetAndDestroy();
      else if (reply !== 'silence') socket.write(`${reply}\r\n`);
    };
    sockets.add(socket);
    socket.on('error', () => { /* the client may hang up first */ });
    answer('GREETING');
    socket.on('data', (chunk) => {
      if (secured) { answer('HANDSHAKE'); return; }
      if (inData && answers['BODY']) {
        // Reads no more, so the rest of a large message never leaves the client.
        socket.pause();
        answer('BODY'); return;
      }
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
        secured = verb === 'STARTTLS' && answers['STARTTLS']?.startsWith('220') === true;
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
  vi.restoreAllMocks();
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
    ['a connection closed before any message', { EHLO: 'close' }, { errorCode: 'econnection', retryable: true, type: 'rejected' }],
  ])('reads %s from the error nodemailer throws', async (_case, replies, outcome) => {
    const server = await smtpServer(replies);
    await expect(send(server.port, {}, { SMTP_PASSWORD: 'pw', SMTP_USER: 'mailer' })).resolves.toEqual(outcome);
  });

  // Nodemailer gives up before the login, with an error that has no reply of the server's in it.
  it.each(['', undefined])('names the missing password when SMTP_USER is set and SMTP_PASSWORD is %j', async (password) => {
    const server = await smtpServer();
    await expect(send(server.port, {}, { SMTP_USER: 'mailer', ...(password === undefined ? {} : { SMTP_PASSWORD: password }) }))
      .resolves.toEqual({ errorCode: 'smtp_password_missing', retryable: false, type: 'rejected' });
    expect(server.commands.filter((command) => /^(?:AUTH|MAIL|RCPT)/u.test(command))).toEqual([]);
  });

  it('still sends without a password through a server that asks for no login', async () => {
    const server = await smtpServer({ EHLO: '250 local' });
    await expect(send(server.port, {}, { SMTP_USER: 'mailer' })).resolves.toMatchObject({ type: 'accepted' });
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

const LOGIN = { SMTP_PASSWORD: 'pw', SMTP_USER: 'mailer' };
const STARTTLS = '250-local\r\n250 STARTTLS';
const NOT_SENT = { errorCode: expect.stringMatching(/^(?:econnection|esocket|etimedout|etls)$/u) as string, retryable: true, type: 'rejected' };

describe('losing the connection', () => {
  // Nodemailer reports the same error wherever the connection went, so each stage is tried.
  it.each([
    ['instead of greeting', 'GREETING', {}],
    ['at EHLO', 'EHLO', {}],
    ['at STARTTLS', 'STARTTLS', { EHLO: STARTTLS }],
    ['in the TLS handshake', 'HANDSHAKE', { EHLO: STARTTLS, STARTTLS: '220 go' }],
    ['at the login', 'AUTH', {}],
    ['at MAIL FROM', 'MAIL', {}],
    ['at RCPT TO', 'RCPT', {}],
    ['at DATA', 'DATA', {}],
  ].flatMap(([stage, step, replies]) => FAILURES.map((failure) => [failure, stage, { ...(replies as object), [step as string]: failure }] as const)))(
    'is retried after a %s %s, when the message was not yet sent',
    async (_failure, _stage, replies) => {
      const server = await smtpServer(replies);
      await expect(send(server.port, {}, LOGIN)).resolves.toEqual(NOT_SENT);
      expect(server.message()).toBe('');
    },
  );

  it('is retried when the connection never opens', async () => {
    const connect = vi.spyOn(net, 'connect').mockReturnValue(new net.Socket());
    await expect(send(2525)).resolves.toEqual({ errorCode: 'etimedout', retryable: true, type: 'rejected' });
    expect(connect).toHaveBeenCalled();
  });

  it.each(FAILURES)('is retried after a %s while part of the message is still unsent', async (failure) => {
    const server = await smtpServer({ BODY: failure });
    const attachments = Array.from({ length: 24 }, (_, i) => ({ content: 'A'.repeat(1024 * 1024), contentType: 'application/pdf', filename: `${i}.pdf` }));
    await expect(send(server.port, { attachments })).resolves.toEqual(NOT_SENT);
  });

  it.each(FAILURES)('is not retried after a %s once the whole message was sent, as it may arrive', async (failure) => {
    const server = await smtpServer({ END: failure });
    await expect(send(server.port)).resolves.toEqual({ type: 'unknown' });
    expect(server.message()).toContain('Hello');
  });

  it('is retried when the server answers the whole message with a temporary refusal', async () => {
    const server = await smtpServer({ END: '421 closing' });
    await expect(send(server.port)).resolves.toEqual({ errorCode: 'smtp_421', retryable: true, type: 'rejected' });
  });
});

describe('who a permanent refusal is about', () => {
  const refusal = (code: number, recipient = false, stage = '') => ({ errorCode: `smtp_${code}${stage}`, ...(recipient ? { recipient: true } : {}), retryable: false, type: 'rejected' });
  const PIPELINING = '250-local\r\n250 PIPELINING';

  it.each([550, 551, 553])('blames the recipient for a %i to RCPT TO alone', async (code) => {
    const reply = `${code} no`;
    await expect(send((await smtpServer({ RCPT: reply })).port)).resolves.toEqual(refusal(code, true));
    await expect(send((await smtpServer({ DATA: '503 no recipients', EHLO: PIPELINING, RCPT: reply })).port)).resolves.toEqual(refusal(code, true));

    await expect(send((await smtpServer({ MAIL: reply })).port)).resolves.toEqual(refusal(code, false, '_mail_from'));
    await expect(send((await smtpServer({ DATA: '503 no sender', EHLO: PIPELINING, MAIL: reply, RCPT: '503 no sender' })).port)).resolves.toEqual(refusal(code, false, '_mail_from'));
    await expect(send((await smtpServer({ DATA: reply })).port)).resolves.toEqual(refusal(code));
    await expect(send((await smtpServer({ END: reply })).port)).resolves.toEqual(refusal(code));
    await expect(send((await smtpServer({ GREETING: reply })).port)).resolves.toEqual(refusal(code));
  });

  it.each([
    '550 5.1.1 <person@example.test>: Recipient address rejected: User unknown',
    '550-5.1.1 The email account that you tried to reach does not exist.\r\n550 5.1.1 Try again',
    '550 5.1.10 RESOLVER.ADR.RecipientNotFound; Recipient not found',
    '550 5.2.1 The email account that you tried to reach is disabled',
    '550 No such user here',
    '553 sorry, no mailbox here by that name',
  ])('blames the recipient for %j', async (reply) => {
    await expect(send((await smtpServer({ RCPT: reply })).port)).resolves.toEqual(refusal(Number(reply.slice(0, 3)), true));
  });

  // Postfix and others wait until RCPT TO to refuse a sender or a client, and a relay refuses there too.
  it.each([
    '550 5.1.8 <hello@example.test>: Sender address rejected: Domain not found',
    '553 5.7.1 <hello@example.test>: Sender address rejected: not owned by user mailer',
    '550 5.7.1 Unable to relay',
    '550 5.2.2 Mailbox full',
    '550 relay not permitted',
    '550 Sender verify failed',
    "553 sorry, that domain isn't in my list of allowed rcpthosts (#5.7.1)",
    '550 Authentication required',
  ])('does not blame the recipient for %j', async (reply) => {
    await expect(send((await smtpServer({ RCPT: reply })).port)).resolves.toEqual(refusal(Number(reply.slice(0, 3))));
  });
});
