import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

type FieldProps = { label: string; icon?: LucideIcon; error?: string | undefined; hint?: string; children: ReactNode };

const ICON_SIZE = 16;

export function Field({ label, icon: Icon, error, hint, children }: FieldProps): ReactNode {
  return (
    <label className="field">
      <span>{label}</span>
      <span className={Icon ? 'control with-icon' : 'control'}>
        {Icon && <Icon size={ICON_SIZE} aria-hidden />}
        {children}
      </span>
      {hint !== undefined && <small>{hint}</small>}
      {error !== undefined && <small className="error">{error}</small>}
    </label>
  );
}
