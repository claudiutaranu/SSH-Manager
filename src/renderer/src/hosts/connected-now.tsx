import type { ReactNode } from 'react';

import { selectOnline, useSessionStore } from '../sessions/session-store.js';

/** The open connections from every group. Selecting one goes to its tab instead of connecting again. */
export function ConnectedNow(): ReactNode {
  const { sessions, activate } = useSessionStore();
  const open = selectOnline(sessions);
  if (open.length === 0) return null;

  return (
    <section className="connected-now">
      <h2>Connected now</h2>
      <ul>
        {open.map(({ id, title }) => (
          <li key={id}>
            <button
              type="button"
              title={`Go to ${title}`}
              onClick={() => {
                activate(id);
              }}
            >
              {title}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
