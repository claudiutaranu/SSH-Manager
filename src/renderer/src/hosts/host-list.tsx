import { Pencil, Plus, Trash2 } from 'lucide-react';
import type { ReactNode } from 'react';

import type { GroupSummary, HostSummary } from '@shared/ipc-contract.js';
import { startHostDrag } from './host-drag.js';
import type { HostGroup } from './host-groups.js';
import { HostSymbol, type HostStatus } from './host-icon.js';
import { IconButton } from '../ui/icon-button.js';

type HostRowProps = { host: HostSummary; status: HostStatus; onConnect: () => void; onEdit: () => void };

function HostRow({ host, status, onConnect, onEdit }: HostRowProps): ReactNode {
  const isConnecting = status === 'connecting';
  const address = `${host.username}@${host.hostname}:${String(host.port)}`;
  return (
    <li
      className="host-row"
      draggable
      onDragStart={(event) => {
        startHostDrag(event, host.id);
      }}
    >
      <button className={`host ${status}`} type="button" title={address} disabled={isConnecting} onClick={onConnect}>
        <strong>{host.label}</strong>
        <small>{isConnecting ? 'Connecting…' : host.hostname}</small>
        <HostSymbol icon={host.icon} />
      </button>
      <IconButton icon={Pencil} label={`Edit ${host.label}`} onClick={onEdit} />
    </li>
  );
}

export type HostListActions = {
  statusOf: (host: HostSummary) => HostStatus;
  onConnect: (host: HostSummary) => void;
  onEdit: (host: HostSummary) => void;
  onAddHost: (groupId: string) => void;
  onRenameGroup: (group: GroupSummary) => void;
  onDeleteGroup: (group: GroupSummary) => void;
};

type HostListProps = { entry: HostGroup; actions: HostListActions };

export function HostList({ entry: { group, hosts }, actions }: HostListProps): ReactNode {
  return (
    <section className="host-list">
      <header>
        <h2>{group?.label ?? 'No group'}</h2>
        <span>{hosts.length === 1 ? '1 host' : `${String(hosts.length)} hosts`}</span>
        {group && (
          <div className="group-actions">
            <IconButton
              icon={Plus}
              label={`New host in ${group.label}`}
              onClick={() => {
                actions.onAddHost(group.id);
              }}
            />
            <IconButton
              icon={Pencil}
              label={`Rename group ${group.label}`}
              onClick={() => {
                actions.onRenameGroup(group);
              }}
            />
            <IconButton
              icon={Trash2}
              label={`Delete group ${group.label}`}
              onClick={() => {
                actions.onDeleteGroup(group);
              }}
            />
          </div>
        )}
      </header>
      <ul>
        {hosts.map((host) => (
          <HostRow
            key={host.id}
            host={host}
            status={actions.statusOf(host)}
            onConnect={() => {
              actions.onConnect(host);
            }}
            onEdit={() => {
              actions.onEdit(host);
            }}
          />
        ))}
      </ul>
      {hosts.length === 0 && <p className="group-empty">No hosts yet. Add one, or drag one onto this group.</p>}
    </section>
  );
}
