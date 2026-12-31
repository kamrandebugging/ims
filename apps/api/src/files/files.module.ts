import { Module } from '@nestjs/common';
import { LogContext, Storage } from '@ims/server';
import { ENV, type Env } from '../env.js';
import { FilesController } from './files.controller.js';
import { FilesService } from './files.service.js';

/** Files of an institute in private storage. */
@Module({
  controllers: [FilesController],
  providers: [
    FilesService,
    { provide: Storage, inject: [ENV], useFactory: (env: Env) => new Storage(env) },
    LogContext,
  ],
  exports: [FilesService],
})
export class FilesModule {}
