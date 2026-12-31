import type { FieldError } from '@ims/contracts';

/** The statuses a module may raise on purpose. See the API design. */
export type ErrorStatus = 400 | 401 | 403 | 404 | 409 | 422 | 429;

/**
 * An error that a module raises on purpose. Its title and detail are sent to the user,
 * so write them for the user and never copy them from another error.
 */
export class AppError extends Error {
  readonly status: ErrorStatus;
  readonly code: string;
  readonly title: string;
  readonly errors: FieldError[] | undefined;
  readonly retryAfterSeconds: number | undefined;

  constructor(problem: {
    status: ErrorStatus;
    code: string;
    title: string;
    detail: string;
    errors?: FieldError[];
    /** Sent as the Retry-After header. */
    retryAfterSeconds?: number;
  }) {
    super(problem.detail);
    this.name = 'AppError';
    this.status = problem.status;
    this.code = problem.code;
    this.title = problem.title;
    this.errors = problem.errors;
    this.retryAfterSeconds = problem.retryAfterSeconds;
  }
}
