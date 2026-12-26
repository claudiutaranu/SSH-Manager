import { Terminal } from '@xterm/xterm';
import { Keyboard, OctagonX } from 'lucide-react';
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react';

import { pasteInto, typeInto } from './open-terminals.js';
import { selectOnline, type Session } from './session-store.js';

const ICON_SIZE = 16;
const CONTROL_C = '\u0003';

/** A keyboard for several terminals: each key goes straight to all the chosen ones, as if typed there. */
export function BroadcastBar({ sessions }: { sessions: Session[] }): ReactNode {
  const containerRef = useRef<HTMLDivElement>(null);
  const [isTyping, setIsTyping] = useState(false);
  const open = selectOnline(sessions);
  // By connection: a server that comes back has to be ticked again, so it never gets half of a command.
  const [chosenIds, setChosenIds] = useState<ReadonlySet<string>>(
    () => new Set(open.map(({ connectionId }) => connectionId)),
  );
  const targets = open.map(({ connectionId }) => connectionId).filter((id) => chosenIds.has(id));
  const type = useEffectEvent((data: string) => {
    typeInto(targets, data);
  });

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;
    // Never shown. It only turns keys into what a server expects, exactly like the terminals above.
    const keyboard = new Terminal({ rows: 1, cols: 2 });
    keyboard.open(container);
    keyboard.textarea?.setAttribute('aria-label', 'Type on the selected servers');
    keyboard.onData((data) => {
      type(data);
    });
    return () => {
      keyboard.dispose();
    };
  }, []);

  const toggle = (id: string): void => {
    const next = new Set(chosenIds);
    if (!next.delete(id)) next.add(id);
    setChosenIds(next);
  };
  const focusKeyboard = (): void => {
    containerRef.current?.querySelector('textarea')?.focus();
  };
  const servers = targets.length === 1 ? '1 server' : `${targets.length} servers`;

  return (
    <section className="broadcast" aria-label="Typing on several servers">
      <div className="targets">
        {open.map(({ connectionId, title }) => (
          <label key={connectionId}>
            <input
              type="checkbox"
              checked={chosenIds.has(connectionId)}
              onChange={() => {
                toggle(connectionId);
              }}
            />
            {title}
          </label>
        ))}
      </div>
      <div
        className={isTyping && targets.length > 0 ? 'shared-keyboard typing' : 'shared-keyboard'}
        onMouseDown={(event) => {
          event.preventDefault();
          focusKeyboard();
        }}
        onFocus={() => {
          setIsTyping(true);
        }}
        onBlur={() => {
          setIsTyping(false);
        }}
        onPasteCapture={(event) => {
          event.preventDefault();
          event.stopPropagation();
          pasteInto(targets, event.clipboardData.getData('text/plain'));
        }}
      >
        <Keyboard size={ICON_SIZE} aria-hidden />
        <span>
          {targets.length === 0
            ? 'Select at least one server'
            : isTyping
              ? `Typing on ${servers}. Every key goes straight to the terminals above.`
              : `Click here to type on ${servers} at once`}
        </span>
        <div className="key-reader" ref={containerRef} />
      </div>
      <button
        type="button"
        disabled={targets.length === 0}
        title="Ends the running program on the selected servers"
        onClick={() => {
          typeInto(targets, CONTROL_C);
          focusKeyboard();
        }}
      >
        <OctagonX size={ICON_SIZE} aria-hidden />
        Stop
        <kbd>Ctrl+C</kbd>
      </button>
    </section>
  );
}
