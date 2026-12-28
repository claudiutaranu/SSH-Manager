import { setTimeout as delay } from 'node:timers/promises';

export type CommandResult = { code: number | null; output: string };
/** Runs a command on the server without a terminal. The code is null when nobody knows how it ended. */
export type RunCommand = (command: string) => Promise<CommandResult>;

/** A shell may hang in its own start-up files. */
const PROBE_PATIENCE_MS = 10_000;
/** Shells disagree about these, even inside of single quotes. */
const NOT_QUOTABLE = /[\\!\p{Cc}]/u;

const PROBE = `test -f "$2" && test -w "$2" && printf "size=%s;" $(wc -c < "$1")`;
/** Some servers tell the programs of a lost connection to end. This one has to finish first. */
const COPY = `trap '' HUP INT TERM PIPE; cat "$1" >| "$2"`;

function quote(text: string): string {
  return `'${text.replaceAll("'", `'\\''`)}'`;
}

/** The paths are given as arguments, never as a part of the script. */
function toCommand(script: string, from: string, to: string): string {
  return ['sh', '-c', quote(script), 'sh', quote(from), quote(to)].join(' ');
}

/**
 * Copies a file on the server itself. Once begun it goes on without this computer, so a lost
 * connection does not leave half a file behind. A server can still force it to stop, and then the
 * whole new file is next to the old one, and the user is told.
 */
export class ServerShell {
  private readonly run: RunCommand;

  constructor(run: RunCommand) {
    this.run = run;
  }

  /**
   * Some servers allow only SFTP, or show it other folders than the shell. The empty file at `from`
   * proves that both see the same place, and only a real shell can answer with its size.
   */
  async canCopy(from: string, to: string): Promise<boolean> {
    if (NOT_QUOTABLE.test(from) || NOT_QUOTABLE.test(to)) return false;
    const unanswered: CommandResult = { code: null, output: '' };
    const { code, output } = await Promise.race([
      this.run(toCommand(PROBE, from, to)),
      delay(PROBE_PATIENCE_MS, unanswered, { ref: false }),
    ]);
    return code === 0 && output.includes('size=0;');
  }

  /** The owner and permissions of an existing file stay. False when it may be only half copied. */
  async copy(from: string, to: string): Promise<boolean> {
    const { code } = await this.run(toCommand(COPY, from, to));
    return code === 0;
  }
}
