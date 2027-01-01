import { AppError, type ErrorStatus } from '@ims/server';

const refusal = (status: ErrorStatus, code: string, title: string, detail: string) => () =>
  new AppError({ status, code, title, detail });

export const possibleDuplicate = refusal(
  409,
  'POSSIBLE_DUPLICATE',
  'Possible duplicate',
  'This child may be here already. Compare the records, then give a reason to continue.',
);
export const identityNotCollected = refusal(
  422,
  'IDENTITY_NOT_COLLECTED',
  'No identity numbers here',
  'This institute does not collect B-Form or CNIC numbers. Leave the field empty.',
);
export const alreadyDecided = refusal(
  409,
  'ALREADY_DECIDED',
  'Already decided',
  'Somebody has already approved or rejected this application.',
);
export const notRejected = refusal(
  409,
  'NOT_REJECTED',
  'Nothing to open again',
  'Only a rejected application can be opened again.',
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
