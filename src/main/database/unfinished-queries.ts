import type { Duplex } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';

import type { DatabaseLogin } from '../vault/vault-schema.js';

/** Ends one certain query on its server, through a new connection. Does nothing when it is over already. */
export type StopQuery = (stream: Duplex, login: DatabaseLogin) => Promise<void>;

const PATIENCE_MS = 5000;
const ASK_AGAIN_AFTER_MS = 500;

/**
 * A server may go on with a long query although nobody waits for the answer any more. Answers whether
 * it was told to stop. Never fails, and never takes long, because someone may be waiting to close the app.
 */
export async function stopQuery(
  stop: StopQuery,
  openStream: () => Promise<Duplex>,
  login: DatabaseLogin,
): Promise<boolean> {
  const giveUp = new AbortController();
  const askOnce = async (): Promise<void> => {
    const stream = await openStream();
    giveUp.signal.addEventListener('abort', () => stream.destroy(), { once: true });
    if (giveUp.signal.aborted) stream.destroy();
    await stop(stream, login);
  };
  const work = async (): Promise<boolean> => {
    // The query may be on its way still, and begin only later. Stopping it twice does no harm, and the
    // second attempt also makes up for a first one that failed.
    await askOnce().catch(() => undefined);
    await delay(ASK_AGAIN_AFTER_MS, null, { ref: false });
    await askOnce();
    return true;
  };
  try {
    return await Promise.race([work(), delay(PATIENCE_MS, false, { ref: false })]);
  } catch {
    return false;
  } finally {
    giveUp.abort();
  }
}
