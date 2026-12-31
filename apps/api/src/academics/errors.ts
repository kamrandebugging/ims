import { AppError, type ErrorStatus } from '@ims/server';

const refusal = (status: ErrorStatus, code: string, title: string, detail: string) => () =>
  new AppError({ status, code, title, detail });

export const nameTaken = refusal(
  409,
  'NAME_TAKEN',
  'Name already used',
  'Another one with this name already exists. Choose another name.',
);
export const subjectUnknown = refusal(
  422,
  'SUBJECT_UNKNOWN',
  'Subject not found',
  'One of the subjects does not exist or is inactive.',
);
