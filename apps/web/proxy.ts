import { NextRequest } from "next/server";
import createMiddleware from "next-intl/middleware";

import { routing } from "./i18n/routing";
import { updateSession } from "./lib/auth/middleware";
import { getRequestPath, REQUEST_PATH_HEADER } from "./lib/auth/stale-session";
import {
  buildContentSecurityPolicy,
  createNonce,
  cspConfig,
  NONCE_HEADER,
} from "./lib/security/content-security-policy";

const handleI18nRouting = createMiddleware(routing);

export async function proxy(request: NextRequest) {
  // Server components cannot see the URL, but the login redirect after a
  // failed session check needs it as `next`. next-intl forwards the request
  // headers to the page, so set it here (overwriting any client-sent value).
  const headers = new Headers(request.headers);
  headers.set(REQUEST_PATH_HEADER, getRequestPath(request.nextUrl));

  // A fresh nonce for every page (lib/security/content-security-policy.ts). Next.js takes it
  // from the forwarded Content-Security-Policy for its own scripts, and the root layout from
  // x-nonce; both overwrite whatever the client sent.
  const nonce = createNonce();
  const contentSecurityPolicy = buildContentSecurityPolicy(cspConfig, nonce);
  headers.set("Content-Security-Policy", contentSecurityPolicy);
  headers.set(NONCE_HEADER, nonce);

  const response = await updateSession(
    request,
    handleI18nRouting(new NextRequest(request, { headers })),
  );
  response.headers.set("Content-Security-Policy", contentSecurityPolicy);
  // Where a redirect goes depends on the visitor's cookies and browser language, so no cache may
  // keep it for the next visitor.
  if (response.headers.has("location")) {
    response.headers.set("Cache-Control", "no-store, private");
  }
  return response;
}

export const config = {
  matcher: [
    "/((?!api|trpc|health|_next|_vercel|.*\\..*).*)",
  ],
};
