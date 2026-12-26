import type { ReactNode } from 'react';

import { request } from '../app/api-client.js';
import { useImport } from './use-import.js';

export function ImportSection(): ReactNode {
  const { start, isReading, result } = useImport<null>(
    () => request('import:open', null),
    'Test a few connections before you delete the export.',
  );

  return (
    <section>
      <h3>Import from Termius</h3>
      <p>Choose the folder made by termius-export. You then select the hosts, keys and groups you want.</p>
      <button
        className="primary"
        type="button"
        disabled={isReading}
        onClick={() => {
          start(null);
        }}
      >
        {isReading ? 'Reading…' : 'Choose folder'}
      </button>
      {result}
    </section>
  );
}
