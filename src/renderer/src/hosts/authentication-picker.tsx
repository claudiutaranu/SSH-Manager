import { Fingerprint, KeyRound, LockKeyhole, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import type { HostInput } from '@shared/host-input.js';

type Authentication = HostInput['authentication'];

const OPTIONS: readonly { value: Authentication; label: string; hint: string; icon: LucideIcon }[] = [
  { value: 'password', label: 'Password', hint: 'Saved encrypted in the vault.', icon: LockKeyhole },
  { value: 'key', label: 'SSH key', hint: 'Uses a key saved in the vault.', icon: KeyRound },
  {
    value: 'agent',
    label: 'SSH agent',
    hint: 'Uses the agent running on this computer, such as the one in Bitwarden.',
    icon: Fingerprint,
  },
];
const ICON_SIZE = 16;

type AuthenticationPickerProps = { value: Authentication; onChange: (value: Authentication) => void };

export function AuthenticationPicker({ value, onChange }: AuthenticationPickerProps): ReactNode {
  return (
    <fieldset className="segments">
      <legend>Authentication</legend>
      <div>
        {OPTIONS.map(({ value: option, label, icon: Icon }) => (
          <label key={option}>
            <input
              type="radio"
              name="authentication"
              checked={value === option}
              onChange={() => {
                onChange(option);
              }}
            />
            <Icon size={ICON_SIZE} aria-hidden />
            {label}
          </label>
        ))}
      </div>
      <small>{OPTIONS.find((option) => option.value === value)?.hint}</small>
    </fieldset>
  );
}
