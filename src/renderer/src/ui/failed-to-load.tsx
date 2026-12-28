import type { ReactNode } from 'react';

import { ErrorMessage } from './error-message.js';

type FailedToLoadProps = {
  error: Error;
  onRetry: () => void;
  /** Other ways out, before "Try again". */
  children?: ReactNode;
};

/** Takes the place of something that could not be read. */
export function FailedToLoad({ error, onRetry, children }: FailedToLoadProps): ReactNode {
  return (
    <div className="editor-empty">
      <ErrorMessage error={error} />
      <div className="actions">
        {children}
        <button type="button" className="primary" onClick={onRetry}>
          Try again
        </button>
      </div>
    </div>
  );
}
