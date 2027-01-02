import type { PrismaClient } from '@ims/db';
import { describe, expect, it } from 'vitest';
import { documentProcessor } from '../files/unused-files.js';
import { type Receipt, receiptHtml, rupees } from './receipt-html.js';

const receipt: Receipt = {
  institute: 'Test & Sons <Academy>',
  branch: 'مین کیمپس',
  receiptNo: 'REC-0007',
  paidOn: '2027-01-05',
  method: 'cash',
  receivedBy: 'Sana "S" Ahmed',
  transactionId: null,
  amountPaisa: 620_050n,
  students: [
    { name: 'علی رضا', studentNo: 'A-0001' },
    { name: 'Omar Raza', studentNo: 'A-0002' },
  ],
  invoices: [
    { invoiceNo: 'INV-0001', student: 'علی رضا', month: '2026-12', paidPaisa: 500_000n },
    { invoiceNo: 'INV-0002', student: 'Omar Raza', month: '2027-01', paidPaisa: 100_050n },
  ],
  advancePaisa: 20_000n,
};

describe('the page of a receipt', () => {
  it('writes money exactly, also more than a number can hold', () => {
    expect(rupees(5n)).toBe('Rs 0.05');
    expect(rupees(125_050n)).toBe('Rs 1,250.50');
    expect(rupees(9_007_199_254_740_993_01n)).toBe('Rs 9,007,199,254,740,993.01');
  });

  it('shows everything that was paid, in English and Urdu', () => {
    const html = receiptHtml(receipt, { contentType: 'image/png', content: Buffer.from('logo') });
    for (const part of [
      'REC-0007',
      '2027-01-05',
      'علی رضا',
      'A-0002',
      'INV-0001',
      'Rs 5,000.00',
      'Rs 1,000.50',
      'Rs 200.00',
      'Rs 6,200.50',
      'ادائیگی کی رسید',
      'Cash',
      'نقد',
      'data:image/png;base64,bG9nbw==',
    ]) {
      expect(html).toContain(part);
    }
  });

  it('names the transaction of an online payment, and nobody who took it', () => {
    const online = {
      ...receipt,
      method: 'online',
      receivedBy: null,
      transactionId: 'T-77',
    } as const;
    const html = receiptHtml(online, null);
    for (const part of ['Online', 'آن لائن', 'Transaction number', 'T-77']) {
      expect(html).toContain(part);
    }
    expect(html).not.toContain('Received by');
    expect(receiptHtml(receipt, null)).not.toContain('Transaction number');
  });

  it('never runs what somebody typed, and leaves out what is not there', () => {
    const html = receiptHtml({ ...receipt, advancePaisa: 0n }, null);
    expect(html).toContain('Test &amp; Sons &lt;Academy&gt;');
    expect(html).toContain('Sana &quot;S&quot; Ahmed');
    expect(html).not.toContain('<Academy>');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('Advance');
  });
});

const [tenantId, paymentId, logoId] = [1, 2, 3].map(
  (n) => `01900000-0000-7000-8000-00000000000${n}`,
);

function setUp({ logo = false, missing = false } = {}) {
  const student = { id: 's1', name: 'Ali', studentNo: 'A-1' };
  const payment = {
    receiptFileId: null as string | null,
    tenant: { name: 'Academy' },
    branch: { name: 'Main' },
    student,
    receiver: { name: 'Sana' },
    provider: 'cash',
    providerTxnId: null,
    receiptNo: 'REC-0001',
    paidOn: new Date('2027-01-05'),
    amountPaisa: 700n,
    advance: [{ amountPaisa: 200n }],
    allocations: [
      {
        amountPaisa: 500n,
        invoice: {
          invoiceNo: 'INV-1',
          period: new Date('2027-01-01'),
          enrollment: { student },
        },
      },
    ],
  };
  const files: object[] = [];
  const printed: string[] = [];
  const written: [string, string][] = [];
  const tx = {
    $queryRaw: () => Promise.resolve([]),
    payment: {
      findFirst: ({ where }: { where: object }) =>
        Promise.resolve(
          missing || ('receiptFileId' in where && payment.receiptFileId) ? null : payment,
        ),
      updateMany: ({ data }: { data: { receiptFileId: string } }) =>
        Promise.resolve(Object.assign(payment, data)),
    },
    tenantSettings: { findFirst: () => Promise.resolve({ logoFileId: logo ? logoId : null }) },
    file: {
      findFirst: () => Promise.resolve({ id: logoId, contentType: 'image/png' }),
      createMany: ({ data }: { data: object[] }) => Promise.resolve(void files.push(...data)),
    },
  };
  const db = { $transaction: (work: (t: typeof tx) => unknown) => work(tx) };
  const process = documentProcessor(
    db as unknown as PrismaClient,
    {
      read: (key) => Promise.resolve(Buffer.from(key)),
      write: (key, _, type) => Promise.resolve(void written.push([key, type])),
      remove: () => Promise.reject(new Error('not for a receipt')),
    },
    { print: (html) => Promise.resolve(Buffer.from(`%PDF ${printed.push(html)}`)) },
  );
  const run = (payload: object = { paymentId }) =>
    process({ data: { eventId: paymentId, tenantId, type: 'receipt.create', payload } });
  return { payment, files, printed, written, run };
}

describe('the job of a receipt', () => {
  it('stores one PDF, however often it runs', async () => {
    const { payment, files, printed, written, run } = setUp();
    await run();
    await run();
    expect(written).toEqual([[`files/${tenantId}/${paymentId}`, 'application/pdf']]);
    expect(files).toMatchObject([
      { id: paymentId, purpose: 'receipt', status: 'ready', sizeBytes: 6 },
    ]);
    expect(payment.receiptFileId).toBe(paymentId);
    expect(printed).toHaveLength(1);
    for (const part of ['INV-1', 'Rs 5.00', 'Rs 2.00', 'Rs 7.00', 'Sana', 'Main']) {
      expect(printed[0]).toContain(part);
    }
  });

  it('puts the logo of the institute on it', async () => {
    const { printed, run } = setUp({ logo: true });
    await run();
    const logo = Buffer.from(`files/${tenantId}/${logoId}`).toString('base64');
    expect(printed[0]).toContain(`data:image/png;base64,${logo}`);
  });

  it('does nothing for a payment that it cannot see or a job without one', async () => {
    const { printed, run } = setUp({ missing: true });
    await run();
    await expect(run({})).rejects.toThrow('names no payment');
    expect(printed).toEqual([]);
  });
});
