import { zodResolver } from '@hookform/resolvers/zod';
import type { ReactNode } from 'react';
import { useForm, useWatch } from 'react-hook-form';

import { hostInputSchema, type HostInput } from '../../shared/host-input.js';
import type { HostSummary, Inventory } from '../../shared/ipc-contract.js';
import { describeError } from './error-messages.js';
import { Field } from './field.js';
import { Modal } from './modal.js';
import { useInventoryChange } from './use-inventory.js';

const DEFAULT_PORT = 22;

type HostFormProps = { host: HostSummary | null; inventory: Inventory; onClose: () => void };

function toInput(host: HostSummary | null): HostInput {
  const empty: HostInput = {
    id: null, label: '', hostname: '', port: DEFAULT_PORT, username: '', folder: '', authentication: 'password', password: '', keyId: '',
  };
  return { ...empty, ...host };
}

export function HostForm({ host, inventory, onClose }: HostFormProps): ReactNode {
  const saving = useInventoryChange('inventory:save-host');
  const deleting = useInventoryChange('inventory:delete-host');
  const { register, handleSubmit, control, formState: { errors } } = useForm<HostInput>({
    resolver: zodResolver(hostInputSchema),
    defaultValues: toInput(host),
  });
  const authentication = useWatch({ control, name: 'authentication' });
  const failure = saving.error ?? deleting.error;
  const folders = [...new Set(inventory.hosts.map(({ folder }) => folder).filter(Boolean))];
  const hasSavedPassword = host?.authentication === 'password';

  return (
    <Modal title={host ? 'Editează hostul' : 'Host nou'} onClose={onClose}>
      <form onSubmit={(event) => void handleSubmit((input) => { saving.mutate(input, { onSuccess: onClose }); })(event)}>
        <Field label="Nume" error={errors.label?.message}><input {...register('label')} autoFocus /></Field>
        <div className="row">
          <Field label="Adresă (IP sau domeniu)" error={errors.hostname?.message}><input {...register('hostname')} spellCheck={false} /></Field>
          <Field label="Port" error={errors.port?.message}><input {...register('port', { valueAsNumber: true })} type="number" /></Field>
        </div>
        <Field label="User" error={errors.username?.message}><input {...register('username')} spellCheck={false} /></Field>
        <Field label="Folder (opțional)" error={errors.folder?.message}><input {...register('folder')} list="folders" /></Field>
        <datalist id="folders">{folders.map((folder) => <option key={folder} value={folder} />)}</datalist>
        <Field label="Autentificare">
          <select {...register('authentication')}>
            <option value="password">Parolă</option>
            <option value="key">Cheie din vault</option>
            <option value="agent">SSH agent (Bitwarden etc.)</option>
          </select>
        </Field>
        {authentication === 'password' && (
          <Field label="Parolă" error={errors.password?.message} {...(hasSavedPassword && { hint: 'Lasă gol ca să păstrezi parola salvată.' })}>
            <input {...register('password')} type="password" />
          </Field>
        )}
        {authentication === 'key' && (
          <Field label="Cheie" error={errors.keyId?.message} {...(inventory.keys.length === 0 && { hint: 'Adaugă întâi o cheie din Setări.' })}>
            <select {...register('keyId')}>
              <option value="">Alege…</option>
              {inventory.keys.map((key) => <option key={key.id} value={key.id}>{key.label}</option>)}
            </select>
          </Field>
        )}
        {failure && <p className="error" role="alert">{describeError(failure)}</p>}
        <div className="actions">
          {host && <button className="danger" type="button" onClick={() => { deleting.mutate({ id: host.id }, { onSuccess: onClose }); }}>Șterge hostul</button>}
          <button type="button" onClick={onClose}>Renunță</button>
          <button className="primary" type="submit" disabled={saving.isPending}>Salvează</button>
        </div>
      </form>
    </Modal>
  );
}
