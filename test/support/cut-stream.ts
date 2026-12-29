import { connect } from 'node:net';
import { Duplex } from 'node:stream';

type CuttableStreams = {
  open: () => Promise<Duplex>;
  /** Loses the connection once: the server gets everything, but what it answers never arrives. */
  loseAnswerTo: (command: string) => void;
  /** How many times a command was sent. */
  countOf: (command: string) => number;
};

/** As the name of the first field of a message: the type of its value, the name, and a zero. */
const toBytes = (command: string): string => `\u0002${command}\0`;

/** Connections to a port of this machine that can be cut at the worst moment. */
export function createCuttableStreams(port: number): CuttableStreams {
  const sent: string[] = [];
  let lost: string | null = null;
  const open = (): Promise<Duplex> => {
    const socket = connect(port, '127.0.0.1');
    let isCut = false;
    const stream = new Duplex({
      read: () => undefined,
      write: (chunk: Buffer, _encoding, done) => {
        const text = chunk.toString('latin1');
        sent.push(text);
        if (lost !== null && text.includes(toBytes(lost))) {
          lost = null;
          isCut = true;
        }
        socket.write(chunk, done);
      },
      destroy: (error, done) => {
        socket.destroy();
        done(error);
      },
    });
    socket.on('data', (chunk) => {
      if (isCut) stream.destroy();
      else stream.push(chunk);
    });
    for (const event of ['error', 'close']) socket.on(event, () => stream.destroy());
    return Promise.resolve(stream);
  };
  return {
    open,
    loseAnswerTo: (command) => {
      lost = command;
    },
    countOf: (command) => sent.filter((text) => text.includes(toBytes(command))).length,
  };
}
