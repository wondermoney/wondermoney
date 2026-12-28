import { API_ERROR_CODE, getApiErrorCode } from "@/lib/api/errors";
import type { EnableBankingCredentialResponse } from "@/lib/api/user/useEnableBankingCredential";

/**
 * The Enable Banking setup wizard's steps, in order. The ids are stable: they are what the
 * browser remembers and what analytics (#698) will name, so rename a step's copy, never its id.
 */
export const ENABLE_BANKING_SETUP_STEP = {
  signIn: "sign_in",
  createApplication: "create_application",
  activate: "activate",
  applicationId: "application_id",
  done: "done",
} as const;

export type EnableBankingSetupStep =
  (typeof ENABLE_BANKING_SETUP_STEP)[keyof typeof ENABLE_BANKING_SETUP_STEP];

export const ENABLE_BANKING_SETUP_STEPS: readonly EnableBankingSetupStep[] = [
  ENABLE_BANKING_SETUP_STEP.signIn,
  ENABLE_BANKING_SETUP_STEP.createApplication,
  ENABLE_BANKING_SETUP_STEP.activate,
  ENABLE_BANKING_SETUP_STEP.applicationId,
  ENABLE_BANKING_SETUP_STEP.done,
];

/**
 * The query parameter that opens the setup on home at a step: the activation nudge's link
 * (`?bankKeyStep=resume`: no step of its own, so where they left off), and the link the mobile app
 * emails or shares, use it. Its other values are the setup's step ids.
 */
export const BANK_KEY_STEP_PARAM = "bankKeyStep";

/** The step's place, from 1, as the wizard shows it ("Step 2 of 5"). */
export function stepNumber(step: EnableBankingSetupStep): number {
  return ENABLE_BANKING_SETUP_STEPS.indexOf(step) + 1;
}

function isStep(value: unknown): value is EnableBankingSetupStep {
  return ENABLE_BANKING_SETUP_STEPS.includes(value as EnableBankingSetupStep);
}

/**
 * Where the wizard opens. The server's pending credential is the source of truth: a certificate
 * waiting for its application ID means the person is somewhere in steps 2 to 4, so the step this
 * browser remembers is used only inside that range; without one they cannot be past step 2,
 * because there is no certificate to register. The remembered step is a convenience: it is
 * missing in another browser, and wrong after the pending key lapsed.
 */
export function resolveResumeStep(
  credential: EnableBankingCredentialResponse | undefined,
  remembered: EnableBankingSetupStep | null,
): EnableBankingSetupStep {
  const pending = Boolean(credential?.pending);
  if (pending) {
    return remembered === ENABLE_BANKING_SETUP_STEP.activate ||
      remembered === ENABLE_BANKING_SETUP_STEP.applicationId
      ? remembered
      : ENABLE_BANKING_SETUP_STEP.createApplication;
  }
  if (!remembered || remembered === ENABLE_BANKING_SETUP_STEP.signIn) {
    return ENABLE_BANKING_SETUP_STEP.signIn;
  }
  // Remembered as past sign-in, but no certificate is waiting (never created, lapsed, or
  // already activated): the next thing to do is create one.
  return remembered === ENABLE_BANKING_SETUP_STEP.done
    ? ENABLE_BANKING_SETUP_STEP.signIn
    : ENABLE_BANKING_SETUP_STEP.createApplication;
}

/**
 * Where the wizard opens for a link that names a step (`?bankKeyStep=`), or for nobody's step in
 * particular (null: where this browser remembers they were). The pending key decides as it does for
 * a remembered step, except that a link to signing in opens there even with a key waiting: the
 * person asked for that step, and may still have to sign in to Enable Banking in this browser.
 */
export function resolveOpeningStep(
  credential: EnableBankingCredentialResponse | undefined,
  requested: EnableBankingSetupStep | null,
  remembered: EnableBankingSetupStep | null,
): EnableBankingSetupStep {
  if (requested === ENABLE_BANKING_SETUP_STEP.signIn) return requested;
  return resolveResumeStep(credential, requested ?? remembered);
}

// Per person: without a signed-in id nothing is remembered, so one person's step never reaches
// another's wizard in a shared browser.
const storageKey = (userId: string) => `wm:enable-banking-setup:step:${userId}`;

/** The step this browser remembers for this person, or null (none, no id, or storage blocked). */
export function readRememberedStep(
  userId: string | undefined,
): EnableBankingSetupStep | null {
  if (!userId) return null;
  try {
    const value = window.localStorage.getItem(storageKey(userId));
    return isStep(value) ? value : null;
  } catch {
    return null;
  }
}

