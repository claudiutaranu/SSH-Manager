import type { ReactNode } from 'react';

/** For a problem that belongs to nothing on the screen. */
export function Toast({ text, onDismiss }: { text: string; onDismiss: () => void }): ReactNode {
  return (
    <div className="toast" role="alert">
      <p>{text}</p>
      <button type="button" onClick={onDismiss}>
        Dismiss
      </button>
    </div>
  );
}
