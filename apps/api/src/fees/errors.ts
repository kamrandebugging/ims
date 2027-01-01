import { AppError, type ErrorStatus } from '@ims/server';

const refusal = (status: ErrorStatus, code: string, title: string, detail: string) => () =>
  new AppError({ status, code, title, detail });

export const noFeePlan = refusal(
  422,
  'NO_FEE_PLAN',
  'No fee plan',
  'The course has no fee plan for this day. Add one first.',
);
