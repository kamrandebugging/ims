import { AppError, type ErrorStatus } from '@ims/server';

const refusal = (status: ErrorStatus, code: string, title: string, detail: string) => () =>
  new AppError({ status, code, title, detail });

export const alreadyDecided = refusal(
  409,
  'ALREADY_DECIDED',
  'Already decided',
  'Somebody has already approved or rejected this application.',
);
export const documentNotReady = refusal(
  422,
  'DOCUMENT_NOT_READY',
  'A document is missing',
  'One of the documents did not arrive or was already used. Upload it again.',
);
export const consentOutdated = refusal(
  409,
  'CONSENT_OUTDATED',
  'Please read the consent again',
  'The consent text has changed. Read the new text and accept it.',
);
