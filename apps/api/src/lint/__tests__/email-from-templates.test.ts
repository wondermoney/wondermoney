import { RuleTester } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, it } from 'vitest';

import { emailFromTemplatesRule } from '../email-from-templates';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({ languageOptions: { parser: tseslint.parser } });
const handBuilt = (field: string) => ({ data: { field }, messageId: 'handBuilt' });

tester.run('wondermoney/email-from-templates', emailFromTemplatesRule, {
  invalid: [
    // A subject written in the API, even after spreading a rendered email.
    { code: 'sendRenderedEmail({ ...rendered, subject: `Hi ${name}`, to });', errors: [handBuilt('subject')] },
    // Quoted and computed keys are the same keys.
    { code: "sendRenderedEmail({ 'html': '<p>Hi</p>', [\"text\"]: 'Hi', [`subject`]: 'Hi', headers: {}, to });", errors: [handBuilt('html'), handBuilt('text'), handBuilt('subject')] },
    // A value from anywhere but the field of the same name.
    { code: 'sendWithTransport({ from, html: rendered.text, subject: rendered.subject, text: rendered.text, to });', errors: [handBuilt('html')] },
    { code: 'sendWithTransport({ from, html, subject: rendered.subject, text: rendered.text, to });', errors: [handBuilt('html')] },
    { code: "sendRenderedEmail({ headers: {}, html: rendered['html'], subject: rendered.subject, text: rendered.text, to });", errors: [handBuilt('html')] },
    // A Resend client's send, and an injected `send`.
    { code: "getResend().emails.send({ from, html: '<p>x</p>', subject: rendered.subject, text: rendered.text, to });", errors: [handBuilt('html')] },
    { code: "await send({ headers, html: rendered.html, subject: 'Your statement', text: rendered.text, to });", errors: [handBuilt('subject')] },
    // A message built ahead of the call, then sent by name.
    { code: "const message = { html: rendered.html, subject: 'Hello', text: rendered.text };\nsendRenderedEmail(message);", errors: [handBuilt('subject')] },
    // Objects typed as a message, however they are typed.
    { code: "const payload: CreateEmailOptions = { from, html: rendered.html, subject: rendered.subject, text: 'plain', to };", errors: [handBuilt('text')] },
    { code: "const payload = { html: rendered.html, subject: rendered.subject, text: `Hi ${name}` } satisfies RenderedEmailInput;", errors: [handBuilt('text')] },
    { code: "const payload = { html: '<b>x</b>', subject: rendered.subject, text: rendered.text } as OutgoingEmail;", errors: [handBuilt('html')] },
    { code: "function build(): RenderedEmailInput { return { headers: {}, html: rendered.html, subject: 'S', text: rendered.text, to }; }", errors: [handBuilt('subject')] },
    { code: "const build = async (): Promise<RenderedEmailInput> => ({ headers: {}, html: rendered.html, subject: rendered.subject, text: 'T', to });", errors: [handBuilt('text')] },
  ],
  valid: [
    // What the API does: send what the template rendered, as it came.
    'sendRenderedEmail({ headers: {}, html: rendered.html, subject: rendered.subject, text: rendered.text, to: { email } });',
    "sendRenderedEmail({ headers, html: rendered.html, replyTo: { email: inbox }, subject: rendered.subject, text: rendered.text, to });",
    // A sender passing a message on.
    'sendWithTransport({ from, html: input.html, subject: input.subject, text: input.text, to: input.to.email });',
    'const payload: CreateEmailOptions = { from, html: rendered.html, subject: rendered.subject, text: rendered.text, to };',
    'function build(): RenderedEmailInput { return { headers: {}, html: rendered.html, subject: rendered.subject, text: rendered.text, to }; }',
    // Not email: a page fetch, a push message, markup in a string, an Express response.
    "const page = { html: await response.text(), url };",
    "const push = { body: 'Open the app', text: 'Budget alert', title: 'WonderMoney' };",
    "const marker = '<tr>';",
    "res.send({ html: '<p>ok</p>' });",
    "queue.send('email.weekly.user', { text: 'x' });",
    // Another function's return value is not a message.
    "function summary(): Summary { return { subject: 'Weekly', text: 'x' }; }",
  ],
});
