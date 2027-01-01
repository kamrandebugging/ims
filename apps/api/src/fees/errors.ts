import { AppError, type ErrorStatus } from '@ims/server';

const refusal = (status: ErrorStatus, code: string, title: string, detail: string) => () =>
  new AppError({ status, code, title, detail });

export const noFeePlan = refusal(
  422,
  'NO_FEE_PLAN',
  'No fee plan',
  'The course has no fee plan for this day. Add one first.',
);
export const discountTooLarge = refusal(
  422,
  'DISCOUNT_TOO_LARGE',
  'The discount is too large',
  'With the other discounts of the student it is more than the fee. Choose a smaller one.',
);
export const discountDates = refusal(
  422,
  'DISCOUNT_DATES',
  'Dates not accepted',
  'The discount starts after the student joined, and ends after it starts.',
);
export const discountDecided = refusal(
  409,
  'DISCOUNT_DECIDED',
  'Already decided',
  'Somebody has approved or rejected this discount already. Load the page again.',
);
export const discountNotRunning = refusal(
  409,
  'DISCOUNT_NOT_RUNNING',
  'The discount is not running',
  'Only an approved discount that has not ended yet can be ended.',
);

export const invoiceClosed = refusal(
  409,
  'INVOICE_CLOSED',
  'The invoice is paid or cancelled',
  'A fine can be added to an invoice that still has something to pay.',
);
export const fineBelowPaid = refusal(
  409,
  'FINE_BELOW_PAID',
  'A part of the fine is paid',
  'The invoice cannot be less than what is paid already. Refund the payment first.',
);

export const notForMonthly = refusal(
  422,
  'NOT_FOR_MONTHLY',
  'A monthly fee has no installments',
  'Only the fee of a course or a semester can be paid in parts.',
);
export const installmentFixed = refusal(
  409,
  'INSTALLMENT_FIXED',
  'A part is paid or has an invoice',
  'Such a part keeps its date and amount. Change only the other parts.',
);
export const feeInvoiced = refusal(
  409,
  'FEE_INVOICED',
  'The fee has an invoice already',
  'The whole fee is on an invoice, so it cannot be split any more.',
);
export const installmentDates = refusal(
  422,
  'INSTALLMENT_DATES',
  'Dates not accepted',
  'A part cannot be due before the student joined.',
);
/** Names the amount, so that the office can correct the parts. */
export const wrongTotal = (totalPaisa: bigint) =>
  new AppError({
    status: 422,
    code: 'WRONG_TOTAL',
    title: 'The parts do not add up',
    detail: `The parts must add up to ${totalPaisa} paisa, and each must have an amount.`,
  });
