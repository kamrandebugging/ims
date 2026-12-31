import { AppError } from '@ims/server';

const refusal = (code: string, title: string, detail: string) => () =>
  new AppError({ status: 422, code, title, detail });

export const fileNotReadable = refusal(
  'FILE_NOT_READABLE',
  'File cannot be read',
  'Send the filled in template as an Excel file (.xlsx) with at most 2000 students.',
);
export const wrongColumns = refusal(
  'WRONG_COLUMNS',
  'Wrong columns',
  'The first sheet does not have the headings of the template. Download the template again.',
);
