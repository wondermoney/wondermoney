import type { BetterAuthPlugin } from 'better-auth';
import { escape } from 'lodash-es';

import type { CopyLocale } from '@utils/account-language';

import { callbackLocale } from './auth-email-language';

const copy: Record<CopyLocale, { button: string; note: string; title: string }> = {
  de: { button: 'Bestätigen und fortfahren', note: 'Falls Sie das nicht angefordert haben, können Sie diese Seite schließen.', title: 'E-Mail-Adresse bestätigen' },
  en: { button: 'Confirm and continue', note: "If you didn't request this, you can close this page.", title: 'Confirm your email address' },
  es: { button: 'Confirmar y continuar', note: 'Si no lo has solicitado, puedes cerrar esta página.', title: 'Confirma tu dirección de correo' },
  fr: { button: 'Confirmer et continuer', note: 'Si vous n’avez rien demandé, vous pouvez fermer cette page.', title: 'Confirmez votre adresse e-mail' },
  it: { button: 'Conferma e continua', note: 'Se non hai richiesto la conferma, puoi chiudere questa pagina.', title: 'Conferma il tuo indirizzo email' },
  pt: { button: 'Confirmar e continuar', note: 'Se não pediste esta confirmação, podes fechar esta página.', title: 'Confirma o teu endereço de email' },
};

/**
 * The form submits to its own URL, including the original token and destination. Neither
 * value is interpolated into the page, and even a browser with JavaScript off can confirm.
 */
function confirmationPage(locale: CopyLocale, appName: string): Response {
  const { button, note, title } = copy[locale];
  return new Response(`<!doctype html>
<html lang="${locale}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <style>
    body { margin: 0; min-height: 100svh; display: grid; place-items: center; background: #f7f8fa; color: #172534; font: 1rem system-ui, sans-serif }
    main { max-width: 24rem; margin: 1rem; padding: 2rem; text-align: center; background: white; border-radius: 1.25rem; box-shadow: 0 .25rem 1.5rem #1725340d }
    strong { display: block; color: #116653; margin-bottom: 1.5rem }
    p { color: #526170; font-size: .9rem; margin: 1.5rem 0 0 }
    h1 { font-size: 1.5rem; margin: 0 0 1.5rem }
    button { width: 100%; font: inherit; font-weight: 600; background: #116653; color: white; border: 0; border-radius: .75rem; padding: 1rem 1.5rem; cursor: pointer }
  </style>
</head>
<body><main>
  <strong>${escape(appName)}</strong>
  <h1>${title}</h1>
  <form method="post"><button type="submit" name="confirm" value="yes">${button}</button></form>
  <p>${note}</p>
</main></body>
</html>`, {
    headers: {
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
      'Content-Type': 'text/html; charset=utf-8',
      'Referrer-Policy': 'origin',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}

/**
 * Email scanners open links. Keep the original route for links already sent, but only pass
 * an explicit form submission to better-auth's GET endpoint. It still checks the token and
 * the callback against trusted origins, sets cookies and redirects as usual.
 */
export function confirmEmail(appUrl: string): BetterAuthPlugin {
  return {
    id: 'confirm-email',
    onRequest: async (request, context) => {
      const base = new URL(context.baseURL);
      if (new URL(request.url).pathname !== `${base.pathname}/verify-email`) return;
      if (request.method === 'GET' || request.method === 'HEAD') {
        return { response: confirmationPage(callbackLocale(request.url, appUrl) ?? 'en', context.appName) };
      }
      if (request.method !== 'POST') return;
      const type = request.headers.get('content-type')?.split(';')[0];
      if (request.headers.get('origin') !== base.origin || type !== 'application/x-www-form-urlencoded' || await request.text() !== 'confirm=yes') {
        return { response: new Response(null, { status: 403 }) };
      }
      const headers = new Headers(request.headers);
      headers.delete('content-type');
      headers.delete('content-length');
      return { request: new Request(request.url, { headers }) };
    },
  };
}
