// Model interfaces that answer in one call, fitted to the submit-and-ask-again shape of an Adapter:
// the call runs in the background and poll() reports how far it is. This file has no Node imports.

import type { Ask, Made, Progress } from './adapters.ts';
import { OverLimit } from './spend.ts';

/** The model company turned the content down. Trying again does not help. */
export class Declined extends Error {
  constructor(why: string) { super(why); this.name = 'Declined'; }
}

/** The model's server could not be reached at all (switched off, no network, its gate shut). The job waits; it is not a failed try. */
export class Unreachable extends Error {
  constructor(why: string) { super(why); this.name = 'Unreachable'; }
}

export function background(prefix: string, work: (ask: Ask) => Promise<Made>) {
  const open = new Map<string, Progress>();
  let count = 0;
  return {
    async submit(ask: Ask): Promise<string> {
      const ticket = `${prefix}-${Date.now()}-${++count}`;
      open.set(ticket, { state: 'running' });
      work(ask).then(
        (made) => open.set(ticket, { state: 'done', made }),
        (e: unknown) => {
          const error = (e instanceof Error ? e.message : String(e)).slice(0, 300);
          // Neither a refusal nor our own spending limit gets better by asking again.
          open.set(ticket, { state: 'failed', error, refused: e instanceof Declined || e instanceof OverLimit });
        },
      );
      return ticket;
    },
    async poll(ticket: string): Promise<Progress> {
      const p = open.get(ticket);
      // A ticket this program does not know: it was started before a restart.
      if (!p) return { state: 'failed', error: 'lost' };
      if (p.state !== 'running') open.delete(ticket);
      return p;
    },
  };
}
