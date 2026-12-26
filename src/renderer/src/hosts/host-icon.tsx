import {
  Box,
  Cloud,
  CodeXml,
  Database,
  Globe,
  HardDrive,
  Mail,
  Network,
  Server,
  ShoppingCart,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';

import { HOST_ICONS, type HostIcon } from '@shared/host-icons.js';

const ICONS: Record<HostIcon, { icon: LucideIcon; label: string }> = {
  server: { icon: Server, label: 'Server' },
  database: { icon: Database, label: 'Database' },
  web: { icon: Globe, label: 'Website' },
  shop: { icon: ShoppingCart, label: 'Shop' },
  mail: { icon: Mail, label: 'Mail' },
  storage: { icon: HardDrive, label: 'Storage' },
  container: { icon: Box, label: 'Container' },
  code: { icon: CodeXml, label: 'Development' },
  cloud: { icon: Cloud, label: 'Cloud' },
  network: { icon: Network, label: 'Network' },
};
const ICON_SIZE = 17;
const DEFAULT_ICON: HostIcon = 'server';

export type HostStatus = 'offline' | 'connecting' | 'online';

/** Shown only for hosts given an icon of their own: the same default icon on every row would say nothing. */
export function HostSymbol({ icon }: { icon: HostIcon }): ReactNode {
  if (icon === DEFAULT_ICON) return null;
  const { icon: Icon } = ICONS[icon];
  return <Icon size={ICON_SIZE} aria-hidden />;
}

type HostIconPickerProps = { value: HostIcon; onChange: (icon: HostIcon) => void };

export function HostIconPicker({ value, onChange }: HostIconPickerProps): ReactNode {
  return (
    <fieldset className="icon-picker">
      <legend>Icon</legend>
      {HOST_ICONS.map((name) => {
        const { icon: Icon, label } = ICONS[name];
        return (
          <label key={name} title={label}>
            <input
              type="radio"
              name="host-icon"
              aria-label={label}
              checked={value === name}
              onChange={() => {
                onChange(name);
              }}
            />
            <Icon size={ICON_SIZE} aria-hidden />
          </label>
        );
      })}
    </fieldset>
  );
}
