import type { ReactNode } from 'react';

type FieldProps = { label: string; error?: string | undefined; hint?: string; children: ReactNode };

export function Field({ label, error, hint, children }: FieldProps): ReactNode {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint !== undefined && <small>{hint}</small>}
      {error !== undefined && <small className="error">{error}</small>}
    </label>
  );
}
