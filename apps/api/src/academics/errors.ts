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

export const courseUnknown = refusal(
  422,
  'COURSE_UNKNOWN',
  'Course not found',
  'This course does not exist or is inactive.',
);
export const sessionUnknown = refusal(
  422,
  'SESSION_UNKNOWN',
  'Academic session not found',
  'This academic session does not exist or has ended.',
);
export const teacherUnknown = refusal(
  422,
  'TEACHER_UNKNOWN',
  'Teacher not found',
  'This person does not teach in the branch of the batch.',
);
export const capacityTooSmall = refusal(
  422,
  'CAPACITY_TOO_SMALL',
  'Too few places',
  'The batch has more students than that. Move some of them first.',
);
