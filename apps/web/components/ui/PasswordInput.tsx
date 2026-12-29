"use client";

import { Eye, EyeOff } from "lucide-react";
import { useTranslations } from "next-intl";
import * as React from "react";

import { Input, type InputProps } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export type PasswordInputProps = Omit<
  InputProps,
  "type" | "endAdornment" | "endAdornmentClassName"
>;

/**
 * A password field with a show/hide control on its right edge, so the person
 * can check what they typed. It starts masked. The button names the action it
 * performs ("Show password" / "Hide password"), the same convention as the
 * privacy toggle, and it is `type="button"` so pressing it never submits the
 * form. Everything else (ref, `FormControl`'s id and aria props) goes to the
 * inner `<input>`; `className` styles the input and `wrapperClassName` the
 * bordered box around it, so a field background like `bg-card` belongs on
 * the wrapper.
 */
const PasswordInput = React.forwardRef<HTMLInputElement, PasswordInputProps>(
  ({ disabled, ...props }, ref) => {
    const t = useTranslations();
    const [visible, setVisible] = React.useState(false);
    const label = visible ? t("hide-password") : t("show-password");
    const Glyph = visible ? EyeOff : Eye;
    return (
      <Input
        ref={ref}
        type={visible ? "text" : "password"}
        disabled={disabled}
        endAdornmentClassName="pr-0 flex h-full"
        endAdornment={
          <button
            type="button"
            onClick={() => setVisible((current) => !current)}
            disabled={disabled}
            aria-label={label}
            title={label}
            className={cn(
              "text-muted-foreground hover:text-foreground focus-visible:ring-ring flex h-full w-11 shrink-0 items-center justify-center rounded-r-md",
              "transition-colors duration-[var(--duration-micro)] ease-out motion-reduce:transition-none",
              "focus-visible:ring-2 focus-visible:outline-hidden focus-visible:ring-inset",
              "disabled:cursor-not-allowed",
            )}
          >
            <Glyph aria-hidden="true" className="icon-control" />
          </button>
        }
        {...props}
      />
    );
  },
);
PasswordInput.displayName = "PasswordInput";

export { PasswordInput };
