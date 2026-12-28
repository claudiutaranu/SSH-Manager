import { useMutation } from '@tanstack/react-query';
import { Fingerprint, FolderInput, HardDrive, LockKeyhole, Share2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import { request } from '../api/api-client.js';
import { ImportSection } from '../import/import-section.js';
import { ShareSection } from '../share/share-section.js';
import { TouchIdSection } from './touch-id-section.js';
import { isUsable, NewPasswordFields, NO_PASSWORD } from '../ui/new-password-fields.js';
import { PasswordField } from '../ui/password-field.js';
import { Modal } from '../ui/modal.js';
import { ErrorMessage } from '../ui/error-message.js';

function PasswordSection({ onNewRecoveryKey }: { onNewRecoveryKey: (recoveryKey: string) => void }): ReactNode {
  const [currentPassword, setCurrentPassword] = useState('');
  const [created, setCreated] = useState(NO_PASSWORD);
  const changing = useMutation({
    mutationFn: () => request('vault:change-password', { currentPassword, newPassword: created.password }),
    onSuccess: ({ recoveryKey }) => {
      onNewRecoveryKey(recoveryKey);
    },
  });
  const canChange = currentPassword !== '' && isUsable(created) && !changing.isPending;

  return (
    <section>
      <h3>Master password</h3>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (canChange) changing.mutate();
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
        <NewPasswordFields label="New password" value={created} onChange={setCreated} />
        <p>You also get a new recovery key. Older backups keep the old password.</p>
        <ErrorMessage error={changing.error} />
        <button className="primary" type="submit" disabled={!canChange}>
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
