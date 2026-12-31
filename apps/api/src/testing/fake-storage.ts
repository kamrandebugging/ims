/** Storage in memory. Like R2, it accepts only the type and size its link was made for. */
export class FakeStorage {
  readonly objects = new Map<string, { content: Buffer; contentType: string }>();

  uploadLink(key: string, contentType: string, sizeBytes: number) {
    const rules = new URLSearchParams({ contentType, sizeBytes: String(sizeBytes) });
    return Promise.resolve(`https://storage.test/${key}?${rules.toString()}`);
  }

  downloadLink(key: string) {
    return Promise.resolve(`https://storage.test/${key}`);
  }

  read(key: string) {
    return Promise.resolve(this.objects.get(key)?.content ?? null);
  }

  write(key: string, content: Buffer, contentType: string) {
    this.objects.set(key, { content, contentType });
    return Promise.resolve();
  }

  /** Always fails, which must not stop an upload. */
  remove() {
    return Promise.reject(new Error('no'));
  }

  /** What a browser does with a link. */
  request(method: string, link: string, content?: Buffer, contentType = '') {
    const { pathname, searchParams } = new URL(link);
    const key = pathname.slice(1);
    if (method === 'GET') {
      const found = this.objects.get(key);
      return found ? { status: 200, ...found } : { status: 404 };
    }
    const allowed =
      searchParams.get('contentType') === contentType &&
      searchParams.get('sizeBytes') === String(content?.length);
    if (allowed) this.objects.set(key, { content: content!, contentType });
    return { status: allowed ? 200 : 403 };
  }
}
