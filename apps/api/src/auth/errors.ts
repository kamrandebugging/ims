import { AppError, type ErrorStatus } from '@ims/server';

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

const refusal = (status: ErrorStatus, code: string, title: string, detail: string) => () =>
  new AppError({ status, code, title, detail });

export const notLoggedIn = refusal(401, 'NOT_LOGGED_IN', 'Please log in', 'You are not logged in.');
export const sessionEnded = refusal(
  401,
  'SESSION_ENDED',
  'Please log in again',
  'Your login has ended.',
);
export const refreshInProgress = refusal(
  409,
  'REFRESH_IN_PROGRESS',
  'Try again',
  'Another request is renewing this login.',
);
export const crossSite = refusal(
  403,
  'CSRF_REJECTED',
  'Request refused',
  'This request did not come from the IMS website.',
);
export const passwordRequired = refusal(
  403,
  'PASSWORD_REQUIRED',
  'Enter your password',
  'Please enter your password again to do this.',
);
export const wrongPassword = refusal(
  403,
  'WRONG_PASSWORD',
  'Not accepted',
  'The password is not correct.',
);
export const noSuchInstitute = refusal(404, 'NOT_FOUND', 'Not found', 'Not found.');

export const startAgain = () =>
  new AppError({
    status: 401,
    code: 'LOGIN_EXPIRED',
    title: 'Please log in again',
    detail: 'This login step has expired. Enter your password again.',
  });
