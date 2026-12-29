import { type DynamicModule, Global, Module } from '@nestjs/common';
import { APP_FILTER, APP_PIPE } from '@nestjs/core';
import { LoggerModule } from 'nestjs-pino';
import { ProblemFilter } from './errors/problem.filter.js';
import { LogContext } from './logging/log-context.js';
import { createLogger, type LoggerOptions } from './logging/logger.js';
import { ValidationPipe } from './validation/validation.pipe.js';

/** Injection token for the logger of the process. */
export const ROOT_LOGGER = Symbol('ROOT_LOGGER');

/** What every process of the backend shares: the error format, the logs and validation. */
@Global()
@Module({})
export class ServerModule {
  static register(options: LoggerOptions): DynamicModule {
    const logger = createLogger(options);
    return {
      module: ServerModule,
      // "useExisting": setUpServer adds the request log itself, before the body is read,
      // so a request with a broken body is logged too.
      imports: [LoggerModule.forRoot({ pinoHttp: { logger }, useExisting: true })],
      providers: [
        { provide: ROOT_LOGGER, useValue: logger },
        { provide: APP_FILTER, useClass: ProblemFilter },
        { provide: APP_PIPE, useClass: ValidationPipe },
        LogContext,
      ],
      exports: [ROOT_LOGGER, LogContext],
    };
  }
}
