import { expect, it } from 'vitest';
import { setFine } from './fines.js';
import type { Prisma } from './generated/prisma/client.js';

const id = '01900000-0000-7000-8000-000000000001';

/** One invoice of Rs 5,000 with a fine of Rs 200, of which a part is paid. */
function setUp(status: string, paid: bigint) {
  const lines = [
    { invoiceId: id, kind: 'fee', amountPaisa: 500_000n },
    { invoiceId: id, kind: 'late_fee', amountPaisa: 20_000n },
  ];
  const invoice = { id, status };
  const tx = {
    $queryRaw: () => Promise.resolve([]),
    invoice: {
      findFirst: ({ where }: { where: { status: { in: string[] } } }) =>
        Promise.resolve(where.status.in.includes(invoice.status) ? invoice : null),
      updateMany: ({ data }: { data: object }) => Promise.resolve(Object.assign(invoice, data)),
    },
    invoiceItem: {
      findMany: ({ where }: { where: { kind?: string } }) =>
        Promise.resolve(lines.filter(({ kind }) => !where.kind || kind === where.kind)),
      create: ({ data }: { data: (typeof lines)[number] }) => Promise.resolve(lines.push(data)),
    },
    advanceEntry: { findMany: () => Promise.resolve([]) },
    paymentAllocation: {
      findMany: () => Promise.resolve([{ invoiceId: id, amountPaisa: paid }]),
    },
  } as unknown as Prisma.TransactionClient;
  const set = (amount: bigint) => setFine(tx, id, id, amount);
  return { set, invoice, fines: () => lines.slice(1).map(({ amountPaisa }) => amountPaisa) };
}

it('changes by a line with the difference, and the same amount adds nothing', async () => {
  const { set, fines, invoice } = setUp('unpaid', 0n);
  expect(await set(20_000n)).toEqual({ outcome: 'set', beforePaisa: 20_000n });
  expect(await set(50_000n)).toEqual({ outcome: 'set', beforePaisa: 20_000n });
  expect(await set(0n)).toEqual({ outcome: 'set', beforePaisa: 50_000n });
  expect(fines()).toEqual([20_000n, 30_000n, -50_000n]);
  expect(invoice.status).toBe('unpaid');
});

it('is never less than what is paid already', async () => {
  const { set, fines, invoice } = setUp('partial', 505_000n);
  expect(await set(4_999n)).toEqual({ outcome: 'below_paid' });
  expect(fines()).toEqual([20_000n]);
  expect((await set(5_000n)).outcome).toBe('set');
  expect(invoice.status).toBe('paid');
  expect(await set(9_000n)).toEqual({ outcome: 'closed' });
});
