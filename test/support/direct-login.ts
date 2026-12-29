import { connect } from 'node:net';
import type { Duplex } from 'node:stream';

import type { ReaderOptions } from '@main/database/database-reader.js';
import type { DatabaseLoginInput } from '@shared/database.js';

export type DirectLogin = {
  options: ReaderOptions;
  streams: Duplex[];
  /** Cuts a connection when it is about to send this text, which never reaches the server. */
  cutAt: (text: string) => void;
};

/** Reaches a database on this machine without SSH, so a test can cut the connection at a certain moment. */
export function loginDirectly(login: DatabaseLoginInput): DirectLogin {
  const streams: Duplex[] = [];
  let cutText: string | null = null;

  const watch = (stream: Duplex): void => {
    const send = stream.write.bind(stream);
    stream.write = (chunk: unknown): boolean => {
      if (cutText === null || !Buffer.isBuffer(chunk) || !chunk.includes(cutText)) return send(chunk);
      stream.destroy();
      return true;
    };
  };
  return {
    streams,
    cutAt: (text) => {
      cutText = text;
    },
    options: {
      login: { ...login, id: '5f1c3f0e-0000-4000-8000-000000000001' },
      onUnfinished: () => undefined,
      openStream: () =>
        new Promise((resolve, reject) => {
          const stream = connect(login.port, login.hostname);
          stream.once('error', reject);
          stream.once('connect', () => {
            watch(stream);
            streams.push(stream);
            resolve(stream);
          });
        }),
    },
  };
}
