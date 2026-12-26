import { X } from 'lucide-react';
import { use, useEffect, useRef, type ReactNode } from 'react';

import { ActiveContext } from './active-context.js';
import { IconButton } from './icon-button.js';

type ModalProps = { title: string; size?: 'small' | 'large' | 'wide'; onClose: () => void; children: ReactNode };

/** Leaves the page while the vault is locked, and returns with its form as it was. */
export function Modal(props: ModalProps): ReactNode {
  return use(ActiveContext) && <OpenModal {...props} />;
}

function OpenModal({ title, size = 'small', onClose, children }: ModalProps): ReactNode {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => {
      dialog?.close();
    };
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
        <IconButton icon={X} label="Close dialog" onClick={onClose} />
      </header>
      {children}
    </dialog>
  );
}
