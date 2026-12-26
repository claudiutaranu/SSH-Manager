import { useState, type ReactNode } from 'react';

import { toInitials } from '@shared/group-initials.js';
import { isHostDrag, readDraggedHost } from './host-drag.js';
import type { HostGroup } from './host-groups.js';

const NO_GROUP = 'No group';

type GroupButtonProps = {
  label: string;
  initials: string;
  isSelected: boolean;
  isOnline: boolean;
  onSelect: () => void;
  onDropHost: (hostId: string) => void;
};

function GroupButton({ label, initials, isSelected, isOnline, onSelect, onDropHost }: GroupButtonProps): ReactNode {
  const [isDropTarget, setIsDropTarget] = useState(false);
  return (
    <button
      type="button"
      className={isDropTarget ? 'drop-target' : undefined}
      aria-current={isSelected}
      title={label}
      onClick={onSelect}
      onDragOver={(event) => {
        if (!isHostDrag(event)) return;
        event.preventDefault();
        setIsDropTarget(true);
      }}
      onDragLeave={(event) => {
        // Moving over a child also fires "leave"; only a real exit should clear the highlight.
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
        setIsDropTarget(false);
      }}
      onDrop={(event) => {
        setIsDropTarget(false);
        if (!isHostDrag(event)) return;
        event.preventDefault();
        onDropHost(readDraggedHost(event));
      }}
    >
      <span className={isOnline ? 'group-tile online' : 'group-tile'} aria-hidden>
        {initials}
      </span>
      <span className="group-name">{label}</span>
    </button>
  );
}

type GroupRailProps = {
  entries: HostGroup[];
  /** Null while searching, when the list shows every group. */
  selectedId: string | null;
  onlineIds: ReadonlySet<string>;
  onSelect: (groupId: string) => void;
  onMoveHost: (hostId: string, groupId: string) => void;
};

export function GroupRail({ entries, selectedId, onlineIds, onSelect, onMoveHost }: GroupRailProps): ReactNode {
  const labels = entries.flatMap(({ group }) => (group ? [group.label] : []));
  return (
    <nav className="rail group-rail" aria-label="Groups">
      {entries.map(({ group, hosts }) => {
        const groupId = group?.id ?? '';
        return (
          <GroupButton
            key={groupId}
            label={group?.label ?? NO_GROUP}
            initials={group ? toInitials(group.label, labels) : '–'}
            isSelected={groupId === selectedId}
            isOnline={hosts.some(({ id }) => onlineIds.has(id))}
            onSelect={() => {
              onSelect(groupId);
            }}
            onDropHost={(hostId) => {
              onMoveHost(hostId, groupId);
            }}
          />
        );
      })}
    </nav>
  );
}
