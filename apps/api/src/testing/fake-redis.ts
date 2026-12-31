/** Counts attempts in memory, the way the script of the rate limiter does in Redis. */
export class FakeRedis {
  private readonly counts = new Map<string, number>();

  eval(_script: string, _keys: number, key: string, milliseconds: number) {
    const count = (this.counts.get(key) ?? 0) + 1;
    this.counts.set(key, count);
    return Promise.resolve([count, milliseconds]);
  }

  del(key: string) {
    this.counts.delete(key);
    return Promise.resolve(1);
  }

  flushdb() {
    this.counts.clear();
    return Promise.resolve('OK');
  }

  disconnect() {}
}
