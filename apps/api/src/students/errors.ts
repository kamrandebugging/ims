import { AppError, type ErrorStatus } from '@ims/server';

const refusal = (status: ErrorStatus, code: string, title: string, detail: string) => () =>
  new AppError({ status, code, title, detail });

export const alreadyLinked = refusal(
  409,
  'GUARDIAN_LINKED',
  'Already a guardian',
  'This person is already a guardian of the student.',
);
export const mainGuardian = refusal(
  422,
  'MAIN_GUARDIAN',
  'This is the main contact',
  'Make another guardian the main contact first.',
);
export const tooManyDocuments = refusal(
  422,
  'TOO_MANY_DOCUMENTS',
  'Too many documents',
  'This student has the most documents that can be kept.',
);

export const stillEnrolled = refusal(
  422,
  'STILL_ENROLLED',
  'The student is in a batch',
  'Transfer the student to a batch of the other branch, or end the enrolment first.',
);
