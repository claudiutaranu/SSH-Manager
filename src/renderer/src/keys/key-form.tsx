import { zodResolver } from '@hookform/resolvers/zod';
import { KeyRound } from 'lucide-react';
import type { ReactNode } from 'react';
import { useForm } from 'react-hook-form';

import { keyInputSchema, type KeyInput } from '@shared/host-input.js';
import { Field } from '../ui/field.js';
import { PasswordField } from '../ui/password-field.js';
import { useInventoryChange } from '../api/use-inventory.js';
import { ErrorMessage } from '../ui/error-message.js';

export function KeyForm({ onSaved }: { onSaved?: (keyId: string) => void }): ReactNode {
  const saving = useInventoryChange('inventory:save-key');
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<KeyInput>({
    resolver: zodResolver(keyInputSchema),
    defaultValues: { label: '', privateKey: '', passphrase: '' },
  });

  const save = (input: KeyInput): void => {
    saving.mutate(input, {
      onSuccess: ({ id }) => {
        reset();
        onSaved?.(id);
      },
    });
  };

  return (
    <form onSubmit={(event) => void handleSubmit(save)(event)}>
      <Field label="Key name" icon={KeyRound} error={errors.label?.message}>
        <input {...register('label')} />
      </Field>
      <Field label="Private key" error={errors.privateKey?.message}>
        <textarea
          {...register('privateKey')}
          rows={4}
          spellCheck={false}
          placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
        />
      </Field>
      <PasswordField label="Passphrase (if it has one)">
        {(type) => <input {...register('passphrase')} type={type} spellCheck={false} />}
      </PasswordField>
      <ErrorMessage error={saving.error} />
      <button className="primary" type="submit" disabled={saving.isPending}>
        Add key
      </button>
    </form>
  );
}
