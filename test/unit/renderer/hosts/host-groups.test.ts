import { describe, expect, it } from 'vitest';

import { groupHosts } from '@renderer/hosts/host-groups.js';
import type { HostSummary, Inventory } from '@shared/ipc-contract.js';

function host(label: string, groupId = ''): HostSummary {
  const address = { hostname: `${label}.example.com`, port: 22, username: 'deploy' };
  return { id: label, label, icon: 'server', ...address, groupId, authentication: 'agent', keyId: '' };
}

const INVENTORY: Inventory = {
  keys: [],
  groups: [
    { id: 'g2', label: 'Testing' },
    { id: 'g1', label: 'Production' },
    { id: 'g3', label: 'Archive' },
  ],
  hosts: [host('web-10', 'g1'), host('web-2', 'g1'), host('demo', 'g2'), host('loose')],
};
const show = (search: string): [string, string[]][] =>
  groupHosts(INVENTORY, search).map(({ group, hosts }) => [group?.label ?? '-', hosts.map(({ label }) => label)]);

describe('groupHosts', () => {
  it('sorts groups and hosts like a person would, with empty groups and loose hosts', () => {
    expect(show('')).toEqual([
      ['Archive', []],
      ['Production', ['web-2', 'web-10']],
      ['Testing', ['demo']],
      ['-', ['loose']],
    ]);
  });

  it('finds hosts by name, address, user or group, and hides what does not match', () => {
    expect(show(' WEB-2 ')).toEqual([['Production', ['web-2']]]);
    expect(show('loose.example')).toEqual([['-', ['loose']]]);
    expect(show('testing')).toEqual([['Testing', ['demo']]]);
    expect(show('deploy')).toHaveLength(3);
    expect(show('nothing')).toEqual([]);
  });

  it('leaves out "no group" when every host is in one', () => {
    const hosts = [host('web-1', 'g1')];
    expect(groupHosts({ ...INVENTORY, hosts }, '').some(({ group }) => group === null)).toBe(false);
  });
});
