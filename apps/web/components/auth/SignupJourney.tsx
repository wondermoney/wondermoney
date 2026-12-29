"use client";

import {
  ONBOARDING_GOAL_IDS,
  type OnboardingGoal,
} from "@wondermoney/shared/onboarding-goals";
import {
  ArrowLeft,
  ChartLine,
  ChartPie,
  ChevronRight,
  CreditCard,
  Layers,
  ReceiptText,
  Target,
} from "lucide-react";
import { useTranslations } from "next-intl";
import {
  createContext,
  type ReactNode,
  useContext,
  useLayoutEffect,
  useRef,
} from "react";

import Logo from "@/components/layout/Logo";
import FirstRunIconTile from "@/components/onboarding/first-run/FirstRunIconTile";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const BackContext = createContext<(() => void) | undefined>(undefined);

type FrameProps = {
  step: 1 | 2 | 3 | 4;
  title: string;
  headerAction?: ReactNode;
  onBack?: () => void;
  children: ReactNode;
  page?: string;
};

/** The same frame surrounds the signed-out intro and the first task after registration. */
export function SignupJourneyFrame({
  step,
  title,
  page = String(step),
  headerAction,
  onBack,
  children,
}: FrameProps) {
  const t = useTranslations();
  const progress = t("signupJourney.step", { step });
  const content = useRef<HTMLDivElement>(null);
  const previous = useRef(page);

  useLayoutEffect(() => {
    if (previous.current === page) return;
    previous.current = page;
    document.documentElement.scrollTop = 0;
    content.current?.querySelector("h1")?.focus({ preventScroll: true });
  }, [page]);

  return (
    <div className="bg-background text-foreground flex min-h-dvh flex-col">
      <header className="bg-background sticky top-0 z-10 border-b">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between gap-3 px-4 lg:h-18 lg:px-8">
          {onBack && (
            <Button
              className="-ml-3 lg:hidden"
              variant="ghost"
              size="icon"
              aria-label={t("back")}
              onClick={onBack}
            >
              <ArrowLeft aria-hidden />
            </Button>
          )}
          <Logo
            className={cn(
              "h-8 w-24 lg:h-9 lg:w-[104px]",
              onBack && "hidden lg:flex",
            )}
          />
          <span className="text-muted-foreground text-xs font-medium lg:hidden">
            {progress}
          </span>
          {headerAction}
        </div>
      </header>
      <div
        ref={content}
        className={cn(
          "mx-auto flex w-full flex-1 flex-col px-4 py-6 lg:py-10",
          step === 3 ? "max-w-[536px]" : "max-w-[664px]",
        )}
      >
        <div className="mb-6 hidden lg:block">
          <div className="mb-2 flex justify-between text-xs font-medium">
            <span>{title}</span>
            <span className="text-muted-foreground">{progress}</span>
          </div>
          <div className="flex gap-1" aria-hidden>
            {[1, 2, 3, 4].map((number) => (
              <span
                className={cn(
                  "h-1 flex-1 rounded-full",
                  number <= step ? "bg-primary" : "bg-border",
                )}
                key={number}
              />
            ))}
          </div>
        </div>
        <BackContext.Provider value={onBack}>{children}</BackContext.Provider>
      </div>
    </div>
  );
}

function DesktopBack({ onClick }: { onClick: () => void }) {
  const t = useTranslations();
  return (
    <Button
      className="text-muted-foreground mr-auto hidden px-0 lg:inline-flex"
      variant="link"
      onClick={onClick}
    >
      <ArrowLeft aria-hidden />
      {t("back")}
    </Button>
  );
}

export function SignupJourneyFooter({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const onBack = useContext(BackContext);
  return (
    <div
      className={cn(
        "mt-auto flex flex-col gap-2 pt-6 lg:mt-6 lg:flex-row lg:items-center lg:justify-end lg:border-t lg:pt-4",
        className,
      )}
    >
      {onBack && <DesktopBack onClick={onBack} />}
      {children}
    </div>
  );
}

export function SignupJourneyHeading({
  title,
  description,
}: {
  title: string;
  description?: string;
}) {
  return (
    <div className="space-y-2">
      <h1
        tabIndex={-1}
        className="text-2xl font-semibold tracking-tight outline-hidden lg:text-3xl"
      >
        {title}
      </h1>
      {description && (
        <p className="text-muted-foreground text-sm leading-relaxed text-pretty lg:text-base">
          {description}
        </p>
      )}
    </div>
  );
}

const goalIcons = {
  all_in_one: [Layers, "violet", "bg-primary/10"],
  spending: [ReceiptText, "sky", "bg-chart-5/10"],
  budget: [ChartPie, "green", "bg-chart-3/10"],
  credit_card: [CreditCard, "slate", "bg-muted"],
  investments_net_worth: [ChartLine, "violet", "bg-primary/10"],
  financial_freedom: [Target, "green", "bg-chart-3/10"],
} as const;

export function SignupGoalIcon({
  goal,
}: {
  goal: Exclude<OnboardingGoal, "exploring">;
}) {
  const [icon, tone, className] = goalIcons[goal];
  return (
    <FirstRunIconTile size="sm" icon={icon} tone={tone} className={className} />
  );
}

export function SignupGoalPicker({
  onSelect,
}: {
  onSelect: (goal: OnboardingGoal) => void;
}) {
  const t = useTranslations("signupJourney");
  return (
    <>
      <SignupJourneyHeading
        title={t("goalTitle")}
        description={t("goalDescription")}
      />
      <div className="bg-card mt-6 divide-y overflow-hidden rounded-lg border">
        {ONBOARDING_GOAL_IDS.map(
          (goal) =>
            goal !== "exploring" && (
              <Button
                key={goal}
                variant="ghost"
                data-testid={`signup-goal-${goal}`}
                className="focus-visible:-ring-offset-2 h-auto min-h-16 w-full justify-start gap-3 rounded-none px-3 text-left whitespace-normal lg:h-auto lg:px-4"
                onClick={() => onSelect(goal)}
              >
                <SignupGoalIcon goal={goal} />
                <span>{t(`goals.${goal}`)}</span>
                <ChevronRight
                  className="text-muted-foreground ml-auto"
                  aria-hidden
                />
              </Button>
            ),
        )}
      </div>
      <SignupJourneyFooter>
        <Button
          data-testid="signup-goal-exploring"
          variant="link"
          className="px-0"
          onClick={() => onSelect("exploring")}
        >
          {t("goals.exploring")}
        </Button>
      </SignupJourneyFooter>
    </>
  );
}
