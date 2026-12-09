import { big, toNumber } from '@utils/money';

interface ImportAmountRow {
  normalized?: null | {
    amount?: number;
    sourceAccountLabel?: string;
  };
}

/** Closing balances for the manual accounts created from a register's staged rows. */
export function importAccountBalances(rows: readonly ImportAmountRow[], labels: readonly string[]): Map<string, number> {
  const balances = new Map(labels.map((label) => [label, big(0)]));
  for (const { normalized } of rows) {
    const label = normalized?.sourceAccountLabel;
    const amount = normalized?.amount;
    if (label === undefined || amount === undefined) continue;
    const balance = balances.get(label);
    if (balance !== undefined) balances.set(label, balance.plus(amount));
  }
  return new Map([...balances].map(([label, balance]) => [label, toNumber(balance)]));
}
