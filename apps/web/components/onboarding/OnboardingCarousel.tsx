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
  onNext?: () => void;
  ref?: React.Ref<HTMLDivElement>;
  nextLabel: string;
  completeLabel: string;
}

export function OnboardingCarousel({
  slides,
  onComplete,
  onNext,
  ref,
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
      if (api?.canScrollNext()) onNext?.();
      api?.scrollNext();
    }
  }

  return (
    <div ref={ref} className="px-4 py-2 md:px-0">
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

      {/* The buttons' own height is the space above and below the dots. */}
      <div className="mb-1 flex justify-center">
        {Array.from({ length: count }).map((_, index) => (
          <button
            key={index}
            type="button"
            aria-label={t("slide", { number: index + 1, count })}
            aria-current={index === current}
            className="focus-visible:ring-ring flex size-11 items-center justify-center rounded-md focus-visible:ring-2 focus-visible:outline-hidden focus-visible:ring-inset"
            onClick={() => api?.scrollTo(index)}
          >
            {/* Told apart by width too, not only by colour. */}
            <span
              aria-hidden="true"
              className={cn(
                "h-2 rounded-full",
                index === current ? "bg-primary w-4" : "bg-input w-2",
              )}
            />
          </button>
        ))}
      </div>

      <Button onClick={handleNext} className="w-full">
        {isLastSlide ? completeLabel : nextLabel}
      </Button>
    </div>
  );
}
