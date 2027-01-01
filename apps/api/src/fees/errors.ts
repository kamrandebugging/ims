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
