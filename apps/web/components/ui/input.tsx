import type { JSX } from "react";
import * as React from "react";

import { fieldControl, fieldGroup } from "@/components/ui/field-control";
import { cn } from "@/lib/utils";

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  startAdornment?: JSX.Element;
  endAdornment?: JSX.Element;
  wrapperClassName?: string;
  startAdornmentClassName?: string;
  endAdornmentClassName?: string;
}

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  (
    {
      className,
      wrapperClassName,
      type,
      startAdornment,
      startAdornmentClassName,
      endAdornment,
      endAdornmentClassName,
      ...props
    },
    ref,
  ) => {
    const hasAdornment = Boolean(startAdornment) || Boolean(endAdornment);
    const normalizedProps = Object.prototype.hasOwnProperty.call(props, "value")
      ? props.value === undefined
        ? { ...props, value: "" }
        : props
      : props;
    return (
      <>
        {hasAdornment ? (
          <div
            className={cn(
              fieldGroup,
              "h-11 lg:h-10 items-center justify-center bg-transparent",
              wrapperClassName,
            )}
            data-disabled={props.disabled}
          >
            {startAdornment && (
              <div
                className={cn(
                  "text-muted-foreground shrink-0 pl-4 font-normal",
                  startAdornmentClassName,
                )}
              >
                {startAdornment}
              </div>
            )}
            <input
              type={type}
              className={cn(
                // The side without an adornment keeps the plain field's 16px,
                // so text lines up with every other input in the form.
                startAdornment ? "pl-2" : "pl-4",
                endAdornment ? "pr-2" : "pr-4",
                "placeholder:text-muted-foreground text-ellipsis flex size-full min-w-0 flex-1 rounded-md border-none bg-transparent py-2 text-base lg:text-sm shadow-none outline-hidden file:bg-transparent file:text-sm file:font-medium focus:ring-0 focus:ring-offset-0 focus-visible:border-none focus-visible:shadow-none focus-visible:outline-hidden",
                className,
              )}
              ref={ref}
              {...normalizedProps}
            />
            {endAdornment && (
              <div
                className={cn(
                  "text-muted-foreground pr-4 font-normal",
                  endAdornmentClassName,
                )}
              >
                {endAdornment}
              </div>
            )}
          </div>
        ) : (
          <input
            type={type}
            className={cn(
              fieldControl,
              "placeholder:text-muted-foreground text-ellipsis h-11 lg:h-10 bg-transparent file:border-0 file:bg-transparent file:text-sm file:font-medium",
              className,
            )}
            ref={ref}
            {...normalizedProps}
          />
        )}
      </>
    );
  },
);
Input.displayName = "Input";

export { Input };
