import { FolderPlus, Plus, Search } from 'lucide-react';
import { useState, type ReactNode, type RefObject } from 'react';

import type { GroupSummary, HostSummary, Inventory } from '@shared/ipc-contract.js';
import brandTile from '../assets/brand-tile.png';
import { describeError } from '../app/error-messages.js';
import { GroupPrompt } from './group-prompt.js';
import { AppRail } from './app-rail.js';
import { ConnectedNow } from './connected-now.js';
import { GroupRail } from './group-rail.js';
import { groupHosts } from './host-groups.js';
import type { HostStatus } from './host-icon.js';
import { HostList, type HostListActions } from './host-list.js';
import { useSelectedGroup } from './use-selected-group.js';
import { shortcutLabel } from '../app/platform.js';
import { selectOnline, useSessionStore } from '../sessions/session-store.js';
import { useInventoryChange } from '../app/use-inventory.js';
import { Credit } from '../ui/credit.js';
import { OfflineNotice } from '../ui/offline-notice.js';

type HostSidebarProps = {
  inventory: Inventory;
  connectingId: string | null;
  searchRef: RefObject<HTMLInputElement | null>;
  onConnect: (host: HostSummary) => void;
  onEdit: (host: HostSummary) => void;
  onAdd: (groupId: string) => void;
  onOpenSettings: () => void;
  onLock: () => void;
};

const ICON_SIZE = 16;

export function HostSidebar(props: HostSidebarProps): ReactNode {
  const { inventory, connectingId, searchRef, onConnect, onEdit, onAdd, onOpenSettings, onLock } = props;
  const [search, setSearch] = useState('');
  const [groupPrompt, setGroupPrompt] = useState<{ group: GroupSummary | null } | null>(null);
  const moving = useInventoryChange('inventory:move-host');
  const deletingGroup = useInventoryChange('inventory:delete-group');
  const { sessions } = useSessionStore();
  const onlineIds = new Set(selectOnline(sessions).map(({ host }) => host.id));
  const [savedGroupId, selectGroup] = useSelectedGroup();
  const groups = groupHosts(inventory, '');
  const selected = groups.find(({ group }) => (group?.id ?? '') === savedGroupId) ?? groups[0];
  const selectedId = selected?.group?.id ?? '';
  const isSearching = search.trim() !== '';
  const found = isSearching ? groupHosts(inventory, search) : [];
  const shown = isSearching ? found : groups.filter((entry) => entry === selected);
  const failure = moving.error ?? deletingGroup.error;

  const statusOf = ({ id }: HostSummary): HostStatus => {
    if (id === connectingId) return 'connecting';
    return onlineIds.has(id) ? 'online' : 'offline';
  };

  const connectFirst = (): void => {
    const first = found[0]?.hosts[0];
    if (!first) return;
    setSearch('');
    onConnect(first);
  };

  const actions: HostListActions = {
    statusOf,
    onConnect,
    onEdit,
    onAddHost: onAdd,
    onRenameGroup: (group) => {
      setGroupPrompt({ group });
    },
    onDeleteGroup: ({ id }) => {
      deletingGroup.mutate({ id });
    },
  };

  return (
    <aside className="sidebar">
      <div className="titlebar brand">
        <img src={brandTile} alt="" draggable={false} />
        SSH Manager
      </div>
      <GroupRail
        entries={groups}
        selectedId={isSearching ? null : selectedId}
        onlineIds={onlineIds}
        onSelect={(groupId) => {
          setSearch('');
          selectGroup(groupId);
        }}
        onMoveHost={(hostId, groupId) => {
          moving.mutate({ hostId, groupId });
        }}
      />
      <div className="hosts-pane">
        <form
          className="search"
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            connectFirst();
          }}
        >
          <Search size={ICON_SIZE} aria-hidden />
          <input
            ref={searchRef}
            aria-label="Search all hosts"
            placeholder="Search all hosts"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
            }}
          />
          <kbd>{shortcutLabel('K')}</kbd>
        </form>
        <div className="create">
          <button
            type="button"
            onClick={() => {
              onAdd(selectedId);
            }}
          >
            <Plus size={ICON_SIZE} aria-hidden />
            Host
          </button>
          <button
            type="button"
            onClick={() => {
              setGroupPrompt({ group: null });
            }}
          >
            <FolderPlus size={ICON_SIZE} aria-hidden />
            Group
          </button>
        </div>
        <div className="host-scroll" key={isSearching ? 'search' : selectedId}>
          {failure && (
            <p className="error" role="alert">
              {describeError(failure)}
            </p>
          )}
          {!isSearching && <ConnectedNow />}
          {isSearching && found.length === 0 && <p className="empty">No matching hosts.</p>}
          {shown.map((entry) => (
            <HostList key={entry.group?.id ?? ''} entry={entry} actions={actions} />
          ))}
        </div>
        <OfflineNotice />
        <Credit />
      </div>
      <AppRail onOpenSettings={onOpenSettings} onLock={onLock} />
      {groupPrompt && (
        <GroupPrompt
          group={groupPrompt.group}
          onSaved={selectGroup}
          onClose={() => {
            setGroupPrompt(null);
          }}
        />
      )}
    </aside>
  );
}
