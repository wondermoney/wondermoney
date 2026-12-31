"use client";

import * as React from "react";

/**
 * True below the content of a dialog, a sheet or a drawer, portalled children included.
 * `Popover` reads it, so a list opened there is the only thing an outside click closes.
 */
const InsideDialogContext = React.createContext(false);

export function InsideDialog({ children }: React.PropsWithChildren) {
  return <InsideDialogContext value>{children}</InsideDialogContext>;
}

export const useInsideDialog = () => React.useContext(InsideDialogContext);
