"use client";

import { useControllableState } from "@radix-ui/react-use-controllable-state";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/ui/drawer";
import { usePageStart } from "@/lib/hooks/use-page-start";
import { cn } from "@/lib/utils";
import { useMediaQuery } from "@/lib/utils/useMediaQuery";

type Props = {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onOpen?: () => void;
  onClose?: () => void;
  defaultOpen?: boolean;
  trigger?: React.ReactNode;
  triggerLabel?: string;
  title?: string;
  description?: string;
  closable?: boolean;
  /** False keeps it open against Escape, outside clicks, the close button and a swipe. */
  dismissible?: boolean;
  contentClassName?: string;
  footer?: React.ReactNode;
  /** Focused tasks on phones. A single submit can sit opposite Cancel. */
  mobileForm?: "single-action" | "multiple-actions";
  /**
   * Which page this shows, for a dialog that goes through several: each new one opens at its top,
   * with focus on its title.
   */
  page?: string;
  visuallyHiddenHeader?: boolean;
};

/** The headers of the full-height forms on the page, the one on top last. */
const formHeaders: HTMLElement[] = [];

function showFormHeaderHeight() {
  const { style } = document.documentElement;
  const header = formHeaders.at(-1);
  if (header) {
    style.setProperty("--form-header-height", `${header.offsetHeight}px`);
  } else {
    style.removeProperty("--form-header-height");
  }
}

/**
 * Keeps `--form-header-height` at the height of the open form's header, which grows with a title
 * that wraps and with the browser's text size, so that messages start under it (`globals.css`).
 */
function trackFormHeader(header: HTMLElement | null) {
  if (!header || typeof ResizeObserver === "undefined") return;
  formHeaders.push(header);
  const observer = new ResizeObserver(showFormHeaderHeight);
  observer.observe(header);
  return () => {
    observer.disconnect();
    formHeaders.splice(formHeaders.indexOf(header), 1);
    showFormHeaderHeight();
  };
}

