import type { ReactNode } from 'react';

import { Modal } from './modal.js';

type ConfirmDialogProps = {
  title: string;
  text: string;
  /** Names what happens, so the button is clear without the text. */
  action: string;
  onConfirm: () => void;
  onClose: () => void;
};

export function ConfirmDialog({ title, text, action, onConfirm, onClose }: ConfirmDialogProps): ReactNode {
  return (
    <Modal title={title} onClose={onClose}>
      <p>{text}</p>
      <div className="actions">
        <button type="button" data-autofocus onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="danger" onClick={onConfirm}>
          {action}
        </button>
      </div>
    </Modal>
  );
}
