import * as React from "react";

import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { cn } from "@/lib/utils";

export type ChartCardProps = React.ComponentPropsWithoutRef<typeof Card> & {
  title?: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
  contentClassName?: string;
};

export const ChartCard = React.forwardRef<HTMLDivElement, ChartCardProps>(
  function ChartCard(
    {
      title,
      description,
      actions,
      footer,
      children,
      className,
      contentClassName,
      ...cardProps
    },
    ref,
  ) {
    return (
      <Card ref={ref} className={cn(className)} {...cardProps}>
        {(title || description || actions) && (
          <CardHeader className="flex-row flex-wrap items-start justify-between gap-4 p-4">
            <div className="space-y-1">
              {title ? <CardTitle>{title}</CardTitle> : null}
              {description ? (
                <CardDescription>{description}</CardDescription>
              ) : null}
            </div>
            {actions ? (
              <div className="flex max-w-full flex-wrap items-center gap-2">
                {actions}
              </div>
            ) : null}
          </CardHeader>
        )}
        <CardContent
          className={cn(
            "p-4",
            (title || description || actions) && "pt-0",
            contentClassName,
          )}
        >
          {children}
        </CardContent>
        {footer ? <CardFooter className="p-4 pt-0">{footer}</CardFooter> : null}
      </Card>
    );
  },
);

ChartCard.displayName = "ChartCard";
