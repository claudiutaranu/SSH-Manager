import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

type IconButtonProps = { icon: LucideIcon; label: string; onClick: () => void; disabled?: boolean };

const ICON_SIZE = 16;

export function IconButton({ icon: Icon, label, onClick, disabled = false }: IconButtonProps): ReactNode {
  return (
    <button
      className="icon-button"
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon size={ICON_SIZE} aria-hidden />
    </button>
  );
}
