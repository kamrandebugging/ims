import { randomUUID } from 'node:crypto';
import { afterAll, expect, it } from 'vitest';
import { createPrismaClient, deleteOldLoginData } from '../src/index.js';

const url = process.env['DATABASE_URL'];
if (!url) throw new Error('Start the local services first: pnpm services:up');
const db = createPrismaClient(url);

afterAll(() => db.$disconnect());

it('deletes codes that stopped working more than a day ago, and keeps the others', async () => {
  const recipient = `cleanup-${randomUUID()}@example.test`;
  const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000);
  for (const expiresAt of [hoursAgo(25), hoursAgo(1), hoursAgo(-1)]) {
    await db.loginCode.create({
      data: { recipient, purpose: 'sign_in', codeHash: 'x', expiresAt },
    });
  }

  await deleteOldLoginData(db);

  await expect(db.loginCode.count({ where: { recipient } })).resolves.toBe(2);
});
