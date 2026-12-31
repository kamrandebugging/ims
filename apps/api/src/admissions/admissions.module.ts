import { Module } from '@nestjs/common';
import { LogContext } from '@ims/server';
import { AuthModule } from '../auth/auth.module.js';
import { FilesModule } from '../files/files.module.js';
import { ApplicationsController } from './applications.controller.js';
import { ApplicationsService } from './applications.service.js';
import { DecisionsService } from './decisions.service.js';
import { PublicFormController } from './public-form.controller.js';
import { PublicFormService } from './public-form.service.js';

/** Requests for admission, from the public form and from the office. */
@Module({
  imports: [AuthModule, FilesModule],
  controllers: [PublicFormController, ApplicationsController],
  providers: [PublicFormService, ApplicationsService, DecisionsService, LogContext],
})
export class AdmissionsModule {}
