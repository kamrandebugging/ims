import type { Logger } from 'pino';
import { pinoHttp } from 'pino-http';

/** Health checks arrive every few seconds. A failing one is logged by the health controller. */
const HEALTH = /\/health(\/ready)?(\?|$)/;

/**
 * Writes one line for each request. Headers, cookies and bodies are left out on purpose:
 * the method, address and status are enough to follow a problem.
 */
export function httpLogger(logger: Logger) {
  return pinoHttp({
    logger,
    quietReqLogger: true,
    customAttributeKeys: { reqId: 'requestId' },
    autoLogging: { ignore: (request) => HEALTH.test(request.url ?? '') },
    serializers: {
      req: ({ method, url }: { method: string; url: string }) => ({ method, url }),
      res: ({ statusCode }: { statusCode: number }) => ({ statusCode }),
    },
  });
}
