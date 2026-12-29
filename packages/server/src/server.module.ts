import { Global, Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { ProblemFilter } from './errors/problem.filter.js';

/** What every process of the backend shares. */
@Global()
@Module({
  providers: [{ provide: APP_FILTER, useClass: ProblemFilter }],
})
export class ServerModule {}
