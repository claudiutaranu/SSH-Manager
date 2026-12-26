import type { ReactNode } from 'react';

import { shortcutLabel } from './platform.js';

type WelcomeProps = { hasHosts: boolean; onAdd: () => void; onImport: () => void };

export function Welcome({ hasHosts, onAdd, onImport }: WelcomeProps): ReactNode {
  return (
    <div className="welcome">
      <div className="titlebar" />
      {hasHosts ? (
        <div>
          <h1>Unde te conectezi?</h1>
          <p>Alege un host din listă sau caută-l și apasă Enter.</p>
          <dl>
            <dt><kbd>{shortcutLabel('K')}</kbd></dt><dd>Caută un host</dd>
            <dt><kbd>{shortcutLabel('N')}</kbd></dt><dd>Adaugă un host</dd>
            <dt><kbd>{shortcutLabel('L')}</kbd></dt><dd>Blochează aplicația</dd>
          </dl>
        </div>
      ) : (
        <div>
          <h1>Adaugă primul host</h1>
          <p>Le poți aduce pe toate din Termius sau scrii unul de mână.</p>
          <div className="actions">
            <button className="primary" type="button" onClick={onImport}>Importă din Termius</button>
            <button type="button" onClick={onAdd}>Host nou</button>
          </div>
        </div>
      )}
    </div>
  );
}
