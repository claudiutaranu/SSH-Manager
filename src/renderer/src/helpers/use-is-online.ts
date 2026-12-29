import { useSyncExternalStore } from 'react';

let hasNetwork = true;

function subscribe(onChange: () => void): () => void {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  const stopNetwork = window.desktop.subscribe('network:status', (status) => {
    hasNetwork = status.hasNetwork;
    onChange();
  });
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
    stopNetwork();
  };
}

/**
 * What the system reports about its network. Nothing is contacted to find out, as the app talks only to
 * your servers. The browser alone is not enough: with a VPN or Docker it calls itself online without Wi-Fi.
 */
export function useIsOnline(): boolean {
  return useSyncExternalStore(subscribe, () => navigator.onLine && hasNetwork);
}
