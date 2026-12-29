import { networkInterfaces, type NetworkInterfaceInfo } from 'node:os';

const CHECK_INTERVAL_MS = 2000;
/**
 * Networks that exist only inside of this computer, such as those of a VPN, Docker or virtual machines.
 * They stay when the Wi-Fi is turned off, and lead nowhere without it. Windows gives such names freely,
 * also to real networks, so nothing is left out there.
 */
const INNER_NETWORKS: Partial<Record<NodeJS.Platform, RegExp>> = {
  darwin: /^(?:utun|ipsec|vmnet|vnic|vmenet|bridge1\d\d|awdl|llw|anpi|ap\d)/,
  linux: /^(?:docker|br-|veth|virbr|vmnet|vboxnet|tun|tap|wg|tailscale)/,
};
/** Such an address is made up by the computer itself when no network gives it one. */
const SELF_ASSIGNED = /^(?:169\.254\.|fe80:)/i;

type Interfaces = NodeJS.Dict<Pick<NetworkInterfaceInfo, 'address' | 'internal'>[]>;

export function hasNetwork(interfaces: Interfaces, platform: NodeJS.Platform): boolean {
  const inner = INNER_NETWORKS[platform];
  return Object.entries(interfaces).some(
    ([name, addresses = []]) =>
      inner?.test(name) !== true &&
      addresses.some(({ address, internal }) => !internal && !SELF_ASSIGNED.test(address)),
  );
}

/** Tells it again and again, so a page that was just opened knows it too. Nothing is contacted to find out. */
export function watchNetwork(tell: (hasNetwork: boolean) => void): () => void {
  const timer = setInterval(() => {
    tell(hasNetwork(networkInterfaces(), process.platform));
  }, CHECK_INTERVAL_MS);
  return () => {
    clearInterval(timer);
  };
}
