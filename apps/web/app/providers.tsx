"use client";

import { ProgressProvider } from "@bprogress/next/app";
import { QueryClientProvider } from "@tanstack/react-query";
// import { setDefaultOptions } from "date-fns";
// import enUS from "date-fns/locale/en-US";
// import pt from "date-fns/locale/pt";
import countries from "i18n-iso-countries";
import posthog from "posthog-js";
import { PostHogProvider } from "posthog-js/react";

import { AnalyticsIdentity } from "@/components/analytics/AnalyticsIdentity";
import { AnalyticsInit } from "@/components/analytics/AnalyticsInit";
import { CrashReportsInit } from "@/components/analytics/CrashReportsInit";
import { SignupCompletionTracker } from "@/components/analytics/SignupCompletionTracker";
import { HouseholdReadOnlyNotifier } from "@/components/household/HouseholdReadOnlyNotifier";
import { SaveUnconfirmedNotifier } from "@/components/layout/SaveUnconfirmedNotifier";
import { ThemeProvider } from "@/components/ThemeProvider";
import { AppToaster } from "@/components/ui/sonner-options";
import { useAnalyticsConsent } from "@/lib/analytics/consent";
import { AuthUserProvider } from "@/lib/auth/user-context";
import { getQueryClient } from "@/lib/query/query-client";
import { isAnalyticsEnabled } from "@/lib/utils/analytics-enabled";

countries.registerLocale(require("i18n-iso-countries/langs/en.json"));

export function Providers(props: {
  children: React.ReactNode;
  /** The Content-Security-Policy's nonce, for next-themes' inline script. */
  nonce?: string;
}) {
  // NOTE: Avoid useState when initializing the query client if you don't
  //       have a suspense boundary between this and the code that may
  //       suspend because React will throw away the client on the initial
  //       render if it suspends and there is no boundary
  const queryClient = getQueryClient();
  const consent = useAnalyticsConsent();

  return (
    <QueryClientProvider client={queryClient}>
      <PostHogProvider client={posthog}>
        <AuthUserProvider>
          <AnalyticsInit />
          <AnalyticsIdentity />
          <CrashReportsInit />
          <SignupCompletionTracker
            analyticsEnabled={isAnalyticsEnabled() && consent === "granted"}
          />
          <HouseholdReadOnlyNotifier />
          <SaveUnconfirmedNotifier />
          <ThemeProvider
            // The class feeds Tailwind's `dark:` variant; the data attribute
            // selects the dark token block in theme/globals.css.
            attribute={["class", "data-theme"]}
            defaultTheme="system"
            enableSystem
            disableTransitionOnChange
            nonce={props.nonce}
          >
            <ProgressProvider
              height="2px"
              color="var(--primary)"
              options={{ showSpinner: false }}
              shallowRouting
            >
              <div className="flex h-dvh flex-col">
                <div className="min-h-0 flex-1 overflow-y-auto">
                  {props.children}
                </div>
              </div>
            </ProgressProvider>
            <AppToaster />
          </ThemeProvider>
        </AuthUserProvider>
      </PostHogProvider>
    </QueryClientProvider>
  );
}
