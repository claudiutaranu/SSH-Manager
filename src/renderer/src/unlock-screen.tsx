import { useMutation } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';

import { request } from './api-client.js';
import { describeError } from './error-messages.js';
import { Field } from './field.js';

const MIN_PASSWORD_LENGTH = 12;

type Mode = 'create' | 'unlock' | 'recover';
type UnlockScreenProps = { vaultExists: boolean; onUnlocked: (recoveryKey: string | null) => void };
type Credentials = { mode: Mode; password: string; recoveryKey: string };

const TEXTS: Record<Mode, { title: string; description: string; action: string }> = {
  create: {
    title: 'Creează vault-ul',
    description: 'Hosturile, parolele și cheile rămân criptate pe acest calculator. Fără cont, fără server.',
    action: 'Creează',
  },
  unlock: { title: 'Bine ai revenit', description: 'Scrie parola master ca să deblochezi vault-ul.', action: 'Deblochează' },
  recover: { title: 'Recuperează accesul', description: 'Setezi o parolă nouă și primești alt cod de recuperare.', action: 'Recuperează' },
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
  const isTooShort = setsPassword && password.length < MIN_PASSWORD_LENGTH;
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
        <Field label="Cod de recuperare">
          <input value={recoveryKey} onChange={(event) => { setRecoveryKey(event.target.value); }} spellCheck={false} autoFocus />
        </Field>
      )}
      <Field label={setsPassword ? 'Parolă master nouă' : 'Parolă master'} {...(setsPassword && { hint: 'Minim 12 caractere. Câteva cuvinte la întâmplare sunt cea mai bună alegere.' })}>
        <input key={mode} type="password" value={password} onChange={(event) => { setPassword(event.target.value); }} autoFocus={mode !== 'recover'} />
      </Field>
      {setsPassword && (
        <Field label="Repetă parola" error={repeated !== '' && isDifferent ? 'Parolele nu sunt la fel.' : undefined}>
          <input type="password" value={repeated} onChange={(event) => { setRepeated(event.target.value); }} />
        </Field>
      )}
      {opening.error && <p className="error" role="alert">{describeError(opening.error)}</p>}
      <button className="primary" type="submit" disabled={!canSubmit}>{opening.isPending ? 'Un moment…' : text.action}</button>
      {mode === 'unlock' && <button className="link" type="button" onClick={() => { switchMode('recover'); }}>Am uitat parola</button>}
      {mode === 'recover' && <button className="link" type="button" onClick={() => { switchMode('unlock'); }}>Înapoi</button>}
    </form>
  );
}
