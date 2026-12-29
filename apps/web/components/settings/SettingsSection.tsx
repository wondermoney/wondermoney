import { type ReactNode, useId } from "react";

/**
 * One subject of a settings page: its title, what it does, and its controls
 * under them. A hairline separates it from the one above, as on every other
 * page (`Section`), with the description kept because a setting needs one.
 */
export function SettingsSection({
  title,
  description,
  action,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  /** What adds to the section, such as "Create rule". */
  action?: ReactNode;
  children?: ReactNode;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className="border-border border-t py-8 first:border-t-0 first:pt-0"
    >
      <SettingsHeading
        id={id}
        title={title}
        description={description}
        action={action}
      />
      {children ? <div className="mt-6 max-w-2xl">{children}</div> : null}
    </section>
  );
}

/** The head of a settings section, for a page whose table or list is wider than the text. */
export function SettingsHeading({
  id,
  title,
  description,
  action,
}: {
  id?: string;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0">
        <h2
          id={id}
          className="text-foreground text-lg font-semibold tracking-tight"
        >
          {title}
        </h2>
        {description ? (
          <p className="text-muted-foreground mt-1 max-w-prose text-sm">
            {description}
          </p>
        ) : null}
      </div>
      {action ? (
        <div className="flex max-w-full shrink-0 flex-wrap gap-2">{action}</div>
      ) : null}
    </div>
  );
}
