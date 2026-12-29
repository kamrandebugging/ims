import type { Health } from '@ims/contracts';

/** The process is running. Used by local checks and the container health check. */
export function GET() {
  return Response.json({ status: 'ok', service: 'web' } satisfies Health);
}
