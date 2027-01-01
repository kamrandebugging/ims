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

export const batchFull = refusal(
  422,
  'BATCH_FULL',
  'The batch is full',
  'There is no free place in this batch. Choose another one or raise its capacity.',
);
export const batchClosed = refusal(
  422,
  'BATCH_CLOSED',
  'The batch takes no students',
  'This batch is inactive or its academic session has ended.',
);
export const alreadyEnrolled = refusal(
  409,
  'ALREADY_ENROLLED',
  'Already in this batch',
  'The student is in this batch already.',
);
export const notActive = refusal(
  409,
  'ENROLLMENT_ENDED',
  'This enrolment has ended',
  'The student left or moved already. Load the page again.',
);
export const studentLeft = refusal(
  422,
  'STUDENT_LEFT',
  'The student has left',
  'Make the student active first.',
);
export const otherBranch = refusal(
  422,
  'OTHER_BRANCH',
  'Another branch',
  'The student and the batch are in different branches.',
);
export const wrongDay = refusal(
  422,
  'WRONG_DAY',
  'Date not accepted',
  'Choose a day in the academic session, after the student joined and not in the future.',
);

export const attendanceSaved = refusal(
  422,
  'ATTENDANCE_SAVED',
  'The class has taken place',
  'The attendance of this class is saved, so the class cannot change.',
);

export const cancelledClass = refusal(
  422,
  'CLASS_CANCELLED',
  'The class is cancelled',
  'Take the cancellation back before you choose a substitute.',
);
export const sameTeacher = refusal(
  422,
  'SAME_TEACHER',
  'This is the teacher of the class',
  'Choose another teacher as the substitute.',
);

/** Names the batches, so that a person can say if it is a combined lecture. */
export const teacherBusy = (batches: (string | null)[]) =>
  new AppError({
    status: 409,
    code: 'TEACHER_BUSY',
    title: 'Is this a combined lecture?',
    detail:
      'The teacher has another batch at this time. Confirm a combined lecture, or choose another teacher or time.',
    errors: batches.map((name) => ({
      field: 'times',
      code: 'teacher_busy',
      message: name ? `The teacher has "${name}" at this time.` : 'A batch in another branch.',
    })),
  });
