import { Module } from '@nestjs/common';
import { LogContext } from '@ims/server';
import { FilesController } from './files.controller.js';
import { FilesService } from './files.service.js';
import { Storage } from './storage.js';

/** Files of an institute in private storage. */
@Module({
  controllers: [FilesController],
  providers: [FilesService, Storage, LogContext],
  exports: [FilesService],
})
export class FilesModule {}
