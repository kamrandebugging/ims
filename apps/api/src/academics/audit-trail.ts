import { Inject, Injectable } from '@nestjs/common';
import { type Prisma, recordAudit } from '@ims/db';
import { LogContext } from '@ims/server';
import type { Principal } from '../session/principal.js';

/** Writes what a person changed to the audit log. */
@Injectable()
export class AuditTrail {
  constructor(@Inject(LogContext) private readonly logs: LogContext) {}

  /** The action is "record.verb", for example "course.create". */
  record(
    tx: Prisma.TransactionClient,
    { tenantId, userId }: Principal,
    action: string,
    recordId: string,
    after: object,
    before?: object,
    reason?: string,
  ) {
    return recordAudit(tx, {
      tenantId,
      actor: { type: 'user', userId },
      action,
      recordType: action.split('.')[0]!,
      recordId,
      ...(before && { before: { ...before } }),
      after: { ...after },
      ...(reason && { reason }),
      requestId: this.logs.requestId(),
    });
  }
}
