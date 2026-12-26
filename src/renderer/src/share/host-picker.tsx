import type { ReactNode } from 'react';

import { setMembers } from '@shared/import-selection.js';
import type { HostSummary, Inventory } from '@shared/ipc-contract.js';
import { SelectRow } from '../ui/select-row.js';

type HostPickerProps = {
  inventory: Inventory;
  hostIds: ReadonlySet<string>;
  onChange: (hostIds: ReadonlySet<string>) => void;
};

export function HostPicker({ inventory, hostIds, onChange }: HostPickerProps): ReactNode {
  const sections: { id: string; label: string; hosts: HostSummary[] }[] = [
    ...inventory.groups.map(({ id, label }) => ({ id, label })),
    { id: '', label: 'No group' },
  ].map((group) => ({ ...group, hosts: inventory.hosts.filter(({ groupId }) => groupId === group.id) }));
  const choose = (ids: string[], isChosen: boolean): void => {
    onChange(setMembers(hostIds, ids, isChosen));
  };

  return (
    <div className="host-picker" role="group" aria-label="Hosts to send">
      {sections
        .filter(({ hosts }) => hosts.length > 0)
        .map(({ id, label, hosts }) => {
          const memberIds = hosts.map((host) => host.id);
          const chosenCount = memberIds.filter((hostId) => hostIds.has(hostId)).length;
          return (
            <div key={id} className="import-group">
              <SelectRow
                label={label}
                badge={`${chosenCount} of ${hosts.length}`}
                isChecked={chosenCount === hosts.length}
                isMixed={chosenCount > 0 && chosenCount < hosts.length}
                onChange={(isChosen) => {
                  choose(memberIds, isChosen);
                }}
              />
              {hosts.map((host) => (
                <SelectRow
                  key={host.id}
                  label={host.label}
                  detail={`${host.username}@${host.hostname}:${host.port}`}
                  isChecked={hostIds.has(host.id)}
                  onChange={(isChosen) => {
                    choose([host.id], isChosen);
                  }}
                />
              ))}
            </div>
          );
        })}
    </div>
  );
}
