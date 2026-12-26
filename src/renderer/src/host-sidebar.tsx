import { Lock, Pencil, Plus, Search, Settings } from 'lucide-react';
import { useState, type ReactNode, type RefObject } from 'react';

import type { HostSummary } from '../../shared/ipc-contract.js';
import { IconButton } from './icon-button.js';
import { shortcutLabel } from './platform.js';
import { useSessionStore } from './session-store.js';

type HostSidebarProps = {
  hosts: HostSummary[];
  connectingId: string | null;
  searchRef: RefObject<HTMLInputElement | null>;
  onConnect: (host: HostSummary) => void;
  onEdit: (host: HostSummary) => void;
  onAdd: () => void;
  onOpenSettings: () => void;
  onLock: () => void;
};

const NO_FOLDER = 'Fără folder';
const ICON_SIZE = 16;

function matches({ label, hostname, username, folder }: HostSummary, search: string): boolean {
  return [label, hostname, username, folder].some((text) => text.toLowerCase().includes(search));
}

function groupByFolder(hosts: HostSummary[]): [string, HostSummary[]][] {
  const sorted = [...hosts].sort((left, right) => left.label.localeCompare(right.label, 'ro', { numeric: true }));
  const names = [...new Set(sorted.map(({ folder }) => folder))].sort((left, right) => {
    const emptyLast = Number(left === '') - Number(right === '');
    return emptyLast === 0 ? left.localeCompare(right, 'ro') : emptyLast;
  });
  return names.map((name) => [name || NO_FOLDER, sorted.filter(({ folder }) => folder === name)]);
}

type HostRowProps = { host: HostSummary; isOnline: boolean; isConnecting: boolean; onConnect: () => void; onEdit: () => void };

function HostRow({ host, isOnline, isConnecting, onConnect, onEdit }: HostRowProps): ReactNode {
  const status = isConnecting ? 'connecting' : isOnline ? 'online' : '';
  return (
    <li className="host-row">
      <button className="host" type="button" disabled={isConnecting} onClick={onConnect}>
        <i className={`status ${status}`} />
        <strong>{host.label}</strong>
        <small>{isConnecting ? 'Mă conectez…' : `${host.username}@${host.hostname}`}</small>
      </button>
      <IconButton icon={Pencil} label={`Editează ${host.label}`} onClick={onEdit} />
    </li>
  );
}

export function HostSidebar(props: HostSidebarProps): ReactNode {
  const { hosts, connectingId, searchRef, onConnect, onEdit, onAdd, onOpenSettings, onLock } = props;
  const [search, setSearch] = useState('');
  const sessions = useSessionStore((state) => state.sessions);
  const onlineIds = new Set(sessions.filter(({ isClosed }) => !isClosed).map(({ host }) => host.id));
  const groups = groupByFolder(hosts.filter((host) => matches(host, search.trim().toLowerCase())));

  const connectFirst = (): void => {
    const first = groups[0]?.[1][0];
    if (!first || search.trim() === '') return;
    setSearch('');
    onConnect(first);
  };

  return (
    <aside className="sidebar">
      <div className="titlebar">SSH Manager</div>
      <form className="search" role="search" onSubmit={(event) => { event.preventDefault(); connectFirst(); }}>
        <Search size={ICON_SIZE} aria-hidden />
        <input ref={searchRef} aria-label="Caută" placeholder="Caută" value={search} onChange={(event) => { setSearch(event.target.value); }} />
        <kbd>{shortcutLabel('K')}</kbd>
        <IconButton icon={Plus} label="Host nou" onClick={onAdd} />
      </form>
      <nav>
        {hosts.length > 0 && groups.length === 0 && <p className="empty">Niciun host nu se potrivește.</p>}
        {groups.map(([folder, folderHosts]) => (
          <details key={folder} open>
            <summary>{folder}<span>{folderHosts.length}</span></summary>
            <ul>
              {folderHosts.map((host) => (
                <HostRow
                  key={host.id}
                  host={host}
                  isOnline={onlineIds.has(host.id)}
                  isConnecting={connectingId === host.id}
                  onConnect={() => { onConnect(host); }}
                  onEdit={() => { onEdit(host); }}
                />
              ))}
            </ul>
          </details>
        ))}
      </nav>
      <footer>
        <button className="quiet" type="button" onClick={onOpenSettings}><Settings size={ICON_SIZE} aria-hidden />Setări</button>
        <button className="quiet" type="button" onClick={onLock}><Lock size={ICON_SIZE} aria-hidden />Blochează</button>
      </footer>
    </aside>
  );
}
