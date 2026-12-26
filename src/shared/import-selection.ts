import type { ImportHost, ImportPreview, ImportSelection } from './ipc-contract.js';

/** What the user has ticked. Groups are left out one by one, so new ones start as chosen. */
export type ImportChoices = {
  hostIds: ReadonlySet<string>;
  keyIds: ReadonlySet<string>;
  excludedGroups: ReadonlySet<string>;
  defaultUsername: string;
};

export function canImportHost({ status, username }: ImportHost, defaultUsername: string): boolean {
  return status !== 'unusable' && (username !== '' || defaultUsername !== '');
}

/** Starts with every new host. Copies and hosts already saved are left for the user to add. */
export function createChoices({ hosts }: ImportPreview): ImportChoices {
  const hostIds = hosts.filter(({ status }) => status === 'new').map(({ id }) => id);
  return { hostIds: new Set(hostIds), keyIds: new Set(), excludedGroups: new Set(), defaultUsername: '' };
}

export function setMembers(
  current: ReadonlySet<string>,
  ids: readonly string[],
  isMember: boolean,
): ReadonlySet<string> {
  return isMember ? new Set([...current, ...ids]) : new Set([...current].filter((id) => !ids.includes(id)));
}

export type ChosenItems = {
  hosts: ImportHost[];
  /** Keys that the chosen hosts cannot work without. */
  requiredKeyIds: ReadonlySet<string>;
  keyIds: ReadonlySet<string>;
  groups: string[];
};

export function resolveChoices({ hosts }: ImportPreview, choices: ImportChoices): ChosenItems {
  const chosen = hosts.filter((host) => choices.hostIds.has(host.id) && canImportHost(host, choices.defaultUsername));
  const requiredKeyIds = new Set(chosen.map(({ keyId }) => keyId).filter(Boolean));
  const groups = new Set(chosen.map(({ group }) => group).filter(Boolean));
  return {
    hosts: chosen,
    requiredKeyIds,
    keyIds: new Set([...requiredKeyIds, ...choices.keyIds]),
    groups: [...groups].filter((group) => !choices.excludedGroups.has(group)),
  };
}

export function toSelection({ hosts, keyIds, groups }: ChosenItems, defaultUsername: string): ImportSelection {
  return { hostIds: hosts.map(({ id }) => id), keyIds: [...keyIds], groups, defaultUsername };
}
