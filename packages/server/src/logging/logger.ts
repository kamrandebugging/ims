import { pino, type DestinationStream, type Logger } from 'pino';
import { cleanLine } from './clean.js';

export type Service = 'api' | 'worker';
export type LogLevel = 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';

export interface LoggerOptions {
  service: Service;
  level?: LogLevel;
  /** Where the lines go. Standard output, unless a test collects them. */
  destination?: DestinationStream;
}

/** The one logger of a process. It writes JSON, one line for each entry. */
export function createLogger({ service, level = 'info', destination }: LoggerOptions): Logger {
  return pino(
    {
      level,
      base: { service },
      timestamp: pino.stdTimeFunctions.isoTime,
      hooks: { streamWrite: cleanLine },
    },
    destination,
  );
}
