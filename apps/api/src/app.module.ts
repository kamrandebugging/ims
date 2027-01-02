import { type DynamicModule, Global, Module } from '@nestjs/common';
import { ServerModule } from '@ims/server';
import { AccessModule } from './access/access.module.js';
import { AdmissionsModule } from './admissions/admissions.module.js';
import { AuthModule } from './auth/auth.module.js';
import { DatabaseModule } from './database/database.module.js';
import { ENV, type Env } from './env.js';
import { InstituteModule } from './institute/institute.module.js';
import { StaffModule } from './staff/staff.module.js';
import { JobsModule } from './jobs/jobs.module.js';
import { StudentsModule } from './students/students.module.js';
import { AttendanceModule } from './attendance/attendance.module.js';
import { AcademicsModule } from './academics/academics.module.js';
import { MockGatewayModule } from './payments/mock-gateway.controller.js';
import { PaymentsModule } from './payments/payments.module.js';
import { FeesModule } from './fees/fees.module.js';
import { HealthController } from './health/health.controller.js';

@Global()
@Module({})
export class AppModule {
  static register(env: Env): DynamicModule {
    return {
      module: AppModule,
      imports: [
        ServerModule.register({ service: 'api', level: env.LOG_LEVEL }),
        DatabaseModule,
        AuthModule,
        AccessModule,
        InstituteModule,
        StaffModule,
        AdmissionsModule,
        StudentsModule,
        AcademicsModule,
        AttendanceModule,
        FeesModule,
        PaymentsModule,
        JobsModule,
        ...(env.MOCK_GATEWAY_URL ? [MockGatewayModule] : []),
      ],
      controllers: [HealthController],
      providers: [{ provide: ENV, useValue: env }],
      exports: [ENV],
    };
  }
}
