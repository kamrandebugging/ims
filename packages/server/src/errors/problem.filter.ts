import { ArgumentsHost, Catch, ExceptionFilter, Inject, Logger } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { requestIdOf } from '../http/request-id.js';
import { AppError } from './app-error.js';
import { toProblem } from './to-problem.js';

/** Turns every error of every module into the one error format. */
@Catch()
export class ProblemFilter implements ExceptionFilter {
  private readonly logger = new Logger('Errors');

  constructor(@Inject(HttpAdapterHost) private readonly adapterHost: HttpAdapterHost) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const response = http.getResponse<unknown>();
    const problem = toProblem(exception, requestIdOf(http.getRequest()));

    // The real reason stays on the server.
    if (problem.status === 500) this.logger.error(exception);

    const { httpAdapter } = this.adapterHost;
    if (httpAdapter.isHeadersSent(response)) {
      httpAdapter.end(response);
      return;
    }
    httpAdapter.setHeader(response, 'Content-Type', 'application/problem+json; charset=utf-8');
    if (exception instanceof AppError && exception.retryAfterSeconds !== undefined) {
      httpAdapter.setHeader(response, 'Retry-After', `${exception.retryAfterSeconds}`);
    }
    httpAdapter.reply(response, problem, problem.status);
  }
}
