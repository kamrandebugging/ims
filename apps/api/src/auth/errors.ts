import { AppError } from '@ims/server';

/** The same words for an unknown account and a wrong password, so neither can be told. */
export const invalidLogin = () =>
  new AppError({
    status: 401,
    code: 'INVALID_LOGIN',
    title: 'Login failed',
    detail: 'The account or the password is not correct.',
  });

export const invalidCode = () =>
  new AppError({
    status: 401,
    code: 'INVALID_CODE',
    title: 'Code not accepted',
    detail: 'The code is wrong, already used or too old.',
  });

export const startAgain = () =>
  new AppError({
    status: 401,
    code: 'LOGIN_EXPIRED',
    title: 'Please log in again',
    detail: 'This login step has expired. Enter your password again.',
  });
