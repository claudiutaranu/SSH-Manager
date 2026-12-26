import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Folder, KeyRound, Search, Server, type LucideIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import { createChoices, resolveChoices, toSelection } from '@shared/import-selection.js';
import type { ImportPreview, ImportReport } from '@shared/ipc-contract.js';

import { request } from '../app/api-client.js';
import { describeError } from '../app/error-messages.js';
import { INVENTORY_KEY } from '../app/use-inventory.js';
import { Modal } from '../ui/modal.js';
import { ImportGroupsTab } from './import-groups-tab.js';
import { ImportHostsTab } from './import-hosts-tab.js';
import { ImportKeysTab } from './import-keys-tab.js';

type Tab = 'hosts' | 'keys' | 'groups';
type ImportDialogProps = { preview: ImportPreview; onImported: (report: ImportReport) => void; onClose: () => void };

const ICON_SIZE = 16;

export function countItems(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

export function ImportDialog({ preview, onImported, onClose }: ImportDialogProps): ReactNode {
  const { hosts, keys } = preview;
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>('hosts');
  const [search, setSearch] = useState('');
  const [choices, setChoices] = useState(() => createChoices(preview));
  const applying = useMutation({
    mutationFn: () => request('import:apply', toSelection(chosen, choices.defaultUsername)),
    onSuccess: async (report) => {
      await queryClient.invalidateQueries({ queryKey: INVENTORY_KEY });
      onImported(report);
    },
  });

  const chosen = resolveChoices(preview, choices);
  const groups = [...new Set(hosts.map(({ group }) => group).filter(Boolean))].sort((left, right) =>
    left.localeCompare(right, 'en', { numeric: true }),
  );
  const matches = (...texts: string[]): boolean =>
    texts.some((text) => text.toLowerCase().includes(search.trim().toLowerCase()));
  const tabs: { id: Tab; label: string; icon: LucideIcon; count: string }[] = [
    { id: 'hosts', label: 'Hosts', icon: Server, count: `${chosen.hosts.length}/${hosts.length}` },
    { id: 'keys', label: 'Keys', icon: KeyRound, count: `${chosen.keyIds.size}/${keys.length}` },
    { id: 'groups', label: 'Groups', icon: Folder, count: `${chosen.groups.length}/${groups.length}` },
  ];
  const contents: Record<Tab, ReactNode> = {
    hosts: (
      <ImportHostsTab
        hosts={hosts.filter(({ label, hostname, username, group }) => matches(label, hostname, username, group))}
        hasMissingUsernames={hosts.some(({ status, username }) => status !== 'unusable' && username === '')}
        choices={choices}
        onChange={setChoices}
      />
    ),
    keys: (
      <ImportKeysTab
        keys={keys.filter(({ label }) => matches(label))}
        chosen={chosen}
        choices={choices}
        onChange={setChoices}
      />
    ),
    groups: (
      <ImportGroupsTab
        groups={groups.filter((group) => matches(group))}
        hosts={hosts}
        chosen={chosen}
        choices={choices}
        onChange={setChoices}
      />
    ),
  };
  const isEmpty = chosen.hosts.length === 0 && chosen.keyIds.size === 0;

  return (
    <Modal title="Choose what to import" size="wide" onClose={onClose}>
      <div className="import-bar">
        <div className="views" role="tablist">
          {tabs.map(({ id, label, icon: Icon, count }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              aria-pressed={tab === id}
              onClick={() => {
                setTab(id);
              }}
            >
              <Icon size={ICON_SIZE} aria-hidden />
              {label}
              <span>{count}</span>
            </button>
          ))}
        </div>
        <span className="control with-icon">
          <Search size={ICON_SIZE} aria-hidden />
          <input
            aria-label="Filter"
            placeholder="Filter"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
            }}
          />
        </span>
      </div>
      <div className="import-list" role="tabpanel">
        {contents[tab]}
      </div>
      <footer>
        {applying.error ? (
          <p className="error" role="alert">
            {describeError(applying.error)}
          </p>
        ) : (
          <p>{`${countItems(chosen.hosts.length, 'host')}, ${countItems(chosen.keyIds.size, 'key')} and ${countItems(chosen.groups.length, 'group')} selected`}</p>
        )}
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <button
          className="primary"
          type="button"
          disabled={isEmpty || applying.isPending}
          onClick={() => {
            applying.mutate();
          }}
        >
          Import
        </button>
      </footer>
    </Modal>
  );
}