export function rememberStep(
  userId: string | undefined,
  step: EnableBankingSetupStep,
): void {
  if (!userId) return;
  try {
    window.localStorage.setItem(storageKey(userId), step);
  } catch {
    // Storage blocked: the server's pending credential still says roughly where they were.
  }
}

export function forgetRememberedStep(userId: string | undefined): void {
  if (!userId) return;
  try {
    window.localStorage.removeItem(storageKey(userId));
  } catch {
    // Storage blocked: nothing was remembered.
  }
}

/**
 * The step to go back to for an error from activating the application ID, or null when the fix
 * is on the application-ID step itself (a mistyped ID, an application registered with another
 * certificate, the authenticator code) or nowhere in the wizard (signing in again, trying later).
 * A refusal is fixed by finishing the activation (`landingStepForError` goes there at once); no
 * error that the certificate already uploaded can fix leads to creating another one.
 */
export function revisitStepForError(
  error: unknown,
): EnableBankingSetupStep | null {
  switch (getApiErrorCode(error)) {
    case API_ERROR_CODE.ENABLE_BANKING_APPLICATION_NOT_ACTIVATED:
      return ENABLE_BANKING_SETUP_STEP.activate;
    // A Sandbox application: register a Production one (the same certificate does).
    case API_ERROR_CODE.ENABLE_BANKING_APPLICATION_SANDBOX:
    // No pending key any more (lapsed or removed): only a new certificate helps.
    case API_ERROR_CODE.ENABLE_BANKING_PENDING_CREDENTIAL_MISSING:
      return ENABLE_BANKING_SETUP_STEP.createApplication;
    default:
      return null;
  }
}

/**
 * The step the wizard moves to by itself for an error from activating, with the error shown
 * there: a refusal is explained on the activate step, where its usual causes are fixed. Null
 * when it stays on the application-ID step.
 */
export function landingStepForError(
  error: unknown,
): EnableBankingSetupStep | null {
  return getApiErrorCode(error) ===
    API_ERROR_CODE.ENABLE_BANKING_CREDENTIAL_REFUSED
    ? ENABLE_BANKING_SETUP_STEP.activate
    : null;
}

/**
 * Enable Banking can refuse a just-registered application for a few minutes, then accept it with
 * nothing changed (#1591). So a refusal of a key created less than `freshForMs` ago is retried on
 * its own, every `intervalMs` for up to `forMs`, before the refusal is explained.
 */
export const ACTIVATION_RETRY = {
  freshForMs: 30 * 60 * 1000,
  intervalMs: 30 * 1000,
  forMs: 5 * 60 * 1000,
} as const;

/**
 * Whether a failed activation is retried on its own: only a refusal
 * (`enable_banking_credential_refused`), of a pending key created less than 30 minutes ago, sent
 * without an authenticator code. A code is used once, so with two-factor on nothing is retried; an
 * API that does not say when the key was created retries nothing either.
 */
export function retriesRefusedActivation(
  error: unknown,
  pendingCreatedAt: string | null | undefined,
  sentCode: boolean,
  now: number = Date.now(),
): boolean {
  if (sentCode || !pendingCreatedAt) return false;
  if (
    getApiErrorCode(error) !== API_ERROR_CODE.ENABLE_BANKING_CREDENTIAL_REFUSED
  ) {
    return false;
  }
  const created = new Date(pendingCreatedAt).getTime();
  return (
    Number.isFinite(created) && now - created < ACTIVATION_RETRY.freshForMs
  );
}

/** A run of automatic retries: `stop` is the person's Cancel, `dispose` leaving the step. */
export interface ActivationRetries {
  /**
   * No more attempts. The refusal is explained at once, or, with an attempt under way, once it
   * fails; an attempt under way that succeeds still activates.
   */
  stop: () => void;
  /** No more attempts, and nothing more is reported. */
  dispose: () => void;
}

/**
 * Retries a refused activation every `intervalMs`, for up to `forMs`, while each attempt is
 * refused again. It ends with `onActivated`, or with `onGaveUp` and the last error: another
 * refusal at the end of the time, any other error at once, or the refusal so far when stopped.
 */
