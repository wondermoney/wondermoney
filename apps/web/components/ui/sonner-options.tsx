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

export function AppToaster() {
  const { resolvedTheme } = useTheme();
  // DrawerDialog puts the main action at the bottom below this breakpoint.
  const isDesktop = useMediaQuery("(min-width: 768px)");
  return (
    <Toaster
      theme={resolvedTheme === "dark" ? "dark" : "light"}
      position={isDesktop ? "bottom-right" : "top-center"}
      mobileOffset={{ top: "calc(env(safe-area-inset-top, 0px) + 16px)" }}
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
