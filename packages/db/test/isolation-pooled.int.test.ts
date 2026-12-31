import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedDemoData, seedInstituteId } from '../prisma/seed-data.js';
import { createPrismaClient, type PrismaClient, withInstitute } from '../src/index.js';

const url = process.env['DATABASE_URL'];
if (!url) throw new Error('Start the local services first: pnpm services:up');

// Two clients, like two API processes, sharing PgBouncer's connections.
let clients: PrismaClient[];
const academy = seedInstituteId(1);
const school = seedInstituteId(2);
// Room for every request to wait its turn for a connection.
const patient = { maxWait: 20_000, timeout: 20_000 };

beforeAll(async () => {
  clients = [createPrismaClient(url), createPrismaClient(url)];
  await clients[0]!.$transaction(seedDemoData);
});
afterAll(() => Promise.all(clients.map((db) => db.$disconnect())));

const institutesSeen = (tenantId: string, db: PrismaClient) =>
  withInstitute(
    db,
    tenantId,
    async (tx) => {
      const [connection] = await tx.$queryRaw<{ pid: number }[]>`
        SELECT pg_backend_pid() AS pid FROM pg_sleep(0.01)`;
      const branches = await tx.branch.findMany({ select: { tenantId: true } });
      return { pid: connection!.pid, seen: [...new Set(branches.map((b) => b.tenantId))] };
    },
    patient,
  );

/** Every request without an institute, on whichever connection it gets, must fail. */
const nothingLeftBehind = async () => {
  const results = await Promise.allSettled(
    Array.from({ length: 40 }, (_, index) => clients[index % 2]!.branch.findMany()),
  );
  expect(results.filter((result) => result.status === 'fulfilled')).toEqual([]);
};

describe('institutes sharing pooled connections', () => {
  it('each see their own rows while both are busy, and leave nothing behind', async () => {
    const institutes = Array.from({ length: 200 }, (_, i) => (i % 2 ? school : academy));
    const results = await Promise.all(
      institutes.map((tenantId, i) => institutesSeen(tenantId, clients[(i >> 1) % 2]!)),
    );

    expect(results.map((result) => result.seen)).toEqual(institutes.map((id) => [id]));
    // The proof is only worth something if one connection served both institutes.
    const shared = results.filter((result, i) =>
      results.some((other, j) => other.pid === result.pid && institutes[i] !== institutes[j]),
    );
    expect(shared.length).toBeGreaterThan(0);
    await nothingLeftBehind();
    // Longer than the requests may wait, for a busy computer.
  }, 30_000);

  it.each([
    ['the code throws', () => Promise.reject(new Error('stopped half-way'))],
    [
      'a statement fails',
      (tx: { $queryRaw: PrismaClient['$queryRaw'] }) => tx.$queryRaw`SELECT 1 / 0`,
    ],
  ])('leave nothing behind when %s', async (_, fail) => {
    const results = await Promise.allSettled(
      Array.from({ length: 40 }, (_, i) =>
        withInstitute(
          clients[i % 2]!,
          i % 2 ? school : academy,
          async (tx) => {
            await tx.branch.findMany();
            await fail(tx);
          },
          patient,
        ),
      ),
    );

    expect(results.map((result) => result.status)).toEqual(Array(40).fill('rejected'));
    await nothingLeftBehind();
  });
});
