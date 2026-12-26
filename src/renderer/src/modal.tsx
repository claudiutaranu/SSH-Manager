import { X } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';

import { IconButton } from './icon-button.js';

type ModalProps = { title: string; size?: 'small' | 'large'; onClose: () => void; children: ReactNode };

export function Modal({ title, size = 'small', onClose, children }: ModalProps): ReactNode {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => { dialog?.close(); };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className={`modal ${size}`}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header>
        <h2>{title}</h2>
        <IconButton icon={X} label="Închide fereastra" onClick={onClose} />
      </header>
      {children}
    </dialog>
  );
}
