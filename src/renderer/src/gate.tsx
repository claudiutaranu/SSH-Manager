import type { ReactNode } from 'react';

/** Full-window screen shown before the vault is open, with the Verdon rings behind it. */
export function Gate({ children }: { children: ReactNode }): ReactNode {
  return (
    <div className="gate">
      <svg className="rings" viewBox="0 0 1280 800" preserveAspectRatio="xMaxYMid slice" aria-hidden>
        <circle cx="1190" cy="690" r="330" stroke="#00E600" strokeWidth="54" />
        <circle cx="1190" cy="690" r="470" stroke="#006B3C" strokeWidth="2" />
        <circle cx="1190" cy="690" r="610" stroke="#006B3C" strokeWidth="1" />
      </svg>
      {children}
    </div>
  );
}
