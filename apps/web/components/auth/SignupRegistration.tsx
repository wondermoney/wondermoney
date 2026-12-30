import {
  firstAction,
  type OnboardingGoal,
  startingPoints,
} from "@wondermoney/shared/onboarding-goals";
import { Mail } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";

import { useInstanceName } from "@/components/instance/InstanceNameProvider";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/Link";
import { useConfirmedFeature } from "@/lib/api/instance/useInstance";

import { SecurityDetails } from "./SecurityDetails";
import {
  SignupGoalIcon,
  SignupGoalPicker,
  SignupJourneyFooter,
  SignupJourneyFrame,
  SignupJourneyHeading,
} from "./SignupJourney";
import { SignupWelcome } from "./SignupWelcome";

export type SignupIntro = {
  agreement: ReactNode;
  loginHref: string;
};

export type SignupJourneyOptions = SignupIntro & {
  goal: OnboardingGoal | null;
  onGoal: (goal: OnboardingGoal) => void;
};

type SignupPage = "welcome" | "goals" | "register" | "email";
const steps = { welcome: 1, goals: 2, register: 3, email: 3 } as const;

function RegistrationSummary({ goal }: { goal: OnboardingGoal }) {
  const t = useTranslations("signupJourney");
  const instanceName = useInstanceName();
  const bankSync = useConfirmedFeature((features) => features.bankSync);
  const files = useConfirmedFeature((features) => features.fileStorage);
  const action = firstAction(
    [goal],
    startingPoints({ connect: bankSync, fileStorage: files }),
  );

  return (
    <>
      <SignupJourneyHeading
        title={t("registerTitle")}
        description={t(`actions.${action === "manual" ? "manual" : goal}`, {
          instanceName,
        })}
      />
      {goal !== "exploring" && (
        <div className="bg-card mt-4 flex items-center gap-3 rounded-lg border p-4">
          <SignupGoalIcon goal={goal} />
          <div>
            <p className="text-muted-foreground text-xs">{t("yourGoal")}</p>
            <p className="mt-1 text-sm font-medium">{t(`goals.${goal}`)}</p>
          </div>
        </div>
      )}
      <SecurityDetails className="mt-3" />
    </>
  );
}

export function SignupRegistration({
  agreement,
  loginHref,
  goal,
  onGoal,
  providers,
  emailForm,
  submitting,
}: SignupJourneyOptions & {
  providers: ReactNode;
  emailForm: ReactNode;
  submitting: boolean;
}) {
  const t = useTranslations();
  const [page, setPage] = useState<SignupPage>("welcome");
  const showEmail = page === "email" && Boolean(emailForm);
  const goBack = () =>
    setPage(showEmail ? "register" : page === "goals" ? "welcome" : "goals");

  return (
    <SignupJourneyFrame
      step={steps[page]}
      title={t(
        `signupJourney.progress.${page === "email" ? "register" : page}`,
      )}
      page={page}
      onBack={page === "welcome" || submitting ? undefined : goBack}
    >
      {page === "welcome" ? (
        <SignupWelcome loginHref={loginHref} onStart={() => setPage("goals")} />
      ) : page === "goals" ? (
        <SignupGoalPicker
          onSelect={(choice) => {
            onGoal(choice);
            setPage("register");
          }}
        />
      ) : (
        goal && (
          <>
            {showEmail ? (
              <>
                <SignupJourneyHeading
                  title={t("signupJourney.registerTitle")}
                  description={t("signupJourney.emailTitle")}
                />
                <div className="mt-6">{emailForm}</div>
              </>
            ) : (
              <>
                <RegistrationSummary goal={goal} />
                <div className="mt-auto space-y-3 pt-8 lg:pt-12">
                  {providers}
                  {providers && emailForm && (
                    <div className="text-muted-foreground flex items-center gap-4 text-xs before:flex-1 before:border-t after:flex-1 after:border-t">
                      {t("or")}
                    </div>
                  )}
                  {emailForm && (
                    <Button
                      data-testid="signup-email"
                      variant={providers ? "outline" : "default"}
                      className="h-12 w-full lg:h-12"
                      onClick={() => setPage("email")}
                    >
                      <Mail aria-hidden />
                      {t("signupJourney.email")}
                    </Button>
                  )}
                </div>
              </>
            )}
            {agreement}
            <SignupJourneyFooter className="mt-3 pt-0 lg:mt-4 lg:pt-3">
              <Button asChild variant="link" className="px-0">
                <Link href={loginHref}>{t("signupJourney.member")}</Link>
              </Button>
            </SignupJourneyFooter>
          </>
        )
      )}
    </SignupJourneyFrame>
  );
}
