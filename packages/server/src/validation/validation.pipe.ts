import { ArgumentMetadata, Injectable, PipeTransform } from '@nestjs/common';
import type { FieldError } from '@ims/contracts';
import { AppError } from '../errors/app-error.js';

/** More wrong fields than this are not listed, so a huge request cannot make a huge answer. */
const MAX_ERRORS = 50;

type Issue = {
  readonly message: string;
  readonly code?: string;
  readonly keys?: readonly string[];
  readonly path?: readonly (PropertyKey | { readonly key: PropertyKey })[] | undefined;
};

const NOT_ALLOWED = { code: 'unrecognized_keys', message: 'This field is not allowed.' };

const isObject = (value: unknown): value is Record<string, unknown> =>
  Object.prototype.toString.call(value) === '[object Object]';

/** The fields that were sent but that the schema does not have, at any depth. */
function unknownFields(sent: unknown, kept: unknown, path: string[]): string[][] {
  if (Array.isArray(sent) && Array.isArray(kept)) {
    return sent.flatMap((item, index) => unknownFields(item, kept[index], [...path, `${index}`]));
  }
  if (!isObject(sent) || !isObject(kept)) return [];
  return Object.entries(sent).flatMap(([key, value]) =>
    Object.hasOwn(kept, key) ? unknownFields(value, kept[key], [...path, key]) : [[...path, key]],
  );
}

function invalid(errors: FieldError[]): AppError {
  return new AppError({
    status: 400,
    code: 'INVALID_INPUT',
    title: 'Invalid input',
    detail: 'Some fields are not valid.',
    errors: errors.slice(0, MAX_ERRORS),
  });
}

/**
 * Checks every body, query and route parameter against the Zod schema of its decorator,
 * for example `@Body({ schema })`. An input without a schema is refused, and so is a
 * field that the schema does not have.
 */
@Injectable()
export class ValidationPipe implements PipeTransform {
  async transform(value: unknown, { type, data, schema }: ArgumentMetadata): Promise<unknown> {
    // Values made by our own decorators, such as the logged-in user, are not input.
    if (type === 'custom') return value;
    // A mistake in our code, not of the user, so it answers 500 and is logged.
    if (!schema) throw new Error(`The ${type} ${data ?? ''} of this endpoint has no schema`);

    // The name of a single value, such as @Param('id'); otherwise the field's own path.
    const name = (path: string[]) => [...(data ? [data] : []), ...path].join('.') || type;

    const result = await schema['~standard'].validate(value);
    if (result.issues) {
      throw invalid(
        (result.issues as readonly Issue[]).flatMap((issue) => {
          const path = (issue.path ?? []).map((part) =>
            String(typeof part === 'object' ? part.key : part),
          );
          // A strict schema reports all its unknown fields in one issue.
          return issue.keys
            ? issue.keys.map((key) => ({ field: name([...path, key]), ...NOT_ALLOWED }))
            : [{ field: name(path), code: issue.code ?? 'invalid', message: issue.message }];
        }),
      );
    }

    const unknown = unknownFields(value, result.value, []);
    if (unknown.length > 0) {
      throw invalid(unknown.map((path) => ({ field: name(path), ...NOT_ALLOWED })));
    }
    return result.value;
  }
}
