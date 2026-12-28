import { ArrowLeft, ArrowRight } from 'lucide-react';
import type { ReactNode } from 'react';

import type { FileEntry } from '@shared/ipc-contract.js';
import { canCopy } from './use-copying.js';

type CopyButtonProps = {
  target: 'computer' | 'server';
  selected: readonly FileEntry[];
  isBusy: boolean;
  onCopy: () => void;
};

const ICON_SIZE = 15;

export function CopyButton({ target, selected, isBusy, onCopy }: CopyButtonProps): ReactNode {
  return (
    <button
      type="button"
      className="copy-files"
      aria-label={`Copy to ${target}`}
      disabled={isBusy || !canCopy(selected)}
      title="You can also drag files and folders to the other side"
      onClick={onCopy}
    >
      {target === 'computer' && <ArrowLeft size={ICON_SIZE} aria-hidden />}
      <span>{`Copy to ${target}`}</span>
      {target === 'server' && <ArrowRight size={ICON_SIZE} aria-hidden />}
    </button>
  );
}
