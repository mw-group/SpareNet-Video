// A ceiling on what the service itself pays the model companies. Every paid call first sets its highest
// possible cost aside; when that would pass the limit, the call is not made. All amounts are in
// millionths of a US dollar. This file has no Node imports.

import type { Db } from './db.ts';

export class OverLimit extends Error {
  constructor() { super('spend_limit'); this.name = 'OverLimit'; }
}

export interface Spend {
  /** Sets `ceiling` aside for one call, or throws OverLimit. Returns the function that books the real cost. */
  reserve(what: string, model: string, ceiling: number): Promise<(actual: number) => Promise<void>>;
  spent(): Promise<number>;
  limit: number;
}

export function spendGuard(db: Db, limit: number, now: () => Date = () => new Date()): Spend {
  // Calls still on their way count with their ceiling, so that several at once cannot pass the limit together.
  let pending = 0;
  const spent = async () => (await db.get<{ n: number }>('select coalesce(sum(micro), 0) n from video_spend'))?.n ?? 0;
  return {
    limit,
    spent,
    async reserve(what, model, ceiling) {
      if ((await spent()) + pending + ceiling > limit) throw new OverLimit();
      pending += ceiling;
      let booked = false;
      return async (actual) => {
        if (booked) return;
        booked = true;
        pending -= ceiling;
        await db.run('insert into video_spend (at, what, model, micro) values (?, ?, ?, ?)', now().toISOString(), what, model, Math.max(0, Math.ceil(actual)));
      };
    },
  };
}
