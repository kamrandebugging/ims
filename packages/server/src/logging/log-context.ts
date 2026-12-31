import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';

/** What a background job carries from the request that caused it. */
export interface LogBindings {
  requestId?: string;
  tenantId?: string;
  jobId?: string;
}

/** Keeps the request number on every log line, in requests and in background jobs. */
@Injectable()
export class LogContext {
  constructor(@Inject(PinoLogger) private readonly pino: PinoLogger) {}

  /** The number of the request or job that is running now. */
  requestId(): string | undefined {
    const value: unknown = this.pino.logger?.bindings()['requestId'];
    return typeof value === 'string' ? value : undefined;
  }

  /** Runs a job. Every line it logs carries these values. */
  run<T>(bindings: LogBindings, job: () => T): T {
    return this.pino.runInContext(job, { bindings: { ...bindings } });
  }
}
