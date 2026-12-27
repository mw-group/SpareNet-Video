// Where generated pictures and clips are kept when the service is hosted: Cloudflare R2, one object per file,
// under the same two-line interface as the local store. This file has no Node imports.

import type { MadeFile } from './adapters.ts';
import type { Files } from './engine.ts';

/** The part of an R2 bucket binding this file uses. */
export interface R2Like {
  put(key: string, value: Uint8Array, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer>; httpMetadata?: { contentType?: string } } | null>;
  delete?(keys: string[]): Promise<void>;
}

export function r2Files(bucket: R2Like): Files {
  return {
    async put(file: MadeFile) {
      const id = crypto.randomUUID();
      const bytes = file.encoding === 'base64' ? Uint8Array.from(atob(file.body), (c) => c.charCodeAt(0)) : new TextEncoder().encode(file.body);
      await bucket.put(id, bytes, { httpMetadata: { contentType: file.mime } });
      return '/api/files/' + id;
    },
    async get(file: string) {
      const id = file.split('/').pop() ?? '';
      // Only names this store gave out are looked up.
      if (!/^[0-9a-f-]{36}$/.test(id)) return null;
      const found = await bucket.get(id);
      if (!found) return null;
      return { mime: found.httpMetadata?.contentType ?? 'application/octet-stream', bytes: new Uint8Array(await found.arrayBuffer()) };
    },
    async remove(file: string) {
      const id = file.split('/').pop() ?? '';
      if (/^[0-9a-f-]{36}$/.test(id)) await bucket.delete?.([id]);
    },
  };
}
