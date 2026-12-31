import { AppError, type ErrorStatus } from '@ims/server';

const refusal = (status: ErrorStatus, code: string, title: string, detail: string) => () =>
  new AppError({ status, code, title, detail });

export const notUploaded = refusal(
  409,
  'FILE_NOT_UPLOADED',
  'No file yet',
  'The file has not arrived. Upload it with the link first.',
);
export const documentRefused = refusal(
  422,
  'FILE_REFUSED',
  'File not accepted',
  'Use a PDF, or a PNG or JPEG picture of at most 12000 x 12000 pixels.',
);
export const fileRefused = refusal(
  422,
  'FILE_REFUSED',
  'File not accepted',
  'Use a PNG or JPEG picture of at most 4000 x 4000 pixels.',
);
