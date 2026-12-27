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
  /**
   * Which page this shows, for a dialog that goes through several: each new one opens at its top,
   * with focus on its title.
   */
  page?: string;
  visuallyHiddenHeader?: boolean;
};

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

  return (
    <Drawer open={open} onOpenChange={setOpen} dismissible={dismissible}>
      {trigger ? (
        <DrawerTrigger asChild>{trigger}</DrawerTrigger>
      ) : triggerLabel ? (
        <DrawerTrigger asChild>
          <Button className="h-9 rounded-md px-3 md:h-10 md:px-4 md:py-2">
            {triggerLabel}
          </Button>
        </DrawerTrigger>
      ) : null}
      <DrawerContent className={contentClassName}>
        {hasHeader && (
          <DrawerHeader
            className={visuallyHiddenHeader ? "sr-only" : "mb-4 text-left"}
          >
            {title && <DrawerTitle {...titleProps}>{title}</DrawerTitle>}
            {description && (
              <DrawerDescription>{description}</DrawerDescription>
            )}
          </DrawerHeader>
        )}
        <div
          ref={contentRef}
          className="min-h-0 overflow-y-auto px-4 pb-4 md:px-0"
        >
          {children}
        </div>
        {footer ? (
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
