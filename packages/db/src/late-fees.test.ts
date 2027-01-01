import { expect, it } from 'vitest';
import type { Prisma } from './generated/prisma/client.js';
import { addLateFee, findLateInvoices, lateFeeTerms } from './late-fees.js';

it('starts after the due date and the grace days', () => {
  const first = (dueDate: string, graceDays = 5) =>
    lateFeeTerms({ lateFeePaisa: 20_000n, graceDays }, dueDate).lateFeeFrom;
  expect(first('2027-01-10')).toEqual(new Date('2027-01-16'));
  expect(first('2027-02-28')).toEqual(new Date('2027-03-06'));
  expect(first('2028-02-28', 0)).toEqual(new Date('2028-02-29'));
  expect(first('2027-12-28')).toEqual(new Date('2028-01-03'));
});

it('is off until the institute has an amount', () => {
  expect(lateFeeTerms({ lateFeePaisa: null, graceDays: 5 }, '2027-01-10')).toEqual({
    lateFeePaisa: null,
    lateFeeFrom: null,
  });
});

it('locks the invoice before it looks, and adds the stored amount', async () => {
  const steps: unknown[] = [];
  const tx = (found: object | null) =>
    ({
      $queryRaw: () => Promise.resolve(steps.push('lock')),
      invoice: {
        findFirst: () => (steps.push('read'), Promise.resolve(found)),
        findMany: () => Promise.resolve([{ id: 'one' }]),
      },
      invoiceItem: {
        create: ({ data }: { data: { amountPaisa: bigint } }) =>
          Promise.resolve(steps.push(data.amountPaisa)),
      },
      auditLog: { create: () => Promise.resolve(steps.push('audit')) },
    }) as unknown as Prisma.TransactionClient;
  const id = '01900000-0000-7000-8000-000000000001';
  expect(await addLateFee(tx(null), id, id, '2027-01-16')).toBe(false);
  expect(await addLateFee(tx({ lateFeePaisa: 7n }), id, id, '2027-01-16')).toBe(true);
  expect(steps).toEqual(['lock', 'read', 'lock', 'read', 7n, 'audit']);
  expect(await findLateInvoices(tx(null), id, '2027-01-16')).toEqual(['one']);
});
