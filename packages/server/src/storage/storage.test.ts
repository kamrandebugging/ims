import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Storage } from './storage.js';

/** Stands in for the bucket. The integration tests use a real one. */
let server: Server;
let storage: Storage;
let answer: { status: number; content?: Buffer };
let seen: Pick<IncomingMessage, 'method' | 'url' | 'headers'>[];

beforeAll(async () => {
  server = createServer((request, response) => {
    seen.push({ method: request.method, url: request.url, headers: request.headers });
    request.resume();
    response.writeHead(answer.status, { 'content-length': answer.content?.length ?? 0 });
    response.end(answer.content);
  });
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  storage = new Storage({
    R2_ENDPOINT: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    R2_BUCKET: 'bucket',
    R2_ACCESS_KEY_ID: 'unit-test',
    R2_SECRET_ACCESS_KEY: 'unit-test-storage-secret-0123456789abc',
  });
});
afterAll(() => new Promise((done) => server.close(done)));
beforeEach(() => {
  answer = { status: 200 };
  seen = [];
});

describe('storage', () => {
  it('signs links for one file, for ten minutes, with the type and size of an upload', async () => {
    const upload = new URL(await storage.uploadLink('uploads/a', 'image/png', 12));
    expect(upload.pathname).toBe('/bucket/uploads/a');
    expect(upload.searchParams.get('X-Amz-Expires')).toBe('600');
    expect(upload.searchParams.get('X-Amz-SignedHeaders')).toBe('content-length;content-type;host');
    const download = new URL(await storage.downloadLink('files/a'));
    expect(download.searchParams.get('X-Amz-SignedHeaders')).toBe('host');
    expect(seen).toEqual([]);
  });

  it('reads, writes and removes with a signature', async () => {
    answer = { status: 200, content: Buffer.from('hello') };
    expect((await storage.read('files/a', 5))?.toString()).toBe('hello');
    await storage.write('files/a', Buffer.from('hello'), 'image/png');
    await storage.remove('files/a');
    expect(seen.map(({ method, url }) => `${method} ${url}`)).toEqual([
      'GET /bucket/files/a',
      'PUT /bucket/files/a',
      'DELETE /bucket/files/a',
    ]);
    for (const { headers } of seen) expect(headers.authorization).toMatch(/^AWS4-HMAC-SHA256/);
  });

  it('says when there is no file, and reads no more than the limit', async () => {
    answer = { status: 404 };
    expect(await storage.read('files/a', 5)).toBeNull();
    answer = { status: 200, content: Buffer.from('too long') };
    await expect(storage.read('files/a', 5)).rejects.toThrow('larger object');
  });

  it('fails without naming the file', async () => {
    answer = { status: 500 };
    await expect(storage.remove('files/private')).rejects.toThrow(
      'Storage answered 500 to DELETE.',
    );
  });
});
