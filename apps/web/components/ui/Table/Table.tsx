"use client";

import {
  type ColumnVisibilityState,
  type ExpandedState,
  flexRender,
  type RowData,
  type RowSelectionState,
  type SortingState,
  type TableFeatures,
  type TableMeta,
  useTable,
} from "@tanstack/react-table";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { cn } from "@/lib/utils";

import { Button } from "../button";
import { Checkbox } from "../checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "../dropdown-menu";
import {
  Pagination,
  SimpleTable,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from ".";
import TableEmptyState from "./EmptyState";
import {
  type ColumnDef,
  type DataTableFeatures,
  dataTableFeatures,
  type Row,
  type Table as TableType,
} from "./features";
import { useOverflowsX } from "./useOverflowsX";
import { usePaginationReset, useUrlPagination } from "./useUrlPagination";

const EMPTY_SORTING: SortingState = [];

declare module "@tanstack/react-table" {
  interface TableMeta<
    in out TFeatures extends TableFeatures,
    in out TData extends RowData,
  > {
    updateData?: (row: Row<TData>, columnId: string, value: string) => void;
    getRowStyles?: (row: Row<TData>) => React.CSSProperties;
    getRowClasses?: (row: Row<TData>) => Record<string, boolean>;
    getBodyClasses?: () => string;
  }
}

interface DataTableProps<TData extends RowData> {
  columns: ColumnDef<TData>[];
  data: TData[];
  withSorting?: boolean;
  withExpandableRows?: boolean;
  withPagination?: boolean;
  pageParamName?: string;
  pageSizeParamName?: string;
  paginationResetKey?: string | number;
  paginationDataReady?: boolean;
  paginationBoundsKnown?: boolean;
  withColumnVisibility?: boolean;
  withSelectRow?: boolean;
  withMultiSelectRow?: boolean;
  /** Says, and fades the edge, when the table is wider than its box. */
  withScrollAffordance?: boolean;
  scrollAffordanceLabel?: string;
  defaultExpanded?: boolean;
  debugTable?: boolean;
  onRowClick?: (row: Row<TData>) => void;
  onRowSelectionChange?: (rows: Row<TData>[]) => void;
  /** Which rows may be selected; every row when left out. */
  canSelectRow?: (row: TData) => boolean;
  meta?: TableMeta<DataTableFeatures, TData>;
  sticky?: boolean;
  footerActions?: React.ReactNode;
  tableRef?: React.RefObject<TableType<TData> | null>;
  /** Rows the server matched before its own `limit`. See `Pagination`. */
  serverTotal?: number;
  /**
   * `ledger` is a table on the canvas: its outer cells sit on the page margin.
   * `default` keeps a gutter at the edges, for a table inside a bordered box.
   */
  variant?: "default" | "ledger";
}

export function Table<TData extends RowData>({
  columns,
  data,
  withSorting = false,
  withExpandableRows = false,
  withPagination = false,
  pageParamName = "page",
  pageSizeParamName = "size",
  paginationResetKey,
  paginationDataReady = true,
  paginationBoundsKnown = true,
  withColumnVisibility = false,
  withSelectRow = false,
  withMultiSelectRow = false,
  withScrollAffordance = false,
  scrollAffordanceLabel,
  debugTable = false,
  defaultExpanded = false,
  onRowClick,
  onRowSelectionChange,
  canSelectRow,
  meta,
  sticky = false,
  footerActions,
  tableRef,
  serverTotal,
  variant = "default",
}: DataTableProps<TData>) {
  const isLedger = variant === "ledger";
  const t = useTranslations();
  const affordanceLabel =
    scrollAffordanceLabel ?? t("scroll-horizontally-hint");

  const scrollerRef = useRef<HTMLDivElement>(null);
  const { overflows, moreToRight } = useOverflowsX(
    scrollerRef,
    withScrollAffordance,
  );

  const [sorting, setSorting] = useState<SortingState>([]);
  const [expanded, setExpanded] = useState<ExpandedState>(
    defaultExpanded === true ? true : {},
  );
  const [columnVisibility, setColumnVisibility] =
    useState<ColumnVisibilityState>({});
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  const { pagination, onPaginationChange } = useUrlPagination(
    withPagination,
    pageParamName,
    pageSizeParamName,
  );
  const sortKey = withSorting
    ? JSON.stringify(sorting.map(({ id, desc }) => [id, desc]))
    : "disabled";
  const table = useTable({
    features: dataTableFeatures,
    data,
    columns,
    state: {
      sorting: withSorting ? sorting : EMPTY_SORTING,
      pagination,
      expanded: withExpandableRows ? expanded : {},
      columnVisibility: withColumnVisibility ? columnVisibility : {},
      rowSelection: withSelectRow || withMultiSelectRow ? rowSelection : {},
    },
    onExpandedChange: withExpandableRows ? setExpanded : undefined,
    onSortingChange: withSorting ? setSorting : undefined,
    onPaginationChange,
    onColumnVisibilityChange: setColumnVisibility,
    enableRowSelection:
      withSelectRow && canSelectRow
        ? (row) => canSelectRow(row.original)
        : withSelectRow,
    enableMultiRowSelection: withMultiSelectRow,
    onRowSelectionChange: setRowSelection,
    getSubRows: (row) => (row as { subRows?: TData[] }).subRows,
    // v8 left out a row model to switch its stage off; v9 registers every row
    // model once in `dataTableFeatures`, so a table without pagination says so
    // here and keeps every row on one page.
    manualPagination: !withPagination,
    debugTable,
    // usePaginationReset owns explicit data, sort, and filter resets.
    autoResetPageIndex: false,
    meta,
  });

  usePaginationReset({
    enabled: withPagination,
    data,
    sortKey,
    resetKey: paginationResetKey,
    dataReady: paginationDataReady,
    boundsKnown: paginationBoundsKnown,
    pageSize: pagination.pageSize,
    pageCount: table.getPageCount(),
    pageParamName,
    pageSizeParamName,
  });

  useEffect(() => {
    if (tableRef) tableRef.current = table;
  }, [tableRef, table]);

  const hasFooter =
    table
      .getFooterGroups()
      .map((group) =>
        group.headers.map((header) => header.column.columnDef.footer),
      )
      .flat()
      .filter(Boolean).length > 0;

  // v9 hands back a new table instance on every render, so this effect runs on
  // every render too. Report only when the selected ids change, as v8's stable
  // instance did: a parent that stores the rows in state would otherwise
  // re-render, be re-told the same selection, and loop until React gives up.
  const reportedSelection = useRef<string | null>(null);
  useEffect(() => {
    if ((withSelectRow || withMultiSelectRow) && onRowSelectionChange) {
      const selectedIds = Object.keys(rowSelection).filter(
        (key) => rowSelection[key],
      );
      const signature = selectedIds.join("\u0000");
      if (reportedSelection.current === signature) return;
      reportedSelection.current = signature;
      onRowSelectionChange(selectedIds.map((key) => table.getRow(key)));
    }
  }, [
    rowSelection,
    onRowSelectionChange,
    withSelectRow,
    table,
    withMultiSelectRow,
  ]);

  return (
    <>
      {withColumnVisibility && (
        <div className="flex items-center py-4">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" className="ml-auto">
                Columns
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              {table
                .getAllColumns()
                .filter((column) => column.getCanHide())
                .map((column) => {
                  return (
                    <Checkbox
                      key={column.id}
                      className="capitalize"
                      checked={column.getIsVisible()}
                      onCheckedChange={(value) =>
                        column.toggleVisibility(!!value)
                      }
                    >
                      {column.id}
                    </Checkbox>
                  );
                })}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
      {overflows && (
        <p className="text-muted-foreground mb-2 text-xs">{affordanceLabel}</p>
      )}
      <div className="max-w-full">
        <div className="relative">
          <div
            ref={scrollerRef}
            className="block overflow-x-auto overflow-y-hidden"
          >
            <SimpleTable
              className={cn(
                // The ledger's outer cells sit on the page margin, under the rule.
                isLedger &&
                  "lg:[&_td]:px-4 [&_td:first-child]:pl-0 [&_td:last-child]:pr-0 lg:[&_th]:px-4 [&_th:first-child]:pl-0 [&_th:last-child]:pr-0",
              )}
            >
              <TableHeader
                className={cn(
                  { "sticky z-10": sticky },
                  isLedger && "bg-background",
                )}
              >
                {table.getHeaderGroups().map((headerGroup) => (
                  <TableRow key={headerGroup.id}>
                    {headerGroup.headers.map((header) => {
                      return (
                        <TableHead key={header.id}>
                          {header.isPlaceholder
                            ? null
                            : flexRender(
                                header.column.columnDef.header,
                                header.getContext(),
                              )}
                        </TableHead>
                      );
                    })}
                  </TableRow>
                ))}
              </TableHeader>
              <TableBody className={cn(meta?.getBodyClasses?.() ?? "")}>
                {table.getRowModel().rows?.length ? (
                  table.getRowModel().rows.map((row) => (
                    <TableRow
                      key={row.id}
                      data-state={row.getIsSelected() && "selected"}
                      onClick={(event) => {
                        if (!onRowClick) return;
                        // A row click must never fire from a control inside the
                        // row. Without this, adding row-click-to-inspect broke
                        // the inline category editor: clicking "Edit category"
                        // opened the row's drawer instead of the category
                        // popover, because the button's click bubbled to the
                        // <tr>. Checkboxes, action menus and links are the same
                        // shape.
                        const target = event.target as HTMLElement;
                        if (
                          target.closest(
                            'button, a, input, select, textarea, label, [role="checkbox"], [role="combobox"], [role="menuitem"]',
                          )
                        ) {
                          return;
                        }
                        onRowClick(row);
                      }}
                      className={cn({
                        "cursor-pointer": !!onRowClick,
                        ...(meta?.getRowClasses?.(row) ?? {}),
                      })}
                      style={meta?.getRowStyles?.(row)}
                    >
                      {row.getVisibleCells().map((cell) => {
                        const w = cell.column.getSize();
                        return (
                          <TableCell
                            key={cell.id}
                            style={{
                              // we need this to unset the default width of 150px
                              width: w !== 150 ? w : "auto",
                            }}
                          >
                            {flexRender(
                              cell.column.columnDef.cell,
                              cell.getContext(),
                            )}
                          </TableCell>
                        );
                      })}
                    </TableRow>
                  ))
                ) : (
                  <TableRow>
                    <TableCell colSpan={columns.length} className="p-0!">
                      <TableEmptyState />
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
              {hasFooter && (
                <TableFooter>
                  {table.getFooterGroups().map((footerGroup) => (
                    <TableRow key={footerGroup.id}>
                      {footerGroup.headers.map((footer) => {
                        return (
                          <TableCell key={footer.id}>
                            {footer.isPlaceholder
                              ? null
                              : flexRender(
                                  footer.column.columnDef.footer,
                                  footer.getContext(),
                                )}
                          </TableCell>
                        );
                      })}
                    </TableRow>
                  ))}
                </TableFooter>
              )}
            </SimpleTable>
          </div>
          {moreToRight && (
            <div
              aria-hidden="true"
              data-testid="table-scroll-fade"
              className="from-background pointer-events-none absolute inset-y-0 right-0 z-10 w-8 bg-linear-to-l to-transparent"
            />
          )}
        </div>
        {(footerActions || withPagination) && (
          <div
            className={cn(
              "flex items-center justify-between p-2",
              isLedger
                ? "border-border border-t px-0"
                : "border-border border-t",
            )}
          >
            {footerActions && <>{footerActions}</>}
            {withPagination && (
              <Pagination
                table={table}
                rowSelection={withSelectRow || withMultiSelectRow}
                serverTotal={serverTotal}
              />
            )}
          </div>
        )}
      </div>
    </>
  );
}
