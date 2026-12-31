import { AppError, type ErrorStatus } from '@ims/server';

const refusal = (status: ErrorStatus, code: string, title: string, detail: string) => () =>
  new AppError({ status, code, title, detail });

export const classCancelled = refusal(
  422,
  'CLASS_CANCELLED',
  'The class is cancelled',
  'A cancelled class has no attendance.',
);
export const classNotYet = refusal(
  422,
  'CLASS_NOT_YET',
  'The class has not taken place',
  'Attendance can be saved from the day of the class.',
);
export const wrongStudents = refusal(
  422,
  'WRONG_STUDENTS',
  'The list has changed',
  'Send every student of the class on that day once. Load the list again.',
);
export const attendanceLocked = refusal(
  403,
  'ATTENDANCE_LOCKED',
  'The list is locked',
  'A teacher can change attendance until the end of the next day. Ask an admin.',
);
export const changeOneByOne = refusal(
  422,
  'REASON_NEEDED',
  'A reason is needed',
  'The list is locked. Change one student at a time and give a reason.',
);

export const reasonNeeded = refusal(
  422,
  'REASON_NEEDED',
  'A reason is needed',
  'The list is locked. Say why you change it now.',
);

export const nothingToCorrect = refusal(
  409,
  'NOTHING_TO_CORRECT',
  'Nothing to correct',
  'The parent got no wrong alert, or the correction was sent already.',
);

export const leaveOverlaps = refusal(
  409,
  'LEAVE_OVERLAPS',
  'Leave already requested',
  'There is a request for some of these days already.',
);
export const leaveInPast = refusal(
  422,
  'LEAVE_IN_PAST',
  'Date not accepted',
  'Ask for leave from today on. The office can enter earlier days.',
);

export const leaveDecided = refusal(
  409,
  'LEAVE_DECIDED',
  'Already decided',
  'Somebody has decided about this request. Load the page again.',
);
export const adminMustApprove = refusal(
  403,
  'ATTENDANCE_LOCKED',
  'An admin must approve this',
  'The leave changes attendance that is locked for teachers.',
);
