// Where generated pictures and clips are kept during local development: in the database itself.
// Production keeps them in object storage behind the same two-line interface.

import type { MadeFile } from './adapters.ts';
import type { Db } from './db.ts';
import type { Files } from './engine.ts';

export function localFiles(db: Db, now: () => Date = () => new Date()): Files {
  return {
    async put(file: MadeFile) {
      const id = crypto.randomUUID();
      await db.run('insert into video_files (id, mime, encoding, body, created_at) values (?, ?, ?, ?, ?)', id, file.mime, file.encoding, file.body, now().toISOString());
      return '/api/files/' + id;
    },
    async get(file: string) {
      const f = await db.get<{ mime: string; encoding: string; body: string }>('select mime, encoding, body from video_files where id = ?', file.split('/').pop() ?? '');
      if (!f) return null;
      return { mime: f.mime, bytes: f.encoding === 'base64' ? Uint8Array.from(atob(f.body), (c) => c.charCodeAt(0)) : new TextEncoder().encode(f.body) };
    },
    async remove(file: string) {
      await db.run('delete from video_files where id = ?', file.split('/').pop() ?? '');
    },
  };
}
