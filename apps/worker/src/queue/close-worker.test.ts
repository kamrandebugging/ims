import { describe, expect, it, vi } from 'vitest';
import { closeWorker } from './close-worker.js';

describe('stopping a worker', () => {
  it('waits for the jobs that run, but not without Redis', async () => {
    const close = vi.fn(() => Promise.resolve());
    await closeWorker({ close }, { status: 'ready' });
    await closeWorker({ close }, { status: 'reconnecting' });
    expect(close.mock.calls).toEqual([[false], [true]]);
    await expect(closeWorker(undefined, { status: 'ready' })).resolves.toBeUndefined();
  });

  it('goes on when a job takes too long', async () => {
    const close = () => new Promise<void>(() => undefined);
    await expect(closeWorker({ close }, { status: 'ready' }, 20)).resolves.toBeUndefined();
  });
});
