import type { ReactNode } from 'react';

import { useIsOnline } from '../helpers/use-is-online.js';

/** The waves light up one after another, as if looking for a signal. */
function SearchingSignal(): ReactNode {
  return (
    <svg className="signal" viewBox="0 0 24 24" width="24" height="24" aria-hidden>
      <path d="M12 19h.01" />
      <path d="M8.5 15.4a5 5 0 0 1 7 0" />
      <path d="M5.2 11.9a9.8 9.8 0 0 1 13.6 0" />
      <path d="M2 8.4a14.6 14.6 0 0 1 20 0" />
    </svg>
  );
}

/** The outer element stays on the page, so screen readers announce the change. */
export function OfflineNotice(): ReactNode {
  const isOnline = useIsOnline();
  return (
    <div className="offline-notice" role="status">
      {!isOnline && (
        <div>
          <SearchingSignal />
          <strong>No internet</strong>
          <small>Check your Wi-Fi or cable.</small>
        </div>
      )}
    </div>
  );
}
