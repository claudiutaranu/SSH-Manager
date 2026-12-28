import { useMutation } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useController, type Control } from 'react-hook-form';

import type { HostInput } from '@shared/host-input.js';
import { request } from '../api/api-client.js';
import { describeError } from '../helpers/error-messages.js';
import { useWhenLocked } from '../helpers/use-when-locked.js';
import { PasswordField } from '../ui/password-field.js';

type HostPasswordFieldProps = {
  control: Control<HostInput>;
  /** The host whose password is already in the vault, or null when there is none. */
  savedHostId: string | null;
};

export function HostPasswordField({ control, savedHostId }: HostPasswordFieldProps): ReactNode {
  const { field, fieldState } = useController({ control, name: 'password' });
  const { onChange } = field;
  const revealing = useMutation({ mutationFn: (id: string) => request('inventory:reveal-password', { id }) });
  const failure = revealing.error ? describeError(revealing.error) : undefined;

  useWhenLocked(() => {
    onChange('');
  });

  /** The saved password is fetched only now, and only if nothing new was typed. */
  const showSaved = async (id: string): Promise<boolean> => {
    if (field.value !== '') return true;
    try {
      const saved = await revealing.mutateAsync(id);
      if (saved) onChange(saved.password);
      return saved !== null;
    } catch {
      // The field shows the reason, taken from the mutation.
      return false;
    }
  };

  return (
    <PasswordField
      label="Password"
      error={fieldState.error?.message ?? failure}
      {...(savedHostId !== null && {
        hint: 'Leave empty to keep the saved password.',
        onShow: () => showSaved(savedHostId),
      })}
    >
      {(type) => <input {...field} type={type} spellCheck={false} autoComplete="off" />}
    </PasswordField>
  );
}
