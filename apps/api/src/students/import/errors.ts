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

export const answersNeeded = refusal(
  'ANSWERS_NEEDED',
  'Is it the same child?',
  'Some rows look like students who are here. Check the file, and say for each if it is the same child.',
);
export const importNotFinished = () =>
  new AppError({
    status: 409,
    code: 'IMPORT_NOT_FINISHED',
    title: 'Not finished',
    detail: 'The import is still running. Try again when it is done.',
  });
export const nothingToImport = refusal(
  'NOTHING_TO_IMPORT',
  'Nothing to import',
  'No row of this file can be imported. Check the file to see why.',
);
