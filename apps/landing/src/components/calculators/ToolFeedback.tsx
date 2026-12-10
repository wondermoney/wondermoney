import { ThumbsDown, ThumbsUp } from "lucide-react";
import { useId, useState, useSyncExternalStore, type SubmitEvent } from "react";
import { Button } from "@/components/ui/button";
import { fieldControlClass } from "@/components/ui/fieldControl";
import { readConsentDecision, subscribeToConsent } from "@/lib/consent";
import type { Lang } from "@/lib/i18nLocale";
import { capturePostHogEvent } from "@/lib/posthog";
import { getTranslations } from "@/lib/translations";
import { cn } from "@/lib/utils";

const ratings = [
  { value: "up", icon: ThumbsUp },
  { value: "down", icon: ThumbsDown },
] as const;

type Rating = (typeof ratings)[number]["value"];

function analyticsEnabled() {
  return readConsentDecision(window.localStorage).purposes.analytics;
}

function watchAnalytics(onChange: () => void) {
  const unsubscribe = subscribeToConsent(window, onChange);
  window.addEventListener("storage", onChange);
  window.addEventListener("focus", onChange);
  return () => {
    unsubscribe();
    window.removeEventListener("storage", onChange);
    window.removeEventListener("focus", onChange);
  };
}

export default function ToolFeedback({ locale, tool }: { locale: Lang; tool: string }) {
  const enabled = useSyncExternalStore(watchAnalytics, analyticsEnabled, () => false);
  const [vote, setVote] = useState<{ rating: Rating; id: string }>();
  const [commentSent, setCommentSent] = useState(false);
  const id = useId();
  const t = getTranslations(locale);

  if (!enabled) return null;

  function rate(rating: Rating) {
    if (vote || !analyticsEnabled()) return;
    const feedbackId = window.crypto.randomUUID();
    capturePostHogEvent("tool_feedback", { tool, locale, rating, feedback_id: feedbackId });
    setVote({ rating, id: feedbackId });
  }

  function submitComment(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (vote?.rating !== "down" || commentSent || !analyticsEnabled()) return;
    const comment = new FormData(event.currentTarget).get("comment")?.toString().trim();
    if (!comment) return;
    capturePostHogEvent("tool_feedback_comment", { tool, locale, feedback_id: vote.id, comment });
    setCommentSent(true);
  }

  return (
    <div className="ph-no-capture mt-6 border-t border-border pt-3 print:hidden">
      <div role="group" aria-labelledby={id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p id={id} className="text-sm text-ink-2">{t("tools.feedback.question")}</p>
        <div className="flex gap-1">
          {ratings.map(({ value, icon: Icon }) => (
            <Button
              key={value}
              type="button"
              size="icon"
              variant="ghost"
              aria-label={t(`tools.feedback.${value}`)}
              aria-pressed={vote?.rating === value}
              aria-disabled={Boolean(vote)}
              className="aria-pressed:bg-accent aria-pressed:text-primary aria-disabled:cursor-default"
              onClick={() => rate(value)}
            >
              <Icon aria-hidden="true" className="size-4" />
            </Button>
          ))}
        </div>
        <p role="status" className="text-sm text-muted-foreground">
          {vote && t(commentSent ? "tools.feedback.commentThanks" : "tools.feedback.thanks")}
        </p>
      </div>
      {vote?.rating === "down" && !commentSent && (
        <form className="mt-2 max-w-md space-y-2" onSubmit={submitComment}>
          <label htmlFor={`${id}-comment`} className="block text-sm font-medium">
            {t("tools.feedback.commentLabel")}
          </label>
          <textarea
            id={`${id}-comment`}
            name="comment"
            rows={2}
            maxLength={300}
            aria-describedby={`${id}-hint`}
            className={cn(fieldControlClass, "block h-auto resize-y px-3 py-2")}
          />
          <p id={`${id}-hint`} className="text-sm text-muted-foreground">{t("tools.feedback.commentHint")}</p>
          <Button type="submit" variant="outline" size="sm">{t("tools.feedback.send")}</Button>
        </form>
      )}
    </div>
  );
}
