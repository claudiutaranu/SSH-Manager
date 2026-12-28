import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { createServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Duplex } from 'node:stream';

type SocketRelay = {
  /** Ends in ".sock", which is how the driver tells a file from a host name. */
  path: string;
  /** Fails with the reason when the server cannot be reached. */
  whenFailed: Promise<never>;
  close: () => void;
};

const directories = new Set<string>();

function removeDirectory(directory: string): void {
  directories.delete(directory);
  rmSync(directory, { recursive: true, force: true });
}

// Quitting the app ends open connections without a goodbye.
process.once('exit', () => {
  for (const directory of directories) removeDirectory(directory);
});

/**
 * The MongoDB driver opens its connections itself, and only to an address. This gives it one: a
 * socket file in a folder that only this user may enter (on Windows a pipe that only this user may
 * write to), so no port is opened. Every connection to it is passed on through SSH.
 */
export async function openSocketRelay(openStream: () => Promise<Duplex>): Promise<SocketRelay> {
  const directory = process.platform === 'win32' ? null : await mkdtemp(join(tmpdir(), 'ssh-manager-'));
  const path = directory === null ? `\\\\.\\pipe\\ssh-manager-${randomUUID()}.sock` : join(directory, 'db.sock');
  if (directory !== null) directories.add(directory);
  const sockets = new Set<Socket>();
  let fail: (error: unknown) => void = () => undefined;
  const whenFailed = new Promise<never>((_resolve, reject) => {
    fail = reject;
  });
  // Somebody always listens. Otherwise a failure while nobody waits would close the app.
  whenFailed.catch(() => undefined);

  const passOn = async (socket: Socket): Promise<void> => {
    try {
      const stream = await openStream();
      const end = (): void => {
        socket.destroy();
        stream.destroy();
      };
      for (const side of [socket, stream]) side.on('error', end).on('close', end);
      socket.pipe(stream).pipe(socket);
      if (socket.destroyed) end();
    } catch (error) {
      fail(error);
      socket.destroy();
    }
  };
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => undefined);
    socket.on('close', () => sockets.delete(socket));
    void passOn(socket);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(path, resolve);
  });
  return {
    path,
    whenFailed,
    close: () => {
      server.close();
      for (const socket of sockets) socket.destroy();
      if (directory !== null) removeDirectory(directory);
    },
  };
}
