import { Plus, Server } from 'lucide-react';
import type { ReactNode } from 'react';

import type { DatabaseLoginSummary } from '@shared/database.js';
import { IconButton } from '../ui/icon-button.js';
import { nameLogin } from './login-names.js';

type DatabaseSwitcherProps = {
  logins: readonly DatabaseLoginSummary[];
  currentId: string;
  onChoose: (id: string) => void;
  onAdd: () => void;
};

const ICON_SIZE = 15;

/** One host can run several database servers, such as MySQL and MongoDB. */
export function DatabaseSwitcher({ logins, currentId, onChoose, onAdd }: DatabaseSwitcherProps): ReactNode {
  return (
    <div className="database-switcher">
      <div className="control with-icon">
        <Server size={ICON_SIZE} aria-hidden />
        <select
          aria-label="Database server"
          value={currentId}
          onChange={(event) => {
            onChoose(event.target.value);
          }}
        >
          {logins.map((login) => (
            <option key={login.id} value={login.id}>
              {nameLogin(login, logins)}
            </option>
          ))}
        </select>
      </div>
      <IconButton icon={Plus} label="Add a database server" onClick={onAdd} />
    </div>
  );
}
