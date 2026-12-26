import { useMutation } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';

import { isPasswordLongEnough, MIN_PASSWORD_LENGTH } from '@shared/password-policy.js';
import { request } from '../app/api-client.js';
import { describeError } from '../app/error-messages.js';
import { useInventory } from '../app/use-inventory.js';
import { useImport } from '../import/use-import.js';
import { PasswordField } from '../ui/password-field.js';
import { SelectRow } from '../ui/select-row.js';
import { HostPicker } from './host-picker.js';

type PasswordInputProps = { label: string; hint?: string; value: string; onChange: (value: string) => void };

function PasswordInput({ value, onChange, ...field }: PasswordInputProps): ReactNode {
  return (
    <PasswordField {...field}>
      {(type) => (
        <input
          type={type}
          spellCheck={false}
          value={value}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
      )}
    </PasswordField>
  );
}

function SendForm(): ReactNode {
  const inventory = useInventory();
  const [hostIds, setHostIds] = useState<ReadonlySet<string>>(new Set());
  const [includesSecrets, setIncludesSecrets] = useState(false);
  const [password, setPassword] = useState('');
  const saving = useMutation({
    mutationFn: () => request('share:save', { hostIds: [...hostIds], includesSecrets, password }),
    onSuccess: ({ isSaved }) => {
      if (isSaved) setPassword('');
    },
  });
  const canSave = hostIds.size > 0 && isPasswordLongEnough(password) && !saving.isPending;

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (canSave) saving.mutate();
      }}
    >
      <HostPicker inventory={inventory} hostIds={hostIds} onChange={setHostIds} />
      <SelectRow
        label="Include passwords and keys"
        note={
          includesSecrets
            ? 'Whoever has the file and its password can log in to these servers.'
            : 'Your colleagues get the addresses and use their own password or key.'
        }
        isChecked={includesSecrets}
        onChange={setIncludesSecrets}
      />
      <PasswordInput
        label="Password for this file"
        hint={`At least ${MIN_PASSWORD_LENGTH} characters. Tell it to them another way than the file.`}
        value={password}
        onChange={setPassword}
      />
      {saving.error && (
        <p className="error" role="alert">
          {describeError(saving.error)}
        </p>
      )}
      {saving.data?.isSaved === true && <p role="status">Saved. You can now send the file.</p>}
      <button className="primary" type="submit" disabled={!canSave}>
        {saving.isPending ? 'Encrypting…' : 'Save file'}
      </button>
    </form>
  );
}

function ReceiveForm(): ReactNode {
  const [fileName, setFileName] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const { start, isReading, result } = useImport<string>(
    (typed) => request('share:open', { password: typed }),
    'The file is no longer needed.',
  );
  const choosing = useMutation({
    mutationFn: () => request('share:choose', null),
    onSuccess: (chosen) => {
      setFileName(chosen?.name ?? null);
      setPassword('');
    },
  });

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (password !== '' && !isReading) start(password);
      }}
    >
      <button
        type="button"
        onClick={() => {
          choosing.mutate();
        }}
      >
        {fileName ?? 'Choose file'}
      </button>
      {fileName !== null && (
        <>
          <PasswordInput label="Password of the file" value={password} onChange={setPassword} />
          <button className="primary" type="submit" disabled={password === '' || isReading}>
            {isReading ? 'Opening…' : 'Open'}
          </button>
        </>
      )}
      {result}
    </form>
  );
}

export function ShareSection(): ReactNode {
  return (
    <section>
      <h3>Send servers to a colleague</h3>
      <p>Saves the servers you choose to an encrypted file.</p>
      <SendForm />
      <h3>Open a file from a colleague</h3>
      <p>You see what is inside before anything is added.</p>
      <ReceiveForm />
    </section>
  );
}
