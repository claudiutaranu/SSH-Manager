import { Copy, KeyRound, Merge, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import type { Inventory, KeySummary } from '@shared/ipc-contract.js';
import { describeError } from '../app/error-messages.js';
import { IconButton } from '../ui/icon-button.js';
import { describeKeyType } from './key-type.js';
import { KeyForm } from './key-form.js';
import { Modal } from '../ui/modal.js';
import { NamePrompt } from '../ui/name-prompt.js';
import { useInventoryChange } from '../app/use-inventory.js';

const ICON_SIZE = 18;

function describeUse(hostLabels: string[]): string {
  if (hostLabels.length === 0) return 'Not used';
  return hostLabels.length === 1 ? `Used by ${hostLabels[0] ?? ''}` : `Used by ${hostLabels.length} hosts`;
}

type KeyCardProps = { summary: KeySummary; hostLabels: string[]; copies: string[]; onRename: () => void };

function KeyCard({ summary, hostLabels, copies, onRename }: KeyCardProps): ReactNode {
  const { id, label, type, fingerprint } = summary;
  const deleting = useInventoryChange('inventory:delete-key');
  const copying = useInventoryChange('inventory:copy-public-key');
  const merging = useInventoryChange('inventory:merge-key');
  const failure = deleting.error ?? copying.error ?? merging.error;

  return (
    <li className="key-card">
      <span className="key-tile">
        <KeyRound size={ICON_SIZE} aria-hidden />
      </span>
      <div>
        <strong title={label}>{label}</strong>
        <p>{describeKeyType(type)}</p>
      </div>
      <code title={fingerprint}>{fingerprint}</code>
      <p title={hostLabels.join(', ')}>{describeUse(hostLabels)}</p>
      {copies.length > 0 && (
        <div className="copies">
          <p title={copies.join(', ')}>
            {copies.length === 1 ? 'Identical to 1 other key' : `Identical to ${copies.length} other keys`}
          </p>
          <button
            type="button"
            onClick={() => {
              merging.mutate({ id });
            }}
          >
            <Merge size={ICON_SIZE - 3} aria-hidden />
            Keep only this one
          </button>
        </div>
      )}
      {failure && (
        <p className="error" role="alert">
          {describeError(failure)}
        </p>
      )}
      <div className="card-actions">
        <IconButton
          icon={Copy}
          label={copying.isSuccess ? 'Public key copied' : `Copy public key ${label}`}
          disabled={type === ''}
          onClick={() => {
            copying.mutate({ id });
          }}
        />
        <IconButton icon={Pencil} label={`Rename ${label}`} onClick={onRename} />
        <IconButton
          icon={Trash2}
          label={`Delete ${label}`}
          onClick={() => {
            deleting.mutate({ id });
          }}
        />
      </div>
    </li>
  );
}

export function KeysPage({ inventory: { keys, hosts } }: { inventory: Inventory }): ReactNode {
  const [prompt, setPrompt] = useState<KeySummary | 'new' | null>(null);
  const renaming = useInventoryChange('inventory:rename-key');
  const sorted = [...keys].sort((left, right) => left.label.localeCompare(right.label, 'en', { numeric: true }));
  const closePrompt = (): void => {
    setPrompt(null);
  };

  const hostsUsing = (keyId: string): string[] =>
    hosts.filter((host) => host.authentication === 'key' && host.keyId === keyId).map(({ label }) => label);
  const copiesOf = ({ id, fingerprint }: KeySummary): string[] =>
    keys
      .filter((key) => key.id !== id && fingerprint !== '' && key.fingerprint === fingerprint)
      .map(({ label }) => label);

  return (
    <div className="keys-page">
      <header>
        <h1>SSH keys</h1>
        <button
          className="primary"
          type="button"
          onClick={() => {
            setPrompt('new');
          }}
        >
          <Plus size={ICON_SIZE} aria-hidden />
          New key
        </button>
      </header>
      {keys.length === 0 && <p>No keys yet. They stay encrypted in the vault, and you choose one for each host.</p>}
      <ul>
        {sorted.map((key) => (
          <KeyCard
            key={key.id}
            summary={key}
            hostLabels={hostsUsing(key.id)}
            copies={copiesOf(key)}
            onRename={() => {
              setPrompt(key);
            }}
          />
        ))}
      </ul>
      {prompt === 'new' && (
        <Modal title="New key" onClose={closePrompt}>
          <KeyForm onSaved={closePrompt} />
        </Modal>
      )}
      {prompt !== null && prompt !== 'new' && (
        <NamePrompt
          title="Rename key"
          initialName={prompt.label}
          error={renaming.error ? describeError(renaming.error) : undefined}
          onSubmit={(label) => {
            renaming.mutate({ id: prompt.id, label }, { onSuccess: closePrompt });
          }}
          onClose={closePrompt}
        />
      )}
    </div>
  );
}
