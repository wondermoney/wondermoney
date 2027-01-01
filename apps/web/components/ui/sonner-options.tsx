"use client";

import {
  AlertTriangle,
  CheckCircle,
  Info,
  Loader,
  XCircle,
} from "lucide-react";
import { useTheme } from "next-themes";
import type { CSSProperties } from "react";
import { Toaster } from "sonner";

import { useMediaQuery } from "@/lib/utils/useMediaQuery";

// Sonner sets these variables on the stack, including its own versions of
// three status tokens. Inherit those from the app so icons and borders agree.
const surface = {
  "--normal-bg": "var(--popover)",
  "--normal-text": "var(--popover-foreground)",
  "--normal-border": "var(--border)",
  "--normal-bg-hover": "var(--muted)",
  "--normal-border-hover": "var(--input)",
  "--success-text": "inherit",
  "--warning-text": "inherit",
  "--info-text": "inherit",
} as CSSProperties;

// `--toast-top` is 16px, or 8px under the header of a full-height form while one is open (`globals.css`).
const phoneOffset = { top: "calc(env(safe-area-inset-top, 0px) + var(--toast-top))" };

export function AppToaster() {
  const { resolvedTheme } = useTheme();
  // Below this breakpoint a DrawerDialog has its main action at the bottom, or in the header
  // of a full-height form, so a toast sits at the top, under that header if there is one.
  const isDesktop = useMediaQuery("(min-width: 768px)");
  return (
    <Toaster
      theme={resolvedTheme === "dark" ? "dark" : "light"}
      position={isDesktop ? "bottom-right" : "top-center"}
      // `mobileOffset` only applies up to 600px.
      offset={isDesktop ? undefined : phoneOffset}
      mobileOffset={phoneOffset}
      style={surface}
      toastOptions={{
        classNames: {
          toast: "font-sans shadow-lg!",
          description: "text-muted-foreground!",
          actionButton: "bg-primary! text-primary-foreground!",
          cancelButton: "bg-muted! text-muted-foreground!",
          success: "border-success-text/50!",
          error: "border-destructive-text/50!",
          warning: "border-warning-text/50!",
          info: "border-info-text/50!",
        },
      }}
      icons={{
        success: <CheckCircle className="text-success-text h-4 w-4" />,
        info: <Info className="text-info-text h-4 w-4" />,
        warning: <AlertTriangle className="text-warning-text h-4 w-4" />,
        error: <XCircle className="text-destructive-text h-4 w-4" />,
        loading: <Loader className="text-muted-foreground h-4 w-4 animate-spin" />,
      }}
    />
  );
}
