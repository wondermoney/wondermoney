"use client";

import * as PopoverPrimitive from "@radix-ui/react-popover";
import * as React from "react";

import { cn } from "@/lib/utils";

import { useInsideDialog } from "./inside-dialog";

/**
 * Inside a dialog, a sheet or a drawer it is modal: a click outside then closes the popover alone,
 * not the form behind it with what was typed. On a page it isn't, and the page still scrolls.
 */
const Popover = (props: React.ComponentProps<typeof PopoverPrimitive.Root>) => {
  const insideDialog = useInsideDialog();
  return <PopoverPrimitive.Root modal={insideDialog} {...props} />;
};

const PopoverTrigger = PopoverPrimitive.Trigger;

type PopoverContentProps = React.ComponentPropsWithoutRef<
  typeof PopoverPrimitive.Content
> & {
  portalled?: boolean;
  container?: React.ComponentPropsWithoutRef<
    typeof PopoverPrimitive.Portal
  >["container"];
};

const PopoverContent = React.forwardRef<
  React.ElementRef<typeof PopoverPrimitive.Content>,
  PopoverContentProps
>(
  (
    {
      className,
      align = "center",
      sideOffset = 4,
      collisionPadding = 12,
      portalled = true,
      container,
      ...props
    },
    ref,
  ) => {
    const content = (
      <PopoverPrimitive.Content
        ref={ref}
        align={align}
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        className={cn(
          // Radix flips a popover that does not fit below its trigger, but a
          // popover taller than the space on either side simply overflows (the
          // category picker can open above the top of the viewport, leaving its
          // search box unreachable). Capping at the available
          // height makes the content responsible for fitting, which for a
          // command list means the list scrolls instead of the popover growing.
          "bg-popover text-popover-foreground data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 pointer-events-auto z-50 max-h-(--radix-popover-content-available-height) w-72 rounded-md border p-4 shadow-md outline-hidden",
          className,
        )}
        {...props}
      />
    );

    if (!portalled) return content;

    return (
      <PopoverPrimitive.Portal container={container}>
        {content}
      </PopoverPrimitive.Portal>
    );
  },
);
PopoverContent.displayName = PopoverPrimitive.Content.displayName;

export { Popover, PopoverContent, PopoverTrigger };
