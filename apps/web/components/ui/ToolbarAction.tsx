import { forwardRef, type ReactNode } from "react";

import { cn } from "@/lib/utils";

import { Button, type ButtonProps } from "./button";

interface ToolbarActionProps extends Omit<ButtonProps, "children"> {
  label: string;
  icon: ReactNode;
  mobileLabel?: string;
}

/** Page actions share the heading row on phones; their tap targets stay 44px. */
export const ToolbarAction = forwardRef<HTMLButtonElement, ToolbarActionProps>(
  ({ label, icon, mobileLabel, className, variant, ...props }, ref) => (
    <Button
      ref={ref}
      variant={variant}
      aria-label={label}
      title={label}
      className={cn(
        "h-auto min-h-11 max-w-full min-w-0 [overflow-wrap:anywhere] whitespace-normal lg:min-h-10",
        className,
      )}
      {...props}
    >
      {icon}
      <span className={mobileLabel ? "hidden sm:inline" : undefined}>
        {label}
      </span>
      {mobileLabel ? <span className="sm:hidden">{mobileLabel}</span> : null}
    </Button>
  ),
);
ToolbarAction.displayName = "ToolbarAction";
