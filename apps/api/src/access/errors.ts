import { AppError, type ErrorStatus } from '@ims/server';

const refusal = (status: ErrorStatus, code: string, title: string, detail: string) => () =>
  new AppError({ status, code, title, detail });

export const notPermitted = refusal(
  403,
  'NOT_PERMITTED',
  'Not permitted',
  'You do not have permission to do this.',
);
export const featureDisabled = refusal(
  403,
  'FEATURE_DISABLED',
  'Not available',
  'This feature is not switched on for your institute.',
);
export const cannotGrant = refusal(
  403,
  'CANNOT_GRANT',
  'Not permitted',
  'You cannot give more access than you have.',
);
export const roleExists = refusal(
  409,
  'ROLE_EXISTS',
  'Name already used',
  'A role with this name already exists.',
);
export const roleTooWide = refusal(
  422,
  'ROLE_TOO_WIDE',
  'Too many permissions for this kind of role',
  'A teacher role can only have rights a teacher has. Choose another kind of role.',
);