export function startActivationRetries<T>({
  firstRefusal,
  attempt,
  isRefusal,
  onActivated,
  onGaveUp,
  intervalMs = ACTIVATION_RETRY.intervalMs,
  forMs = ACTIVATION_RETRY.forMs,
}: {
  firstRefusal: unknown;
  attempt: () => Promise<T>;
  isRefusal: (error: unknown) => boolean;
  onActivated: (result: T) => void;
  onGaveUp: (error: unknown) => void;
  intervalMs?: number;
  forMs?: number;
}): ActivationRetries {
  const maxAttempts = Math.max(1, Math.floor(forMs / intervalMs));
  let attempts = 0;
  let lastError = firstRefusal;
  let inFlight = false;
  let stopped = false;
  let over = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const finish = (report: () => void) => {
    if (over) return;
    over = true;
    report();
  };
  const run = () => {
    timer = undefined;
    attempts += 1;
    inFlight = true;
    attempt().then(
      (result) => {
        inFlight = false;
        finish(() => onActivated(result));
      },
      (error: unknown) => {
        inFlight = false;
        lastError = error;
        if (!stopped && isRefusal(error) && attempts < maxAttempts) {
          if (!over) timer = setTimeout(run, intervalMs);
          return;
        }
        finish(() => onGaveUp(error));
      },
    );
  };
  timer = setTimeout(run, intervalMs);

  return {
    stop: () => {
      stopped = true;
      clearTimeout(timer);
      if (!inFlight) finish(() => onGaveUp(lastError));
    },
    dispose: () => {
      over = true;
      clearTimeout(timer);
    },
  };
}

/** Enable Banking's application IDs are UUIDs; its Control Panel shows one beside a label. */
const UUID_IN_TEXT =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/**
 * The application ID in what the person pasted or typed: the first UUID once whitespace is
 * removed, so the text a paste brings along is dropped and a line break inside the ID is
 * mended. Null when there is none, and nothing is sent to the server.
 */
export function extractApplicationId(value: string): string | null {
  return UUID_IN_TEXT.exec(value.replace(/\s+/g, ""))?.[0] ?? null;
}

/** Whether the error asks for the authenticator code, so the wizard shows its field. */
export function isTotpError(error: unknown): boolean {
  const code = getApiErrorCode(error);
  return code === "totp_required" || code === "invalid_totp";
}

/**
 * How old a session may be when the wizard, the paste form or Remove opens. The API refuses every
 * change to the key (pasting, removing, certificate creation and activation) from a session older
 * than 24 hours (`SENSITIVE_SESSION_MAX_AGE_MS` in the API's
 * `services/auth/sensitive-session-age.ts`); an hour less leaves time to finish the setup.
 */
export const SETUP_SESSION_MAX_AGE_MS = 23 * 60 * 60 * 1000;

/**
 * Whether the session is recent enough to set up a key, from when it was created. Unknown
 * (an older client, a test) reads as fresh: the API still answers `session_not_fresh`, which the
 * wizard handles the same way.
 */
export function isSessionFreshForSetup(
  createdAt: Date | string | null | undefined,
  now: number = Date.now(),
): boolean {
  if (!createdAt) return true;
  const created = new Date(createdAt).getTime();
  if (!Number.isFinite(created)) return true;
  return now - created <= SETUP_SESSION_MAX_AGE_MS;
}

const REOPEN_KEY = "wm:enable-banking-setup:reopen";
const REOPEN_TTL_MS = 30 * 60 * 1000;

/**
 * What opens itself on the page, back from signing in again: the setup wizard, the paste-a-key
 * form, or the confirmation to remove the key. Each asked for the recent sign-in.
 */
export type ReopenAfterSignIn = "paste" | "remove" | "wizard";

/**
 * Before signing out to sign in again: remember to reopen `target` on this page when the person
 * comes back. Session storage, so it stays in this tab.
 */
export function markReopenAfterSignIn(
  path: string,
  target: ReopenAfterSignIn = "wizard",
  now: number = Date.now(),
): void {
  try {
    window.sessionStorage.setItem(
      REOPEN_KEY,
      JSON.stringify({ at: now, path, target }),
    );
  } catch {
    // Storage blocked: they come back to the page and open it themselves.
  }
}

/**
 * Whether `target` should open itself, back from signing in again on `path`. The mark is spent
 * by the first one of that kind on the page to ask, so only that one opens (several entry points
 * can be mounted at once, and any of them leads on to the bank list); a mark for another kind is
 * left for it.
 */
export function claimReopenAfterSignIn(
  path: string,
  target: ReopenAfterSignIn = "wizard",
  now: number = Date.now(),
): boolean {
  try {
    const raw = window.sessionStorage.getItem(REOPEN_KEY);
    if (!raw) return false;
    let mark: { at?: unknown; path?: unknown; target?: unknown };
    try {
      mark = JSON.parse(raw) as typeof mark;
    } catch {
      window.sessionStorage.removeItem(REOPEN_KEY);
      return false;
    }
    // A mark from before targets existed was the wizard's.
    if ((mark.target ?? "wizard") !== target) return false;
    window.sessionStorage.removeItem(REOPEN_KEY);
    return (
      mark.path === path &&
      typeof mark.at === "number" &&
      now - mark.at <= REOPEN_TTL_MS
    );
  } catch {
    return false;
  }
}
