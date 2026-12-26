import type { GroupSummary, HostSummary, Inventory } from '@shared/ipc-contract.js';

/** Null stands for the hosts that are in no group. */
export type HostGroup = { group: GroupSummary | null; hosts: HostSummary[] };

const byLabel = (left: { label: string }, right: { label: string }): number =>
  left.label.localeCompare(right.label, 'en', { numeric: true });

function matches(host: HostSummary, groupLabel: string, search: string): boolean {
  return [host.label, host.hostname, host.username, groupLabel].some((text) => text.toLowerCase().includes(search));
}

/** Empty groups are listed too, so hosts can be dropped into them, except while searching. */
export function groupHosts({ hosts, groups }: Inventory, searchText: string): HostGroup[] {
  const search = searchText.trim().toLowerCase();
  const sortedGroups: (GroupSummary | null)[] = [...groups].sort(byLabel);
  return [...sortedGroups, null]
    .map((group) => ({
      group,
      hosts: hosts
        .filter((host) => host.groupId === (group?.id ?? '') && matches(host, group?.label ?? '', search))
        .sort(byLabel),
    }))
    .filter((entry) => entry.hosts.length > 0 || (entry.group !== null && search === ''));
}
