import type { ReactNode } from 'react';

import type { GroupSummary } from '@shared/ipc-contract.js';
import { describeError } from '../helpers/error-messages.js';
import { NamePrompt } from '../ui/name-prompt.js';
import { useInventoryChange } from '../api/use-inventory.js';

type GroupPromptProps = { group: GroupSummary | null; onSaved?: (groupId: string) => void; onClose: () => void };

/** Creates a group, or renames the given one. */
export function GroupPrompt({ group, onSaved, onClose }: GroupPromptProps): ReactNode {
  const creating = useInventoryChange('inventory:create-group');
  const renaming = useInventoryChange('inventory:rename-group');
  const failure = creating.error ?? renaming.error;

  const save = (label: string): void => {
    if (group) {
      renaming.mutate({ id: group.id, label }, { onSuccess: onClose });
      return;
    }
    creating.mutate(
      { label },
      {
        onSuccess: ({ id }) => {
          onSaved?.(id);
          onClose();
        },
      },
    );
  };

  return (
    <NamePrompt
      title={group ? 'Rename group' : 'New group'}
      initialName={group?.label ?? ''}
      error={failure ? describeError(failure) : undefined}
      onSubmit={save}
      onClose={onClose}
    />
  );
}
