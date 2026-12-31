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
export const branchExists = refusal(
  409,
  'BRANCH_EXISTS',
  'Name already used',
  'A branch with this name already exists.',
);
export const lastActiveBranch = refusal(
  422,
  'LAST_ACTIVE_BRANCH',
  'One branch must stay active',
  'This is the only active branch. Add or activate another one first.',
);
export const sessionExists = refusal(
  409,
  'SESSION_EXISTS',
  'Name already used',
  'An academic session with this name already exists.',
);
export const sessionDates = refusal(
  422,
  'SESSION_DATES',
  'Dates not accepted',
  'The end date must be after the start date.',
);
export const sessionOverlaps = refusal(
  409,
  'SESSION_OVERLAPS',
  'Dates already used',
  'Another academic session has some of these dates.',
);
export const dueBeforeInvoice = refusal(
  422,
  'DUE_BEFORE_INVOICE',
  'Dates not accepted',
  'The due day must be the invoice day or later.',
);
/** Told only to a person who has proved that the number is theirs. */
export const accountExists = refusal(
  403,
  'ACCOUNT_EXISTS',
  'This number already has an account',
  'Enter the password of your existing account to add an institute to it.',
);
