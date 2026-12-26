import type { ReactNode } from 'react';

import { setMembers, type ChosenItems, type ImportChoices } from '@shared/import-selection.js';
import type { ImportKey } from '@shared/ipc-contract.js';

import { describeKeyType } from '../keys/key-type.js';
import { SelectRow } from '../ui/select-row.js';

type ImportKeysTabProps = {
  keys: ImportKey[];
  chosen: ChosenItems;
  choices: ImportChoices;
  onChange: (choices: ImportChoices) => void;
};

function describeUse(hostCount: number): string {
  if (hostCount === 0) return 'Not used by any host';
  return hostCount === 1 ? 'Used by 1 host' : `Used by ${hostCount} hosts`;
}

export function ImportKeysTab({ keys, chosen, choices, onChange }: ImportKeysTabProps): ReactNode {
  return keys.map(({ id, label, type, hostCount, status, note }) => {
    const isRequired = chosen.requiredKeyIds.has(id);
    return (
      <SelectRow
        key={id}
        label={label}
        detail={describeKeyType(type)}
        badge={describeUse(hostCount)}
        note={isRequired ? 'Needed by a host you selected' : note}
        isChecked={chosen.keyIds.has(id)}
        isDisabled={isRequired || status !== 'new'}
        onChange={(isChosen) => {
          onChange({ ...choices, keyIds: setMembers(choices.keyIds, [id], isChosen) });
        }}
      />
    );
  });
}
