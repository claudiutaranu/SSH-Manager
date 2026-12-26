import { User } from 'lucide-react';
import type { ReactNode } from 'react';

import { canImportHost, setMembers, type ImportChoices } from '@shared/import-selection.js';
import type { ImportHost } from '@shared/ipc-contract.js';

import { Field } from '../ui/field.js';
import { SelectRow } from '../ui/select-row.js';

const AUTHENTICATION_NAMES: Record<ImportHost['authentication'], string> = {
  password: 'Password',
  key: 'Key',
  agent: 'No password saved',
};

type ImportHostsTabProps = {
  hosts: ImportHost[];
  hasMissingUsernames: boolean;
  choices: ImportChoices;
  onChange: (choices: ImportChoices) => void;
};

function describeAddress({ hostname, port, username }: ImportHost, defaultUsername: string): string {
  return `${username || defaultUsername || '?'}@${hostname}:${port}`;
}

export function ImportHostsTab({ hosts, hasMissingUsernames, choices, onChange }: ImportHostsTabProps): ReactNode {
  const { hostIds, defaultUsername } = choices;
  const groups = [...Map.groupBy(hosts, ({ group }) => group)].sort(([left], [right]) => {
    const emptyLast = Number(left === '') - Number(right === '');
    return emptyLast === 0 ? left.localeCompare(right, 'en', { numeric: true }) : emptyLast;
  });
  const choose = (ids: string[], isChosen: boolean): void => {
    onChange({ ...choices, hostIds: setMembers(hostIds, ids, isChosen) });
  };

  return (
    <>
      {hasMissingUsernames && (
        <Field label="Username for hosts that have none" icon={User} hint="They can be imported only with a username.">
          <input
            value={defaultUsername}
            placeholder="root"
            spellCheck={false}
            onChange={(event) => {
              onChange({ ...choices, defaultUsername: event.target.value.trim() });
            }}
          />
        </Field>
      )}
      {groups.map(([group, members]) => {
        const available = members.filter((host) => canImportHost(host, defaultUsername)).map(({ id }) => id);
        const chosenCount = available.filter((id) => hostIds.has(id)).length;
        return (
          <div key={group} className="import-group">
            <SelectRow
              label={group || 'No group'}
              badge={`${chosenCount} of ${members.length}`}
              isChecked={available.length > 0 && chosenCount === available.length}
              isMixed={chosenCount > 0 && chosenCount < available.length}
              isDisabled={available.length === 0}
              onChange={(isChosen) => {
                choose(available, isChosen);
              }}
            />
            {members.map((host) => {
              const isAvailable = canImportHost(host, defaultUsername);
              return (
                <SelectRow
                  key={host.id}
                  label={host.label}
                  detail={describeAddress(host, defaultUsername)}
                  badge={AUTHENTICATION_NAMES[host.authentication]}
                  note={isAvailable || host.status === 'unusable' ? host.note : 'No username'}
                  isChecked={isAvailable && hostIds.has(host.id)}
                  isDisabled={!isAvailable}
                  onChange={(isChosen) => {
                    choose([host.id], isChosen);
                  }}
                />
              );
            })}
          </div>
        );
      })}
    </>
  );
}
