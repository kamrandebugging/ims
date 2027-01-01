import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createPrismaClient, type PrismaClient, withInstitute } from '@ims/db';
import { MerchantKeys } from '@ims/server';
import { randomUUID } from 'node:crypto';
import type { AddressInfo, Server } from 'node:net';
import { createServer } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { readEnv } from '../src/env.js';
import { OnlinePaymentsService } from '../src/payments/online-payments.service.js';
import { PaymentLinksService } from '../src/payments/payment-links.service.js';
import type { Principal, RequestAccess } from '../src/session/principal.js';

/** A port that is free now, because the gateway has to know the address of the API. */
const freePort = () =>
  new Promise<number>((resolve) => {
    const probe: Server = createServer().listen(0, () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });

let app: INestApplication;
let db: PrismaClient;
let api: string;

const start = async (more: object = {}) => {
  const port = await freePort();
  const base = readEnv();
  const env = {
    ...base,
    CACHE_REDIS_URL: `${base.CACHE_REDIS_URL}/4`,
    LOG_LEVEL: 'silent' as const,
    MOCK_GATEWAY_URL: `http://127.0.0.1:${port}/api/v1/mock-gateway`,
    ...more,
  };
  const module = await Test.createTestingModule({ imports: [AppModule.register(env)] }).compile();
  const made = configureApp(module.createNestApplication({ rawBody: true }));
  await made.listen(port);
  return { made, address: `http://127.0.0.1:${port}/api/v1` };
};

beforeAll(async () => {
  db = createPrismaClient(readEnv().DATABASE_URL);
  ({ made: app, address: api } = await start());
});
afterAll(async () => {
  await app.close();
  await db.$disconnect();
});

/** An invoice of Rs 5,000 in an institute with a mock account, and a link to it. */
async function link() {
  const tenantId = randomUUID();
  const phone = `+920${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;
  const { id: userId } = await db.user.create({ data: { name: 'Test person', phone } });
  const keysSealed = new MerchantKeys(readEnv().PAYMENT_SECRET).seal(
    { tenantId, gateway: 'mock' },
    { secret: randomUUID() },
  );
  const invoiceId = await withInstitute(db, tenantId, async (tx) => {
    const slug = `test-${tenantId}`;
    await tx.tenant.create({ data: { id: tenantId, name: 'Academy', slug, type: 'academy' } });
    await tx.membership.create({ data: { tenantId, userId, role: 'owner', status: 'active' } });
    const { id: branchId } = await tx.branch.create({ data: { tenantId, name: 'Main' } });
    const { id: courseId } = await tx.course.create({ data: { tenantId, name: 'Physics' } });
    const dates = { startDate: new Date('2026-04-01'), endDate: new Date('2027-03-31') };
    const session = await tx.academicSession.create({ data: { tenantId, name: 'Now', ...dates } });
    const batch = await tx.batch.create({
      data: {
        ...{ tenantId, branchId, courseId, academicSessionId: session.id },
        ...{ kind: 'batch', name: 'Morning', capacity: 30 },
      },
    });
    const student = await tx.student.create({
      data: { tenantId, branchId, studentNo: 'A-1', name: 'Ali', dateOfBirth: dates.startDate },
    });
    const enrollment = await tx.enrollment.create({
      data: { tenantId, studentId: student.id, batchId: batch.id, startedOn: dates.startDate },
    });
    const invoice = await tx.invoice.create({
      data: {
        ...{ tenantId, branchId, enrollmentId: enrollment.id, invoiceNo: 'INV-1' },
        ...{ period: new Date('2026-05-01'), dueDate: new Date('2026-05-10') },
      },
    });
    await tx.invoiceItem.create({
      data: { tenantId, invoiceId: invoice.id, kind: 'fee', amountPaisa: 500_000n },
    });
    await tx.merchantAccount.create({
      data: { tenantId, gateway: 'mock', mode: 'test', merchantId: randomUUID(), keysSealed },
    });
    return invoice.id;
  });
  const principal = { tenantId, userId, role: 'owner' } as unknown as Principal;
  const access = {
    scope: 'institute',
    allBranches: true,
    branchIds: [],
  } as unknown as RequestAccess;
  const { url } = await app.get(PaymentLinksService).create(principal, access, invoiceId);
  return { tenantId, token: url.split('#')[1]! };
}

describe('the mock gateway in the API', () => {
  it('takes a payer from the link to the page, and sends a signed callback', async () => {
    const { tenantId, token } = await link();
    const { redirectUrl, reference } = await app
      .get(OnlinePaymentsService)
      .start(token, { returnUrl: `${readEnv().WEB_URL}/pay/done` });
    expect(redirectUrl).toBe(`${api}/mock-gateway/pay/${reference}`);
    const page = await fetch(redirectUrl);
    expect(await page.text()).toContain('Rs 5,000.00');
    // The browser may send the form here and follow us back to the web app.
    expect(page.headers.get('content-security-policy')).toContain(`form-action 'self' http`);

    const answer = await fetch(redirectUrl, {
      method: 'POST',
      body: new URLSearchParams({ choice: 'duplicate' }),
      redirect: 'manual',
    });
    expect(answer.status).toBe(303);
    const { events, jobs } = await withInstitute(db, tenantId, async (tx) => ({
      events: await tx.gatewayEvent.findMany({ where: { tenantId } }),
      jobs: await tx.outboxEvent.count({ where: { tenantId, type: 'payment.callback' } }),
    }));
    expect(events).toMatchObject([{ reference, status: 'paid', amountPaisa: 500_000n }]);
    expect(jobs).toBe(1);
  });

  it('has no page when it is off, and stops the app in production', async () => {
    const { made, address } = await start({ MOCK_GATEWAY_URL: undefined });
    expect((await fetch(`${address}/mock-gateway/pay/X`)).status).toBe(404);
    await made.close();
    await expect(start({ NODE_ENV: 'production' })).rejects.toThrow('production');
  });
});
