import type { ReactNode } from 'react';

import type { DatabaseCell } from '@shared/database.js';
import { Modal } from '../ui/modal.js';
import { spreadJson } from './spread-json.js';

type CellViewerProps = {
  title: string;
  value: DatabaseCell;
  /** Such as why it cannot be changed. */
  note?: string;
  onClose: () => void;
};

/** All of one value, however long it is. */
export function CellViewer({ title, value, note, onClose }: CellViewerProps): ReactNode {
  return (
    <Modal title={title} size="large" onClose={onClose}>
      {note !== undefined && <p className="cell-note">{note}</p>}
      <pre className="cell-value">{value === null ? <em>NULL</em> : spreadJson(value)}</pre>
    </Modal>
  );
}
