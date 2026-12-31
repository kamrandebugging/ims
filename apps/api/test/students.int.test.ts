import { Storage } from '@ims/server';
import { expect, it, vi } from 'vitest';
import { familyScenarios, studentScenarios } from '../src/testing/student-scenarios.js';
import { createRealWorld } from './support/real-world.js';

const world = createRealWorld(9);
studentScenarios(world);
familyScenarios(world);

it('opens a document only with a signed link that has not expired', async () => {
  const storage = world.app().get(Storage);
  await storage.write('files/link-test', Buffer.from('content'), 'application/pdf');
  const linkAt = async (minutesAgo: number) => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() - minutesAgo * 60_000 });
    try {
      return await storage.downloadLink('files/link-test');
    } finally {
      vi.useRealTimers();
    }
  };
  expect((await world.atStorage('GET', await linkAt(9))).status).toBe(200);
  expect((await world.atStorage('GET', await linkAt(11))).status).toBe(403);
  const unsigned = (await linkAt(0)).split('?')[0]!;
  expect((await world.atStorage('GET', unsigned)).status).toBe(403);
});
