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
  };
}
