import { describe, expect, it } from 'vitest';

import { hasNetwork } from '@main/app/network-status.js';

const at = (...addresses: string[]) => addresses.map((address) => ({ address, internal: false }));
const LOOPBACK = [{ address: '127.0.0.1', internal: true }];
/** What a Mac still has after its Wi-Fi was turned off. */
const WITHOUT_WIFI = {
  lo0: LOOPBACK,
  utun4: at('10.8.0.2', 'fe80::1'),
  bridge100: at('192.168.64.1'),
  vmenet0: at('192.168.65.1'),
  awdl0: at('fe80::2'),
};

describe('hasNetwork', () => {
  it('does not count a VPN, Docker or virtual machines of a Mac', () => {
    expect(hasNetwork(WITHOUT_WIFI, 'darwin')).toBe(false);
    expect(hasNetwork({ ...WITHOUT_WIFI, en0: at('192.168.1.20') }, 'darwin')).toBe(true);
  });

  it('does not count them on Linux either', () => {
    const inner = { lo: LOOPBACK, docker0: at('172.17.0.1'), 'br-1a2b': at('172.18.0.1'), tun0: at('10.8.0.2') };

    expect(hasNetwork(inner, 'linux')).toBe(false);
    expect(hasNetwork({ ...inner, br0: at('192.168.1.20') }, 'linux')).toBe(true);
  });

  it.each(['en7', 'bridge0', 'ppp0'])('counts %s, which can be the only way out of a Mac', (name) => {
    expect(hasNetwork({ ...WITHOUT_WIFI, [name]: at('172.20.10.2') }, 'darwin')).toBe(true);
  });

  it('needs an address that a network gave, of either kind', () => {
    expect(hasNetwork({ en0: at('169.254.10.1', 'fe80::3') }, 'darwin')).toBe(false);
    expect(hasNetwork({ en0: at('2001:db8::1') }, 'darwin')).toBe(true);
    expect(hasNetwork({}, 'darwin')).toBe(false);
  });

  it('leaves nothing out on Windows, where real networks can have such names', () => {
    expect(hasNetwork({ 'vEthernet (External)': at('192.168.1.20') }, 'win32')).toBe(true);
  });
});
