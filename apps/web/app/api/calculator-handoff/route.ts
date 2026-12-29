import { getSessionCookie } from "better-auth/cookies";
import { NextRequest, NextResponse } from "next/server";

import { LOCALE_COOKIE_NAME, routing } from "@/i18n/routing";
import {
  buildSafeAuthOrigin,
  resolveAuthLocale,
} from "@/lib/auth/auth-error-redirect";
import { BETTER_AUTH_COOKIE_PREFIX } from "@/lib/auth/stale-session";
import {
  CALCULATOR_HANDOFF_COOKIE_NAME,
  CALCULATOR_HANDOFF_MAX_AGE_SECONDS,
  CALCULATOR_HANDOFF_MAX_PAYLOAD_BYTES,
  calculatorHandoffDestinationPath,
  encodeCalculatorHandoffCookie,
  parseCalculatorHandoffPayload,
  readCalculatorHandoffDestination,
} from "@/lib/calculator-handoff/schema";
import {
  type CalculatorHandoffAttribution,
  calculatorHandoffSignupPath,
  readCalculatorHandoffAttribution,
} from "@/lib/calculator-handoff/signup-redirect";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, private",
} as const;

function isSecureRequest(request: NextRequest): boolean {
  const forwardedProto = request.headers.get("x-forwarded-proto");
  if (forwardedProto) {
    return forwardedProto.split(",")[0]?.trim() === "https";
  }
  return request.nextUrl.protocol === "https:";
}

function getRedirectOrigin(request: NextRequest): string {
  return buildSafeAuthOrigin(request.nextUrl.origin) || request.nextUrl.origin;
}

function setClearedHandoffCookie(
  response: NextResponse,
  secure: boolean,
): void {
  response.cookies.set(CALCULATOR_HANDOFF_COOKIE_NAME, "", {
    httpOnly: true,
    maxAge: 0,
    path: "/",
    sameSite: "lax",
    secure,
  });
}

async function readPayloadFromRequest(request: NextRequest): Promise<{
  attribution: CalculatorHandoffAttribution;
  isJson: boolean;
  raw: unknown;
}> {
  const contentType = request.headers.get("content-type") ?? "";
  const isJson = contentType.includes("application/json");
  const rawBody = await request.text();

  if (Buffer.byteLength(rawBody, "utf8") > CALCULATOR_HANDOFF_MAX_PAYLOAD_BYTES * 2) {
    return { attribution: {}, isJson, raw: null };
  }

  if (isJson) {
    return { attribution: {}, isJson: true, raw: rawBody };
  }

  const params = new URLSearchParams(rawBody);
  return {
    attribution: readCalculatorHandoffAttribution(params),
    isJson: false,
    raw: params.get("payload"),
  };
}

/**
 * Whether the browser sent a session cookie: the middleware's optimistic check, with no network
 * call. A stale cookie still reaches the review screen, whose server check sends it to login with
 * the review screen as `next`.
 */
function hasSessionCookie(request: NextRequest): boolean {
  return Boolean(
    getSessionCookie(request, { cookiePrefix: BETTER_AUTH_COOKIE_PREFIX }),
  );
}

/**
 * Receives a user-initiated calculator handoff POST from `wonder.money`, validates the payload,
 * stores it in a short-lived `HttpOnly; SameSite=Lax` cookie, and responds with `303 See Other`
 * to a clean review URL containing no personal figures. A signed-out visitor goes to signup
 * instead, with the review URL as `next` and the website's signup attribution, so the new account
 * is credited to the calculator and finds the handoff waiting.
 */
export async function POST(request: NextRequest) {
  const secure = isSecureRequest(request);
  const { attribution, isJson, raw } = await readPayloadFromRequest(request);
  const payload = parseCalculatorHandoffPayload(raw);

  if (!payload) {
    if (isJson) {
      const badRequest = NextResponse.json(
        { error: "invalid_handoff" },
        { headers: NO_STORE_HEADERS, status: 400 },
      );
      setClearedHandoffCookie(badRequest, secure);
      return badRequest;
    }

    // Its own review screen, in its own language, says there is no result waiting.
    const { locale, target = "budget" } = readCalculatorHandoffDestination(raw);
    const fallbackUrl = new URL(
      calculatorHandoffDestinationPath({
        locale:
          locale ??
          resolveAuthLocale(
            request.cookies.get(LOCALE_COOKIE_NAME)?.value ??
              routing.defaultLocale,
          ),
        target,
      }),
      getRedirectOrigin(request),
    );
    const redirectResponse = NextResponse.redirect(fallbackUrl, {
      headers: NO_STORE_HEADERS,
      status: 303,
    });
    setClearedHandoffCookie(redirectResponse, secure);
    return redirectResponse;
  }

  const destinationUrl = new URL(
    hasSessionCookie(request)
      ? calculatorHandoffDestinationPath(payload)
      : calculatorHandoffSignupPath(payload, attribution),
    getRedirectOrigin(request),
  );
  const response = NextResponse.redirect(destinationUrl, {
    headers: NO_STORE_HEADERS,
    status: 303,
  });

  response.cookies.set(
    CALCULATOR_HANDOFF_COOKIE_NAME,
    encodeCalculatorHandoffCookie(payload),
    {
      httpOnly: true,
      maxAge: CALCULATOR_HANDOFF_MAX_AGE_SECONDS,
      path: "/",
      sameSite: "lax",
      secure,
    },
  );

  return response;
}

/** Clears any pending calculator handoff cookie after the user saves or discards it. */
export async function DELETE(request: NextRequest) {
  const response = new NextResponse(null, {
    headers: NO_STORE_HEADERS,
    status: 204,
  });
  setClearedHandoffCookie(response, isSecureRequest(request));
  return response;
}
