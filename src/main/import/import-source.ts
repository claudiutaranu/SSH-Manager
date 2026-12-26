import type { HostIcon } from '@shared/host-icons.js';
import type { PublicPart } from '../inventory/key-catalog.js';

export type ExportedHost = {
  id: string;
  label: string;
  hostname: string;
  port: number;
  username: string;
  password: string;
  group: string;
  /** Null when the host uses no key. */
  keyId: string | null;
  hasProxy: boolean;
  /** Missing when the source has no icons of ours. */
  icon?: HostIcon;
};

export type ExportedKey = PublicPart & { id: string; label: string; privateKey: string; passphrase: string | null };

/** Hosts and keys from somewhere else, with their secrets, before the user chooses among them. */
export type ImportSource = { hosts: ExportedHost[]; keys: ExportedKey[] };
