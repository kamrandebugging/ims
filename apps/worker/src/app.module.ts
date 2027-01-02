import { type DynamicModule, Global, Module } from '@nestjs/common';
import { ServerModule } from '@ims/server';
import { DatabaseModule } from './database/database.module.js';
import { ENV, type Env } from './env.js';
import { DocumentsModule } from './files/unused-files.js';
import { HealthController } from './health/health.controller.js';
import { InvoicesModule } from './invoices/invoice.worker.js';
import { MaintenanceModule } from './maintenance/login-cleanup.js';
import { MessagesModule } from './messages/messages.module.js';
import { OutboxModule } from './outbox/outbox.module.js';
import { PaymentsModule } from './payments/payment.worker.js';
import { QueueModule } from './queue/queue.module.js';

@Global()
@Module({})
export class AppModule {
  static register(env: Env): DynamicModule {
    return {
      module: AppModule,
      imports: [
        ServerModule.register({ service: 'worker', level: env.LOG_LEVEL }),
        DatabaseModule,
        QueueModule,
        OutboxModule,
        MessagesModule,
        DocumentsModule,
        InvoicesModule,
        PaymentsModule,
        MaintenanceModule,
      ],
      controllers: [HealthController],
      providers: [{ provide: ENV, useValue: env }],
      exports: [ENV],
    };
  }
}
