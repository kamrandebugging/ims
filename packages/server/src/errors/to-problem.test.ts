import { HttpException } from '@nestjs/common';
import { expect, it } from 'vitest';
import { AppError } from './app-error.js';
import { toProblem } from './to-problem.js';

it('keeps the status of an error with no standard words', () => {
  expect(toProblem(new HttpException('x', 405), 'id')).toMatchObject({
    status: 405,
    code: 'REQUEST_REFUSED',
  });
  expect(toProblem(new HttpException('x', 502), 'id')).toMatchObject({
    status: 502,
    code: 'INTERNAL_ERROR',
  });
});

it('treats a status on an unknown error as our fault unless Express marked it', () => {
  expect(toProblem({ status: 401 }, 'id').status).toBe(500);
  expect(toProblem({ status: 599, expose: true }, 'id').status).toBe(500);
  expect(toProblem(null, 'id').status).toBe(500);
});

it('lists the wrong fields', () => {
  const errors = [{ field: 'name', code: 'invalid_type', message: 'Required' }];
  const error = new AppError({
    status: 400,
    code: 'INVALID_INPUT',
    title: 'Invalid input',
    detail: 'Some fields are not valid.',
    errors,
  });
  expect(toProblem(error, 'id').errors).toEqual(errors);
});
