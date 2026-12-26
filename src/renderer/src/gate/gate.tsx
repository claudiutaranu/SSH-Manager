import type { ReactNode } from 'react';

import { Credit } from '../ui/credit.js';

import owl from '../assets/owl.webp';

/** Full-window screen shown before the vault is open: the Verdon rings leave the corner, the owl stands in front. */
export function Gate({ children }: { children: ReactNode }): ReactNode {
  return (
    <div className="gate">
      <svg className="rings" viewBox="0 0 1280 800" preserveAspectRatio="xMaxYMax slice" aria-hidden>
        <circle cx="1230" cy="770" r="400" stroke="#00E600" strokeWidth="46" />
        <circle cx="1230" cy="770" r="446" stroke="#006B3C" strokeWidth="4" />
        <circle cx="1230" cy="770" r="470" stroke="#006B3C" strokeWidth="2" />
      </svg>
      <div className="titlebar" />
      <div className="gate-content">{children}</div>
      <img className="owl" src={owl} alt="" draggable={false} />
      <Credit />
    </div>
  );
}
