import { useMutation } from '@tanstack/react-query';
import { Fingerprint, FolderInput, HardDrive, LockKeyhole, Share2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import { request } from '../app/api-client.js';
import { describeError } from '../app/error-messages.js';
import { ImportSection } from '../import/import-section.js';
import { ShareSection } from '../share/share-section.js';
import { TouchIdSection } from './touch-id-section.js';
import { PasswordField } from '../ui/password-field.js';
import { Modal } from '../ui/modal.js';

function PasswordSection({ onNewRecoveryKey }: { onNewRecoveryKey: (recoveryKey: string) => void }): ReactNode {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const changing = useMutation({
    mutationFn: () => request('vault:change-password', { currentPassword, newPassword }),
    onSuccess: ({ recoveryKey }) => {
      onNewRecoveryKey(recoveryKey);
    },
  });

  return (
    <section>
      <h3>Master password</h3>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          changing.mutate();
        }}
      >
        <PasswordField label="Current password">
          {(type) => (
            <input
              type={type}
              spellCheck={false}
              value={currentPassword}
              onChange={(event) => {
                setCurrentPassword(event.target.value);
              }}
            />
          )}
        </PasswordField>
        <PasswordField
          label="New password"
          hint="You also get a new recovery key. Older backups keep the old password."
        >
          {(type) => (
            <input
              type={type}
              spellCheck={false}
              value={newPassword}
              onChange={(event) => {
                setNewPassword(event.target.value);
              }}
            />
          )}
        </PasswordField>
        {changing.error && (
          <p className="error" role="alert">
            {describeError(changing.error)}
          </p>
        )}
        <button
          className="primary"
          type="submit"
          disabled={currentPassword === '' || newPassword === '' || changing.isPending}
        >
          Change password
        </button>
      </form>
    </section>
  );
}

function BackupSection(): ReactNode {
  return (
    <section>
      <h3>Backup</h3>
      <p>The file is encrypted. Copy it to another disk or a NAS: if this disk fails, there is no other copy.</p>
      <button type="button" onClick={() => void request('vault:reveal-file', null)}>
        Show file
      </button>
    </section>
  );
}

const SECTIONS = [
  { id: 'import', label: 'Import from Termius', icon: FolderInput },
  { id: 'share', label: 'Share with colleagues', icon: Share2 },
  { id: 'password', label: 'Master password', icon: LockKeyhole },
  { id: 'touch-id', label: 'Touch ID', icon: Fingerprint },
  { id: 'backup', label: 'Backup', icon: HardDrive },
] as const;
const ICON_SIZE = 16;

export type SettingsSection = (typeof SECTIONS)[number]['id'];

type SettingsModalProps = {
  initialSection: SettingsSection;
  onClose: () => void;
  onNewRecoveryKey: (recoveryKey: string) => void;
};

export function SettingsModal({ initialSection, onClose, onNewRecoveryKey }: SettingsModalProps): ReactNode {
  const [current, setCurrent] = useState<SettingsSection>(initialSection);
  const contents: Record<SettingsSection, ReactNode> = {
    import: <ImportSection />,
    share: <ShareSection />,
    'touch-id': <TouchIdSection />,
    password: <PasswordSection onNewRecoveryKey={onNewRecoveryKey} />,
    backup: <BackupSection />,
  };

  return (
    <Modal title="Settings" size="large" onClose={onClose}>
      <div className="settings">
        <nav>
          {SECTIONS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              className="quiet"
              type="button"
              aria-current={current === id}
              onClick={() => {
                setCurrent(id);
              }}
            >
              <Icon size={ICON_SIZE} aria-hidden />
              {label}
            </button>
          ))}
        </nav>
        {contents[current]}
      </div>
    </Modal>
  );
}
