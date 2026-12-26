import type { ReactNode } from 'react';

import { setMembers, type ChosenItems, type ImportChoices } from '@shared/import-selection.js';
import type { ImportHost } from '@shared/ipc-contract.js';

import { SelectRow } from '../ui/select-row.js';

type ImportGroupsTabProps = {
  groups: string[];
  hosts: ImportHost[];
  chosen: ChosenItems;
  choices: ImportChoices;
  onChange: (choices: ImportChoices) => void;
};

export function ImportGroupsTab({ groups, hosts, chosen, choices, onChange }: ImportGroupsTabProps): ReactNode {
  return (
    <>
      <p>Hosts from a group you leave out are still imported, without a group.</p>
      {groups.map((group) => {
        const chosenCount = chosen.hosts.filter((host) => host.group === group).length;
        const total = hosts.filter((host) => host.group === group).length;
        return (
          <SelectRow
            key={group}
            label={group}
            badge={`${chosenCount} of ${total} hosts`}
            note={chosenCount === 0 ? 'None of its hosts are selected' : ''}
            isChecked={chosen.groups.includes(group)}
            isDisabled={chosenCount === 0}
            onChange={(isChosen) => {
              onChange({ ...choices, excludedGroups: setMembers(choices.excludedGroups, [group], !isChosen) });
            }}
          />
        );
      })}
    </>
  );
}
