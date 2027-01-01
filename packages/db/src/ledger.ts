import type { Prisma } from './generated/prisma/client.js';

type Transaction = Prisma.TransactionClient;

/** The accounts that money moves between. Each institute gets them with its first entry. */
export const ACCOUNTS = {
  /** Money that the office holds. */
  cash: 'Cash',
  /** Fees that are really paid, never fees that are only invoiced. */
  fees: 'Fees received',
  /** Money that the institute owes to students until an invoice uses it. */
  advance: 'Advance of students',
} as const;
export type AccountCode = keyof typeof ACCOUNTS;

/** What caused the entries: exactly one of these. */
export type LedgerSource = { paymentId: string } | { refundId: string } | { invoiceId: string };

export interface LedgerLine {
  account: AccountCode;
  side: 'debit' | 'credit';
  amountPaisa: bigint;
  /** The entry that this one takes back. */
  reversesId?: string | null;
}

async function accountIds(tx: Transaction, tenantId: string): Promise<Map<string, string>> {
  const read = async () =>
    new Map((await tx.account.findMany({ where: { tenantId } })).map(({ code, id }) => [code, id]));
  const found = await read();
  if (found.size === Object.keys(ACCOUNTS).length) return found;
  await tx.account.createMany({
    data: Object.entries(ACCOUNTS).map(([code, name]) => ({ tenantId, code, name })),
    // Another payment can make them at the same moment.
    skipDuplicates: true,
  });
  return read();
}

/**
 * Writes the two sides of a movement of money, in the transaction of its source. The sides
 * must be equal. Lines of nothing are left out. Entries are never changed: a correction is a
 * new entry on the other side.
 */
export async function postEntries(
  tx: Transaction,
  tenantId: string,
  branchId: string,
  source: LedgerSource,
  lines: LedgerLine[],
): Promise<void> {
  const sum = (side: LedgerLine['side']) =>
    lines.reduce((total, line) => (line.side === side ? total + line.amountPaisa : total), 0n);
  if (sum('debit') !== sum('credit')) throw new Error('The two sides of the ledger differ.');
  const accounts = await accountIds(tx, tenantId);
  await tx.ledgerEntry.createMany({
    data: lines
      .filter(({ amountPaisa }) => amountPaisa !== 0n)
      .map(({ account, side, amountPaisa, reversesId }) => ({
        ...{ tenantId, branchId, ...source, accountId: accounts.get(account)! },
        debitPaisa: side === 'debit' ? amountPaisa : 0n,
        creditPaisa: side === 'credit' ? amountPaisa : 0n,
        reversesId: reversesId ?? null,
      })),
  });
}

/** The entries of a payment or invoice by account, so that a refund can name what it reverses. */
export async function entriesOf(
  tx: Transaction,
  tenantId: string,
  source: { paymentId: string } | { invoiceId: string },
): Promise<Partial<Record<AccountCode, string>>> {
  const entries = await tx.ledgerEntry.findMany({ where: { tenantId, ...source } });
  const accounts = await accountIds(tx, tenantId);
  const codes = new Map([...accounts].map(([code, id]) => [id, code]));
  return Object.fromEntries(entries.map(({ accountId, id }) => [codes.get(accountId)!, id]));
}
