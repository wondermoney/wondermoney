import { API_ERROR_CODE, getApiErrorCode } from "@/lib/api/errors";

/*
 * The languages a server still in use may not know: a self-hosted API can be older than this app.
 * It refuses them in the request's own check (`bad_request`), before the callback runs, which
 * would sign the person out at every sign-in. The app then asks once more in English: an existing
 * account keeps its language and a new one starts in English, while the pages stay in the person's
 * language. Every other refusal stands, a 400 with its own code above all: the unverified reconnect
 * has already sent an email, and asking again would send a second one. The mobile app does the same
 * (`provision-app-user.ts`).
 */
const NEWER_LOCALES: ReadonlySet<string> = new Set(["it", "fr", "de"]);

/** Sends `POST /v1/auth/callback` in `locale`, and once more in English when an older API refuses that language. */
export async function withKnownLocale<Result>(
  locale: string,
  send: (locale: string) => Promise<Result>,
): Promise<Result> {
  try {
    return await send(locale);
  } catch (error) {
    if (
      NEWER_LOCALES.has(locale) &&
      getApiErrorCode(error) === API_ERROR_CODE.BAD_REQUEST
    ) {
      return send("en");
    }
    throw error;
  }
}
