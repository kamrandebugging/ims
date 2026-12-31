import { HttpException } from '@nestjs/common';
import type { Problem } from '@ims/contracts';
import { AppError } from './app-error.js';

type Standard = readonly [code: string, title: string, detail: string];

const INTERNAL: Standard = [
  'INTERNAL_ERROR',
  'Something went wrong',
  'An unexpected error happened. Please try again.',
];

const STANDARD: Partial<Record<number, Standard>> = {
  400: ['INVALID_INPUT', 'Invalid input', 'The request is not valid.'],
  401: ['NOT_LOGGED_IN', 'Not logged in', 'Please log in and try again.'],
  403: ['NOT_PERMITTED', 'Not permitted', 'You are not allowed to do this.'],
  404: ['NOT_FOUND', 'Not found', 'The requested item was not found.'],
  409: ['CONFLICT', 'Conflict', 'The request does not match the current data.'],
  413: ['TOO_LARGE', 'Too large', 'The request is too large.'],
  422: ['RULE_VIOLATED', 'Not possible', 'This action breaks a rule.'],
  429: ['TOO_MANY_REQUESTS', 'Too many requests', 'Please wait a little and try again.'],
  503: [
    'SERVICE_UNAVAILABLE',
    'Service unavailable',
    'The service is not available. Please try again shortly.',
  ],
};

/** The status of any thrown value. Anything unknown is our fault: 500. */
function statusOf(exception: unknown): number {
  if (exception instanceof AppError) return exception.status;
  if (exception instanceof HttpException) return exception.getStatus();
  // Express marks a client's mistake, such as broken JSON, with "expose".
  const { status, expose } = (exception ?? {}) as { status?: unknown; expose?: unknown };
  return expose === true && typeof status === 'number' && status >= 400 && status < 500
    ? status
    : 500;
}

function standardFor(status: number): Standard {
  const known = STANDARD[status];
  if (known) return known;
  return status < 500
    ? ['REQUEST_REFUSED', 'Request refused', 'The request was refused.']
    : INTERNAL;
}

/**
 * Builds the answer for a failed request. Only an AppError chooses its own words.
 * The message of any other error is never sent: it can hold SQL, file names or server names.
 */
export function toProblem(exception: unknown, requestId: string): Problem {
  const status = statusOf(exception);
  const [code, title, detail] =
    exception instanceof AppError
      ? [exception.code, exception.title, exception.message]
      : standardFor(status);

  return {
    type: `urn:ims:problem:${code.toLowerCase().replaceAll('_', '-')}`,
    title,
    status,
    detail,
    code,
    requestId,
    ...(exception instanceof AppError && exception.errors ? { errors: exception.errors } : {}),
  };
}
