import type { ReactNode } from 'react';

import owl from '../assets/owl.webp';
import { shortcutLabel } from '../helpers/platform.js';

type WelcomeProps = { hasHosts: boolean; onAdd: () => void; onImport: () => void };

export function Welcome({ hasHosts, onAdd, onImport }: WelcomeProps): ReactNode {
  return (
    <div className="welcome">
      <div className="titlebar" />
      {hasHosts ? (
        <div>
          <img className="owl" src={owl} alt="" draggable={false} />
          <h1>Where to?</h1>
          <p>Choose a host from the list, or search and press Enter.</p>
          <dl>
            <dt>
              <kbd>{shortcutLabel('K')}</kbd>
            </dt>
            <dd>Find a host</dd>
            <dt>
              <kbd>{shortcutLabel('N')}</kbd>
            </dt>
            <dd>Add a host</dd>
            <dt>
              <kbd>{shortcutLabel('L')}</kbd>
            </dt>
            <dd>Lock the app</dd>
          </dl>
        </div>
      ) : (
        <div>
          <img className="owl" src={owl} alt="" draggable={false} />
          <h1>Add your first host</h1>
          <p>Bring them all from Termius, or enter one by hand.</p>
          <div className="actions">
            <button className="primary" type="button" onClick={onImport}>
              Import from Termius
            </button>
            <button type="button" onClick={onAdd}>
              New host
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
