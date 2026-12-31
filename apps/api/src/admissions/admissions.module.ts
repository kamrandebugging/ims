import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PublicFormController } from './public-form.controller.js';
import { PublicFormService } from './public-form.service.js';

/** Requests for admission, from the public form and from the office. */
@Module({
  imports: [AuthModule],
  controllers: [PublicFormController],
  providers: [PublicFormService],
})
export class AdmissionsModule {}
