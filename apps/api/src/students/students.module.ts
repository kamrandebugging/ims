import { Module } from '@nestjs/common';
import { LogContext } from '@ims/server';
import { AuthModule } from '../auth/auth.module.js';
import { FilesModule } from '../files/files.module.js';
import { StudentsController } from './students.controller.js';
import { StudentsService } from './students.service.js';

/** The students of an institute and their families. */
@Module({
  imports: [AuthModule, FilesModule],
  controllers: [StudentsController],
  providers: [StudentsService, LogContext],
})
export class StudentsModule {}
