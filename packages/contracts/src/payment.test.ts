import { describe, expect, it } from 'vitest';
import { cashPaymentSchema, idempotencyKeySchema } from './payment.js';

const [one, two] = ['01900000-0000-7000-8000-000000000001', '01900000-0000-7000-8000-000000000002'];

describe('a cash payment', () => {
  const accepts = (change: object) =>
    cashPaymentSchema.safeParse({ studentIds: [one], amountPaisa: 500, ...change }).success;

  it('is a whole amount of paisa for one or more children', () => {
    expect(accepts({})).toBe(true);
    expect(accepts({ studentIds: [one, two], invoiceIds: [two, one], paidOn: '2027-01-05' })).toBe(
      true,
    );
    for (const amountPaisa of [0, -1, 1.5, '500']) expect(accepts({ amountPaisa })).toBe(false);
  });

  it('never names a child or an invoice twice', () => {
    expect(accepts({ studentIds: [one, one] })).toBe(false);
    expect(accepts({ studentIds: [] })).toBe(false);
    expect(accepts({ invoiceIds: [two, two] })).toBe(false);
  });

  it('refuses a receipt number or a name from the browser', () => {
    expect(accepts({ receiptNo: 'REC-0001' })).toBe(false);
    expect(accepts({ receivedBy: two })).toBe(false);
  });
});

it('a key has 8 to 100 plain characters', () => {
  for (const key of [one, 'form-0001', 'a'.repeat(100)]) {
    expect(idempotencyKeySchema.safeParse(key).success).toBe(true);
  }
  for (const key of ['short', 'with a space', 'a'.repeat(101), undefined]) {
    expect(idempotencyKeySchema.safeParse(key).success).toBe(false);
  }
});