export function DrawerDialog({
  open: controlledOpen,
  onOpenChange,
  onOpen,
  onClose,
  defaultOpen = false,
  contentClassName,
  triggerLabel,
  trigger,
  title,
  description,
  footer,
  mobileForm,
  page,
  closable,
  dismissible = true,
  visuallyHiddenHeader = false,
  children,
}: React.PropsWithChildren<Props>) {
  const t = useTranslations();
  const [open, setOpen] = useControllableState({
    prop: controlledOpen,
    onChange: (newOpen) => {
      onOpenChange?.(newOpen);
      if (newOpen) {
        onOpen?.();
      } else {
        onClose?.();
      }
    },
    defaultProp: defaultOpen,
  });

  const { contentRef, titleRef } = usePageStart(page);
  const titleProps = page
    ? { ref: titleRef, tabIndex: -1, className: "outline-hidden" }
    : {};
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const hasHeader = title || description;
  const dialogContentProps = description
    ? {}
    : ({ "aria-describedby": undefined } as const);

  if (isDesktop) {
    return (
      <Dialog
        open={open}
        onOpenChange={(newOpen) => {
          if (newOpen || dismissible) setOpen(newOpen);
        }}
      >
        {trigger ? (
          <DialogTrigger asChild>{trigger}</DialogTrigger>
        ) : triggerLabel ? (
          <DialogTrigger asChild>
            <Button className="h-9 rounded-md px-3 md:h-10 md:px-4 md:py-2">
              {triggerLabel}
            </Button>
          </DialogTrigger>
        ) : null}
        {/* `max-h-[85dvh] overflow-y-auto`: without a height bound on the
            content itself, a tall form pushes its own footer past the bottom of
            the viewport and the submit button is unreachable. The viewport
            wrapper in dialog.tsx does not prevent that on its own, so it is not
            a substitute — keep both.

            The cost is that this makes DialogContent a scroll container, and a
            popover rendered inside it would be constrained/clipped by it. That
            is paid for by portalling instead: every searchable-select popover
            renders at body level (see components/ui/combobox*.tsx and
            components/CategoryComboBoxForm.tsx), so nothing that can open over
            this dialog lives inside this scroll container; the lint config
            rejects `portalled={false}`. */}
        <DialogContent
          className={cn(
            "flex max-h-[85dvh] flex-col overflow-hidden",
            contentClassName,
          )}
          {...dialogContentProps}
        >
          {hasHeader && (
            <DialogHeader
              className={visuallyHiddenHeader ? "sr-only" : undefined}
            >
              {title && <DialogTitle {...titleProps}>{title}</DialogTitle>}
              {description && (
                <DialogDescription>{description}</DialogDescription>
              )}
            </DialogHeader>
          )}
          {/* The scroll container clips at its padding box, so it is 4px wider
              than the content on every side: room for a field's focus ring
              (2px ring + 2px offset), which was cut off at the edges. */}
          <div
            ref={contentRef}
            className="-m-1 min-h-0 flex-1 overflow-y-auto p-1"
          >
            {children}
          </div>
          {footer ? (
            <>
              <DialogFooter className="border-border shrink-0 border-t pt-4">
                {footer}
              </DialogFooter>
            </>
          ) : closable ? (
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="secondary">
                  {t("close")}
                </Button>
              </DialogClose>
            </DialogFooter>
          ) : null}
        </DialogContent>
      </Dialog>
    );
  }

  const focused = Boolean(mobileForm && title && !visuallyHiddenHeader);
  const headerAction = focused && mobileForm === "single-action";
  return (
    <Drawer
      open={open}
      onOpenChange={setOpen}
      dismissible={dismissible}
      handleOnly={focused}
      shouldScaleBackground={!focused}
    >
      {trigger ? (
        <DrawerTrigger asChild>{trigger}</DrawerTrigger>
      ) : triggerLabel ? (
        <DrawerTrigger asChild>
          <Button className="h-9 rounded-md px-3 md:h-10 md:px-4 md:py-2">
            {triggerLabel}
          </Button>
        </DrawerTrigger>
      ) : null}
      <DrawerContent
        showHandle={!focused}
        className={cn(
          contentClassName,
          focused &&
            "mt-0 h-dvh max-h-dvh rounded-none border-0 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]",
        )}
      >
        {focused ? (
          // The submit's column grows to its longest word. With enlarged text
          // (under 20rem) there is no room for that, so the label breaks anywhere,
          // as the title always may: it can hold a name someone typed.
          <DrawerHeader ref={trackFormHeader} data-form-header className="min-h-14 shrink-0 grid-cols-[1fr_1.6fr_1fr] items-center gap-2 p-0 px-4 py-1.5 text-center shadow-[inset_0_-1px_0_var(--border)] min-[20rem]:max-[23rem]:gap-1 min-[20rem]:grid-cols-[1fr_1.6fr_minmax(min-content,1fr)] sm:text-center">
            <DrawerClose asChild>
              <Button
                type="button"
                variant="link"
                disabled={!dismissible}
                className="text-foreground h-auto min-h-11 min-w-11 justify-self-start p-0"
              >
                {t("cancel")}
              </Button>
            </DrawerClose>
            <DrawerTitle
              {...titleProps}
              className="text-base font-medium [overflow-wrap:anywhere]"
            >
              {title}
            </DrawerTitle>
            {headerAction && (
              <div className="[&>button]:text-primary min-w-0 justify-self-end [&>button]:h-auto [&>button]:min-h-11 [&>button]:max-w-full [&>button]:min-w-11 [&>button]:bg-transparent [&>button]:gap-y-1 [&>button]:p-0 [&>button]:[overflow-wrap:anywhere] [&>button]:whitespace-normal max-[23rem]:[&>button]:flex-wrap min-[20rem]:[&>button]:wrap-break-word">
                {footer}
              </div>
            )}
          </DrawerHeader>
        ) : (
          hasHeader && (
            <DrawerHeader
              className={visuallyHiddenHeader ? "sr-only" : "mb-4 text-left"}
            >
              {title && <DrawerTitle {...titleProps}>{title}</DrawerTitle>}
              {description && (
                <DrawerDescription>{description}</DrawerDescription>
              )}
            </DrawerHeader>
          )
        )}
        <div
          ref={contentRef}
          className={cn(
            "min-h-0 overflow-y-auto px-4 pb-4 md:px-0",
            focused && "flex-1 pt-4",
          )}
        >
          {focused && description && (
            <DrawerDescription className="mb-4">
              {description}
            </DrawerDescription>
          )}
          {children}
        </div>
        {footer && !headerAction ? (
          <>
            <DrawerFooter>{footer}</DrawerFooter>
          </>
        ) : closable ? (
          <DrawerFooter>
            <DrawerClose asChild>
              <Button type="button" variant="secondary">
                {t("close")}
              </Button>
            </DrawerClose>
          </DrawerFooter>
        ) : null}
      </DrawerContent>
    </Drawer>
  );
}
