import type { ReactNode } from "react";

/** An example screen's one h1: the name the same screen has in the app. */
export function ExampleHeading({
  children,
  note,
}: {
  children: ReactNode;
  /** What the screen covers, such as its month. */
  note?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <h1 className="text-foreground text-base font-medium">{children}</h1>
      {note ? <p className="text-muted-foreground text-sm">{note}</p> : null}
    </header>
  );
}
