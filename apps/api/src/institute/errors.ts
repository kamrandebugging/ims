import { AppError, type ErrorStatus } from '@ims/server';

const refusal = (status: ErrorStatus, code: string, title: string, detail: string) => () =>
  new AppError({ status, code, title, detail });

export const invalidPhone = refusal(
  400,
  'INVALID_PHONE',
  'Phone number not accepted',
  'Enter a phone number of Pakistan, for example 0300 1234567.',
);
export const slugTaken = refusal(
  409,
  'SLUG_TAKEN',
  'Web name already used',
  'Another institute uses this web name. Choose another one.',
);
/** Told only to a person who has proved that the number is theirs. */
export const accountExists = refusal(
  403,
  'ACCOUNT_EXISTS',
  'This number already has an account',
  'Enter the password of your existing account to add an institute to it.',
);
