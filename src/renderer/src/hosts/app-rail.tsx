import { KeyRound, Lock, Settings, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import { useSessionStore } from '../sessions/session-store.js';

type RailButtonProps = { icon: LucideIcon; label: string; isCurrent?: boolean; onClick: () => void };

const ICON_SIZE = 19;

function RailButton({ icon: Icon, label, isCurrent = false, onClick }: RailButtonProps): ReactNode {
  return (
    <button type="button" aria-current={isCurrent} onClick={onClick}>
      <span className="group-tile">
        <Icon size={ICON_SIZE} aria-hidden />
      </span>
      <span className="group-name">{label}</span>
    </button>
  );
}

type AppRailProps = { onOpenSettings: () => void; onLock: () => void };

/** What belongs to the whole app, below the groups. */
export function AppRail({ onOpenSettings, onLock }: AppRailProps): ReactNode {
  const { page, openPage } = useSessionStore();
  return (
    <div className="rail app-rail">
      <RailButton
        icon={KeyRound}
        label="SSH keys"
        isCurrent={page === 'keys'}
        onClick={() => {
          openPage(page === 'keys' ? 'sessions' : 'keys');
        }}
      />
      <RailButton icon={Settings} label="Settings" onClick={onOpenSettings} />
      <RailButton icon={Lock} label="Lock" onClick={onLock} />
    </div>
  );
}
