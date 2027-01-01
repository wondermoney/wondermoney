import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { useLocale } from "next-intl";
import * as React from "react";
import {
  DayPicker,
  type DayPickerLocale,
  type DropdownProps,
} from "react-day-picker";
import { de } from "react-day-picker/locale/de";
import { enUS } from "react-day-picker/locale/en-US";
import { es } from "react-day-picker/locale/es";
import { fr } from "react-day-picker/locale/fr";
import { it } from "react-day-picker/locale/it";
import { pt } from "react-day-picker/locale/pt";

import { cn } from "@/lib/utils";

export type CalendarProps = React.ComponentProps<typeof DayPicker>;

/*
 * The reader's calendar: month and weekday names, the first day of the week
 * and the screen-reader labels all follow the app's next-intl locale. `pt` is
 * European Portuguese, as in `lib/utils/dateFnsLocale.ts`. These are
 * DayPicker's own locales (date-fns plus translated grid labels), so the
 * aria-labels on the days and the navigation are localised too.
 */
const dayPickerLocale = (locale: string): DayPickerLocale => {
  switch (locale) {
    case "pt":
    case "pt-PT":
      return pt;
    case "es":
    case "es-ES":
      return es;
    case "it":
    case "it-IT":
      return it;
    case "fr":
    case "fr-FR":
      return fr;
    case "de":
    case "de-DE":
      return de;
    default:
      return enUS;
  }
};

function Calendar({
  className,
  classNames,
  showOutsideDays = true,
  ...props
}: CalendarProps) {
  const appLocale = useLocale();
  const defaultStartMonth = props.startMonth ?? new Date(2000, 0, 1);
  const defaultEndMonth = props.endMonth ?? new Date(2100, 11, 31);
  return (
    <DayPicker
      showOutsideDays={showOutsideDays}
      locale={dayPickerLocale(appLocale)}
      // date-fns' `pt` starts the week on Sunday; Portugal starts it on Monday.
      weekStartsOn={
        props.weekStartsOn ?? (appLocale.startsWith("pt") ? 1 : undefined)
      }
      captionLayout="dropdown"
      navLayout="after"
      startMonth={defaultStartMonth}
      endMonth={defaultEndMonth}
      // Below `lg` a day is 44px high, and 44px wide where seven of them fit; on
      // the narrowest phones the columns shrink evenly and keep their height.
      className={cn("min-w-0 p-2 lg:p-3", className)}
      classNames={{
        months: "relative flex flex-col gap-4 md:flex-row",
        month: "flex min-w-0 flex-col gap-4 md:flex-1",
        month_caption: "flex h-11 items-center justify-center px-11 lg:h-8 lg:px-8",
        nav: "pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between gap-1",
        button_next: cn(
          "pointer-events-auto inline-flex size-11 items-center justify-center bg-transparent p-0 opacity-50 hover:opacity-100 lg:size-8",
        ),
        button_previous: cn(
          "pointer-events-auto inline-flex size-11 items-center justify-center bg-transparent p-0 opacity-50 hover:opacity-100 lg:size-8",
        ),
        // A narrow caption takes from the month; the year keeps its four digits.
        dropdowns:
          "[&>:first-child]:min-w-0 [&>:nth-child(2)]:shrink-0 flex h-11 w-full items-center justify-center gap-1 text-sm font-medium lg:h-8 lg:gap-2",
        chevron: "",
        months_dropdown: "w-36 lg:w-[8.25rem]",
        years_dropdown: "w-18 lg:w-[6.5rem]",
        month_grid: "w-full border-collapse space-y-1",
        weekdays: "flex",
        weekday:
          "text-muted-foreground flex-1 rounded-md font-normal text-[0.8rem]",
        week: "mt-1 flex w-full lg:mt-2",
        day: cn(
          "relative min-w-0 flex-1 p-0 text-center text-sm focus-within:relative focus-within:z-20 [&:has([aria-selected])]:bg-accent [&:has([aria-selected].day-outside)]:bg-accent/50 [&:has([aria-selected].day-range-end)]:rounded-r-md",
          props.mode === "range"
            ? "[&:has(>.day-range-end)]:rounded-r-md [&:has(>.day-range-start)]:rounded-l-md first:[&:has([aria-selected])]:rounded-l-md last:[&:has([aria-selected])]:rounded-r-md"
            : "[&:has([aria-selected])]:rounded-md",
        ),
        day_button: cn(
          "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0 hover:bg-accent hover:text-accent-foreground",
          "h-11 w-full p-0 font-normal aria-selected:opacity-100 lg:h-8",
        ),
        range_start: "day-range-start",
        range_end: "day-range-end",
        selected:
          "bg-primary text-primary-foreground hover:bg-primary hover:text-primary-foreground focus:bg-primary focus:text-primary-foreground",
        today: "bg-accent text-accent-foreground",
        outside:
          "day-outside text-muted-foreground aria-selected:bg-accent/50 aria-selected:text-muted-foreground",
        disabled: "text-muted-foreground opacity-50",
        range_middle:
          "aria-selected:bg-accent aria-selected:text-accent-foreground",
        hidden: "invisible",
        ...classNames,
      }}
      components={{
        Dropdown: ({
          className: dropdownClassName,
          options,
          ...selectProps
        }: DropdownProps) => (
          <span className="relative inline-flex items-center">
            <select
              className={cn(
                "border-input bg-background text-foreground focus-visible:border-ring focus-visible:ring-ring/50 hover:bg-accent h-11 max-w-full cursor-pointer appearance-none rounded-md border py-0 pr-6 pl-2 text-sm font-medium transition-colors outline-none focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-50 lg:h-8 lg:pr-8 lg:pl-3",
                dropdownClassName,
              )}
              {...selectProps}
            >
              {options?.map(({ disabled, label, value }) => (
                <option key={value} value={value} disabled={disabled}>
                  {label}
                </option>
              ))}
            </select>
            <ChevronDown className="text-muted-foreground pointer-events-none absolute right-1 icon-control lg:right-2" />
          </span>
        ),
        Chevron: ({ className: iconClassName, orientation, ...props }) => {
          if (orientation === "left") {
            return (
              <ChevronLeft className={cn("icon-action", iconClassName)} {...props} />
            );
          }
          if (orientation === "right") {
            return (
              <ChevronRight
                className={cn("icon-action", iconClassName)}
                {...props}
              />
            );
          }
          return (
            <ChevronDown className={cn("icon-control", iconClassName)} {...props} />
          );
        },
      }}
      {...props}
    />
  );
}
Calendar.displayName = "Calendar";

export { Calendar };
