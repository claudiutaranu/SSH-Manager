import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { FolderInput, HardDrive, KeyRound, LockKeyhole, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';

import { keyInputSchema, type KeyInput } from '../../shared/host-input.js';
import type { KeySummary } from '../../shared/ipc-contract.js';
import { request } from './api-client.js';
import { describeError } from './error-messages.js';
import { Field } from './field.js';
import { IconButton } from './icon-button.js';
import { Modal } from './modal.js';
import { useInventoryChange } from './use-inventory.js';

function KeysSection({ keys }: { keys: KeySummary[] }): ReactNode {
  const saving = useInventoryChange('inventory:save-key');
  const deleting = useInventoryChange('inventory:delete-key');
  const { register, handleSubmit, reset, formState: { errors } } = useForm<KeyInput>({
    resolver: zodResolver(keyInputSchema),
    defaultValues: { label: '', privateKey: '', passphrase: '' },
  });
  const failure = saving.error ?? deleting.error;

  return (
    <section>
      <h3>Chei SSH</h3>
      <p>Rămân criptate în vault. Le alegi apoi la fiecare host.</p>
      <ul className="keys">
        {keys.map(({ id, label }) => (
          <li key={id}><KeyRound size={ICON_SIZE} aria-hidden /><span>{label}</span><IconButton icon={Trash2} label={`Șterge ${label}`} onClick={() => { deleting.mutate({ id }); }} /></li>
        ))}
      </ul>
      <form onSubmit={(event) => void handleSubmit((input) => { saving.mutate(input, { onSuccess: () => { reset(); } }); })(event)}>
        <Field label="Numele cheii" error={errors.label?.message}><input {...register('label')} /></Field>
        <Field label="Cheia privată" error={errors.privateKey?.message}>
          <textarea {...register('privateKey')} rows={3} spellCheck={false} placeholder="-----BEGIN OPENSSH PRIVATE KEY-----" />
        </Field>
        <Field label="Passphrase (dacă are)"><input {...register('passphrase')} type="password" /></Field>
        {failure && <p className="error" role="alert">{describeError(failure)}</p>}
        <button className="primary" type="submit" disabled={saving.isPending}>Adaugă cheia</button>
      </form>
    </section>
  );
}

function ImportSection(): ReactNode {
  const importing = useInventoryChange('inventory:import');
  const report = importing.data;

  return (
    <section>
      <h3>Import din Termius</h3>
      <p>Alege folderul „clean” făcut cu termius-select.py. Hosturile deja salvate sunt sărite.</p>
      <button className="primary" type="button" disabled={importing.isPending} onClick={() => { importing.mutate(null); }}>Alege folderul</button>
      {importing.error && <p className="error" role="alert">{describeError(importing.error)}</p>}
      {report && <p role="status">{`Importate: ${report.imported}. Sărite: ${report.skipped.length === 0 ? 'niciunul' : report.skipped.join(', ')}.`}</p>}
    </section>
  );
}

function PasswordSection({ onNewRecoveryKey }: { onNewRecoveryKey: (recoveryKey: string) => void }): ReactNode {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const changing = useMutation({
    mutationFn: () => request('vault:change-password', { currentPassword, newPassword }),
    onSuccess: ({ recoveryKey }) => { onNewRecoveryKey(recoveryKey); },
  });

  return (
    <section>
      <h3>Parola master</h3>
      <form onSubmit={(event) => { event.preventDefault(); changing.mutate(); }}>
        <Field label="Parola actuală"><input type="password" value={currentPassword} onChange={(event) => { setCurrentPassword(event.target.value); }} /></Field>
        <Field label="Parola nouă" hint="Primești și un cod de recuperare nou. Backup-urile vechi rămân pe parola veche.">
          <input type="password" value={newPassword} onChange={(event) => { setNewPassword(event.target.value); }} />
        </Field>
        {changing.error && <p className="error" role="alert">{describeError(changing.error)}</p>}
        <button className="primary" type="submit" disabled={currentPassword === '' || newPassword === '' || changing.isPending}>Schimbă parola</button>
      </form>
    </section>
  );
}

function BackupSection(): ReactNode {
  return (
    <section>
      <h3>Backup</h3>
      <p>Fișierul e criptat. Copiază-l pe alt disc sau pe NAS: dacă moare SSD-ul, altă copie nu există.</p>
      <button type="button" onClick={() => void request('vault:reveal-file', null)}>Arată fișierul</button>
    </section>
  );
}

const SECTIONS = [
  { id: 'keys', label: 'Chei SSH', icon: KeyRound },
  { id: 'import', label: 'Import din Termius', icon: FolderInput },
  { id: 'password', label: 'Parola master', icon: LockKeyhole },
  { id: 'backup', label: 'Backup', icon: HardDrive },
] as const;
const ICON_SIZE = 16;

export type SettingsSection = (typeof SECTIONS)[number]['id'];

type SettingsModalProps = {
  keys: KeySummary[];
  initialSection: SettingsSection;
  onClose: () => void;
  onNewRecoveryKey: (recoveryKey: string) => void;
};

export function SettingsModal({ keys, initialSection, onClose, onNewRecoveryKey }: SettingsModalProps): ReactNode {
  const [current, setCurrent] = useState<SettingsSection>(initialSection);
  const contents: Record<SettingsSection, ReactNode> = {
    keys: <KeysSection keys={keys} />,
    import: <ImportSection />,
    password: <PasswordSection onNewRecoveryKey={onNewRecoveryKey} />,
    backup: <BackupSection />,
  };

  return (
    <Modal title="Setări" size="large" onClose={onClose}>
      <div className="settings">
        <nav>
          {SECTIONS.map(({ id, label, icon: Icon }) => (
            <button key={id} className="quiet" type="button" aria-current={current === id} onClick={() => { setCurrent(id); }}>
              <Icon size={ICON_SIZE} aria-hidden />{label}
            </button>
          ))}
        </nav>
        {contents[current]}
      </div>
    </Modal>
  );
}
