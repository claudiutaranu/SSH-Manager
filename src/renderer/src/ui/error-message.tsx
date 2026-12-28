import type { ReactNode } from 'react';

import { describeError } from '../helpers/error-messages.js';

type ErrorMessageProps = {
  /** Without one there is nothing to show. */
  error: Error | null | undefined;
  className?: string;
  /** What the user can do about it. */
  children?: ReactNode;
};

/** Says what went wrong in words a person understands, also to a screen reader. */
export function ErrorMessage({ error, className, children }: ErrorMessageProps): ReactNode {
  if (!error) return null;
  return (
    <p className={className === undefined ? 'error' : `error ${className}`} role="alert">
      {describeError(error)}
      {children}
    </p>
  );
}
