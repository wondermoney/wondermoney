export interface StringValueRange {
  start: number;
  end: number;
  key: string;
}

export function isCompetitorCell(key: string): boolean;
export function withoutCompetitorCells<T>(catalogue: T, prefix?: string): T;
export function stringValueRanges(content: string): StringValueRange[];
