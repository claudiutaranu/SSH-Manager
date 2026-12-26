import { useMutation } from '@tanstack/react-query';
import { KeyRound } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import { isPasswordLongEnough, MIN_PASSWORD_LENGTH } from '@shared/password-policy.js';

import { request } from '../app/api-client.js';
import { describeError } from '../app/error-messages.js';
import { Field } from '../ui/field.js';
import { TouchIdButton } from './touch-id-button.js';
import { PasswordField } from '../ui/password-field.js';

type Mode = 'create' | 'unlock' | 'recover';
type UnlockScreenProps = { vaultExists: boolean; onUnlocked: (recoveryKey: string | null) => Promise<void> };
type Credentials = { mode: Mode; password: string; recoveryKey: string };

const TEXTS: Record<Mode, { title: string; description: string; action: string; pending: string }> = {
  create: {
    title: 'Create your vault',
    description: 'Your hosts, passwords and keys stay encrypted on this computer. No account, no server.',
    action: 'Create vault',
    pending: 'Creating…',
  },
  unlock: {
    title: 'Welcome back',
    description: 'Enter your master password to unlock the vault.',
    action: 'Unlock',
    pending: 'Unlocking…',
  },
  recover: {
    title: 'Recover access',
    description: 'You set a new password and get a new recovery key.',
    action: 'Recover',
    pending: 'Recovering…',
  },
};

async function openVault({ mode, password, recoveryKey }: Credentials): Promise<string | null> {
  if (mode === 'create') return (await request('vault:create', { password })).recoveryKey;
  if (mode === 'recover') return (await request('vault:recover', { recoveryKey, password })).recoveryKey;
  await request('vault:unlock', { password });
  return null;
}

export function UnlockScreen({ vaultExists, onUnlocked }: UnlockScreenProps): ReactNode {
  const [mode, setMode] = useState<Mode>(vaultExists ? 'unlock' : 'create');
  const [password, setPassword] = useState('');
  const [repeated, setRepeated] = useState('');
  const [recoveryKey, setRecoveryKey] = useState('');
  const opening = useMutation({ mutationFn: openVault, onSuccess: onUnlocked });

  const setsPassword = mode !== 'unlock';
  const isTooShort = setsPassword && !isPasswordLongEnough(password);
  const isDifferent = setsPassword && repeated !== password;
  const canSubmit = password !== '' && !isTooShort && !isDifferent && !opening.isPending;
  const text = TEXTS[mode];

  const switchMode = (next: Mode): void => {
    opening.reset();
    setPassword('');
    setRepeated('');
    setMode(next);
  };

  return (
    <form
      className="gate-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSubmit) opening.mutate({ mode, password, recoveryKey });
      }}
    >
      <h1>{text.title}</h1>
      <p>{text.description}</p>
      {mode === 'recover' && (
        <Field label="Recovery key" icon={KeyRound}>
          <input
            value={recoveryKey}
            onChange={(event) => {
              setRecoveryKey(event.target.value);
            }}
            spellCheck={false}
            autoFocus
          />
        </Field>
      )}
      <PasswordField
        key={mode}
        label={setsPassword ? 'New master password' : 'Master password'}
        {...(setsPassword && { hint: `At least ${MIN_PASSWORD_LENGTH} characters. A few random words work best.` })}
      >
        {(type) => (
          <input
            type={type}
            spellCheck={false}
            value={password}
            onChange={(event) => {
              setPassword(event.target.value);
            }}
            autoFocus={mode !== 'recover'}
          />
        )}
      </PasswordField>
      {setsPassword && (
        <PasswordField
          label="Repeat password"
          error={repeated !== '' && isDifferent ? 'The passwords do not match.' : undefined}
        >
          {(type) => (
            <input
              type={type}
              spellCheck={false}
              value={repeated}
              onChange={(event) => {
                setRepeated(event.target.value);
              }}
            />
          )}
        </PasswordField>
      )}
      {opening.error && (
        <p className="error" role="alert">
          {describeError(opening.error)}
        </p>
      )}
      <button className="primary" type="submit" disabled={!canSubmit}>
        {opening.isPending && <span className="spinner" aria-hidden />}
        {opening.isPending ? text.pending : text.action}
      </button>
      {mode === 'unlock' && <TouchIdButton onUnlocked={() => onUnlocked(null)} />}
      {mode === 'unlock' && (
        <button
          className="link"
          type="button"
          onClick={() => {
            switchMode('recover');
          }}
        >
          Forgot password
        </button>
      )}
      {mode === 'recover' && (
        <button
          className="link"
          type="button"
          onClick={() => {
            switchMode('unlock');
          }}
        >
          Back
        </button>
      )}
    </form>
  );
}
