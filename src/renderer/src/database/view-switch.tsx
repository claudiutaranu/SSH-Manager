import type { ReactNode } from 'react';

import { Switch } from '../ui/switch.js';
import type { TableViewName } from './use-database-tabs.js';

type ViewSwitchProps = {
  view: TableViewName;
  /** Rows or documents: each kind of database has its own word. */
  dataLabel: string;
  onChange: (view: TableViewName) => void;
};

export function ViewSwitch({ view, dataLabel, onChange }: ViewSwitchProps): ReactNode {
  return (
    <Switch
      label="View"
      value={view}
      onChange={onChange}
      options={[
        { value: 'data', label: dataLabel },
        { value: 'structure', label: 'Structure' },
        { value: 'relations', label: 'Relations' },
      ]}
    />
  );
}
