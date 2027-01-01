import { useEffect, useState } from "react";

/** One time a dialog, a sheet or a drawer is open: from when it opens until it starts to close. */
export type Opening = object;

const openings: Opening[] = [];

/** The dialog on top, where the person is; undefined when none is open. */
export const currentOpening = (): Opening | undefined => openings.at(-1);

export const isStillOpen = (opening: Opening) => openings.includes(opening);

/**
 * Records when a dialog opens and closes. The roots in `components/ui` (`dialog`, `sheet` and
 * `drawer`) call it, so what belongs to one opening of a form can end with it
 * (`useAdditiveMutation`) without the form saying so. It returns the `onOpenChange` to pass on.
 */
export function useOpening({
  defaultOpen = false,
  onOpenChange,
  open,
}: {
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  open?: boolean;
}) {
  const [ownOpen, setOwnOpen] = useState(defaultOpen);
  const isOpen = open ?? ownOpen;
  useEffect(() => {
    if (!isOpen) return;
    const opening = {};
    openings.push(opening);
    return () => {
      openings.splice(openings.indexOf(opening), 1);
    };
  }, [isOpen]);
  return (next: boolean) => {
    setOwnOpen(next);
    onOpenChange?.(next);
  };
}
