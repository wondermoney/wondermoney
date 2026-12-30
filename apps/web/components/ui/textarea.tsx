import * as React from "react";

import { fieldControl } from "@/components/ui/field-control";
import { cn } from "@/lib/utils";

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {}

const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, ...props }, ref) => {
    const normalizedProps = Object.prototype.hasOwnProperty.call(props, "value")
      ? props.value === undefined
        ? { ...props, value: "" }
        : props
      : props;
    return (
      <textarea
        className={cn(
          fieldControl,
          "bg-background placeholder:text-muted-foreground min-h-20",
          className,
        )}
        ref={ref}
        {...normalizedProps}
      />
    );
  },
);
Textarea.displayName = "Textarea";

export { Textarea };
