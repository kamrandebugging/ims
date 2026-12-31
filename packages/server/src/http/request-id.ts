import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

export const REQUEST_ID_HEADER = 'x-request-id';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type RequestWithId = IncomingMessage & { id?: string };

/**
 * Gives each request a number that the answer and every log line carry. A number sent by
 * the proxy is kept only when it is a UUID, so nobody can write their own text into the logs.
 */
export function requestId(
  request: RequestWithId,
  response: ServerResponse,
  next: () => void,
): void {
  const sent = request.headers[REQUEST_ID_HEADER];
  request.id = typeof sent === 'string' && UUID.test(sent) ? sent : randomUUID();
  response.setHeader(REQUEST_ID_HEADER, request.id);
  next();
}

export function requestIdOf(request: unknown): string {
  return (request as RequestWithId).id ?? '';
}
