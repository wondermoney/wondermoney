/** A saved amount's share of a reduced capacity in four-decimal units, in caller-defined order. */
export function proportionalAllowanceSql(amount: string, capacity: string, total: string, through: string): string {
  // Difference the neighboring cumulative shares to use all available units without exceeding capacity.
  return `case when ${capacity} >= ${total} then ${amount}
    else (div(${through} * ${capacity} * 10000, ${total})
      - div((${through} - ${amount}) * ${capacity} * 10000, ${total})) * 0.0001 end`;
}
