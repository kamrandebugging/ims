import { Inject, Injectable } from '@nestjs/common';
import { AwsV4Signer } from 'aws4fetch';
import { ENV, type Env } from '../env.js';

/** Links to files need a login to get, and stop working after 10 minutes. */
export const LINK_SECONDS = 10 * 60;
const TIMEOUT_MS = 15_000;

/** The private bucket in Cloudflare R2, through its S3 API. */
@Injectable()
export class Storage {
  constructor(@Inject(ENV) private readonly env: Env) {}

  /** For one PUT of exactly this type and size: both are part of the signature. */
  uploadLink(key: string, contentType: string, sizeBytes: number): Promise<string> {
    return this.link('PUT', key, {
      'content-type': contentType,
      'content-length': String(sizeBytes),
    });
  }

  downloadLink(key: string): Promise<string> {
    return this.link('GET', key);
  }

  /** The content, or null when there is no such object. Never reads more than the limit. */
  async read(key: string, maxBytes: number): Promise<Buffer | null> {
    const response = await this.call('GET', key);
    if (response.status === 404) return null;
    this.assertDone('GET', response);
    if (Number(response.headers.get('content-length')) > maxBytes) {
      await response.body?.cancel();
      throw new Error('Storage returned a larger object than its upload link allows.');
    }
    return Buffer.from(await response.arrayBuffer());
  }

  async write(key: string, content: Buffer, contentType: string): Promise<void> {
    this.assertDone('PUT', await this.call('PUT', key, content, contentType));
  }

  async remove(key: string): Promise<void> {
    this.assertDone('DELETE', await this.call('DELETE', key));
  }

  private async link(method: string, key: string, headers: Record<string, string> = {}) {
    const url = `${this.address(key)}?X-Amz-Expires=${LINK_SECONDS}`;
    const signed = await this.signer({ method, url, headers, signQuery: true, allHeaders: true });
    return signed.url.toString();
  }

  private async call(method: string, key: string, content?: Buffer, contentType?: string) {
    const body = content && new Uint8Array(content);
    const { url, headers } = await this.signer({
      method,
      url: this.address(key),
      ...(contentType && { headers: { 'content-type': contentType } }),
      ...(body && { body }),
    });
    return fetch(url, {
      method,
      headers,
      ...(body && { body }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  }

  private signer(
    request: Omit<ConstructorParameters<typeof AwsV4Signer>[0], 'accessKeyId' | 'secretAccessKey'>,
  ) {
    return new AwsV4Signer({
      ...request,
      accessKeyId: this.env.R2_ACCESS_KEY_ID,
      secretAccessKey: this.env.R2_SECRET_ACCESS_KEY,
      service: 's3',
      region: 'auto',
    }).sign();
  }

  private address(key: string): string {
    return `${this.env.R2_ENDPOINT.replace(/\/$/, '')}/${this.env.R2_BUCKET}/${key}`;
  }

  private assertDone(method: string, response: Response): void {
    // The address is left out, because a key must not reach the logs.
    if (!response.ok) throw new Error(`Storage answered ${response.status} to ${method}.`);
  }
}
