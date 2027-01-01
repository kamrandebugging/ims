import type { Prisma } from '../generated/prisma/client.js';

export type Row = Record<string, unknown>;

/** The tables that money functions read and write, in memory. */
export function setUp(tables: Record<string, Row[]>) {
  const holds = (value: unknown, wanted: unknown): boolean => {
    if (typeof wanted !== 'object' || wanted === null) return value === wanted;
    if ('in' in wanted) return (wanted.in as unknown[]).includes(value);
    return 'not' in wanted && (value ?? null) !== wanted.not;
  };
  const table = (rows: Row[]) => {
    const find = (where: Row) =>
      rows.filter((row) => Object.entries(where).every(([name, one]) => holds(row[name], one)));
    const create = ({ data }: { data: Row }) => {
      const row = { id: `new-${rows.length}`, invoiceId: null, ...data };
      rows.push(row);
      return Promise.resolve(row);
    };
    return {
      create,
      createMany: ({ data }: { data: Row[] }) =>
        Promise.all(data.map((one) => create({ data: one }))),
      findFirst: ({ where }: { where: Row }) => Promise.resolve(find(where)[0] ?? null),
      findMany: ({ where }: { where: Row }) => Promise.resolve(find(where)),
      updateMany: ({ where, data }: { where: Row; data: Row }) =>
        Promise.resolve(find(where).forEach((row) => Object.assign(row, data))),
    };
  };
  const locked: unknown[] = [];
  const names = ['account', 'ledgerEntry', 'installment', 'outboxEvent', 'refund'];
  const all: Record<string, Row[]> = {
    ...Object.fromEntries(names.map((name) => [name, [] as Row[]])),
    ...tables,
  };
  const tx = {
    ...Object.fromEntries(Object.entries(all).map(([name, rows]) => [name, table(rows)])),
    $queryRaw: (_: unknown, id: unknown) => Promise.resolve(void locked.push(id)),
  };
  return { all, locked, tx: tx as unknown as Prisma.TransactionClient };
}
