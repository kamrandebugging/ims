import { Inject, Injectable } from '@nestjs/common';
import { type StudentFee, type StudentFeeQuery, studentFeeSchema, today } from '@ims/contracts';
import { discountsOn, feeOn, PrismaClient, withInstitute } from '@ims/db';
import type { Principal, RequestAccess } from '../session/principal.js';
import { noFeePlan } from './errors.js';
import { visibleEnrollment } from './visible-enrollment.js';

/** What one student pays, for the office and for the parents of the child. */
@Injectable()
export class StudentFeesService {
  constructor(@Inject(PrismaClient) private readonly db: PrismaClient) {}

  get(
    principal: Principal,
    access: RequestAccess,
    id: string,
    { date = today() }: StudentFeeQuery,
  ): Promise<StudentFee> {
    const { tenantId } = principal;
    return withInstitute(this.db, tenantId, async (tx) => {
      const { enrollment } = await visibleEnrollment(tx, principal, access, id);
      const fee = await feeOn(tx, tenantId, enrollment, date);
      if (!fee) throw noFeePlan();
      const discounts = await discountsOn(tx, tenantId, id, fee.feePaisa, date);
      const discountPaisa = discounts.reduce((sum, one) => sum + one.amountPaisa, 0n);
      return studentFeeSchema.parse({
        enrollmentId: id,
        date,
        feePlanId: fee.feePlanId,
        frequency: fee.frequency,
        feePaisa: Number(fee.feePaisa),
        discounts: discounts.map((one) => ({ ...one, amountPaisa: Number(one.amountPaisa) })),
        discountPaisa: Number(discountPaisa),
        netPaisa: Number(fee.feePaisa - discountPaisa),
        items: fee.items.map((item) => ({ ...item, amountPaisa: Number(item.amountPaisa) })),
      });
    });
  }
}
