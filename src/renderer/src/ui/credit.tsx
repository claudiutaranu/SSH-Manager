import type { ReactNode } from 'react';

/** The version is here so anyone reporting a problem can read it, also while the app is locked. */
export function Credit(): ReactNode {
  return <p className="credit">{`Made by Verdon | v${__APP_VERSION__}`}</p>;
}
