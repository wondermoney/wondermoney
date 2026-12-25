"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Carousel,
  type CarouselApi,
  CarouselContent,
  CarouselItem,
} from "@/components/ui/carousel";
import { PreviewBadge } from "@/components/ui/PreviewBadge";
import { cn } from "@/lib/utils";

export type OnboardingSlide = {
  preview: ReactNode;
  content: string;
};

interface OnboardingCarouselProps {
  slides: OnboardingSlide[];
  onComplete: () => void;
  nextLabel: string;
  completeLabel: string;
}

export function OnboardingCarousel({
  slides,
  onComplete,
  nextLabel,
  completeLabel,
}: OnboardingCarouselProps) {
  const t = useTranslations("onboarding");
  const [api, setApi] = React.useState<CarouselApi>();
  // Read the slide position straight from Embla, re-reading when it moves.
  const subscribe = React.useCallback(
    (onChange: () => void) => {
      if (!api) return () => {};
      api.on("select", onChange);
      api.on("reInit", onChange);
      return () => {
        api.off("select", onChange);
        api.off("reInit", onChange);
      };
    },
    [api],
  );
  const current = React.useSyncExternalStore(
    subscribe,
    () => api?.selectedScrollSnap() ?? 0,
    () => 0,
  );
  const count = React.useSyncExternalStore(
    subscribe,
    () => api?.scrollSnapList().length ?? 0,
    () => 0,
  );

  const isLastSlide = current === count - 1;

  function handleNext() {
    if (isLastSlide) {
      onComplete();
    } else {
      api?.scrollNext();
    }
  }

  return (
    <div className="px-4 py-2 md:px-0">
      <Carousel setApi={setApi}>
        <CarouselContent>
          {slides.map((slide, index) => (
            <CarouselItem key={index}>
              <Card className="h-full">
                <CardContent className="flex flex-col items-center justify-center p-6">
                  {/* The amounts are in the reader's own currency: say they are made up. */}
                  <PreviewBadge className="mb-2 self-end" />
                  <div className="mb-4 max-h-70 w-full overflow-y-auto rounded-md">
                    {slide.preview}
                  </div>
                  <p className="text-muted-foreground mt-2 text-center">
                    {slide.content}
                  </p>
                </CardContent>
              </Card>
            </CarouselItem>
          ))}
        </CarouselContent>
      </Carousel>

      <div className="mt-4 flex justify-center gap-2">
        {Array.from({ length: count }).map((_, index) => (
          <button
            key={index}
            type="button"
            aria-label={t("slide", { number: index + 1, count })}
            aria-current={index === current}
            className={cn(
              "h-2 w-2 rounded-full transition-colors",
              index === current ? "bg-primary" : "bg-muted",
            )}
            onClick={() => api?.scrollTo(index)}
          />
        ))}
      </div>

      <div className="mt-4">
        <Button onClick={handleNext} className="w-full">
          {isLastSlide ? completeLabel : nextLabel}
        </Button>
      </div>
    </div>
  );
}
