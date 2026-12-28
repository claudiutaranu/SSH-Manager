import type { HostSummary, Inventory } from '@shared/ipc-contract.js';

export function sampleHost(label: string, changes: Partial<HostSummary> = {}): HostSummary {
  return {
    id: crypto.randomUUID(),
    label,
    hostname: `${label}.example.com`,
    port: 22,
    username: 'deploy',
    icon: 'server',
    groupId: '',
    authentication: 'password',
    keyId: '',
    ...changes,
  };
}

export const GROUP_ID = '0b7c2f0e-6f5b-4a53-9d0e-3f1f5a0f7c11';

export const INVENTORY: Inventory = {
  hosts: [sampleHost('web-1', { groupId: GROUP_ID }), sampleHost('web-2', { groupId: GROUP_ID }), sampleHost('db')],
  groups: [{ id: GROUP_ID, label: 'Production' }],
  keys: [
    {
      id: crypto.randomUUID(),
      label: 'ops',
      type: 'ssh-ed25519',
      fingerprint: 'SHA256:abc',
      publicKey: 'ssh-ed25519 AAAA',
    },
  ],
};
