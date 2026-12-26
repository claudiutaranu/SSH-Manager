import { useState, type ReactNode } from 'react';

import { Field } from './field.js';
import { Modal } from './modal.js';

type NamePromptProps = { title: string; initialName: string; onSubmit: (name: string) => void; onClose: () => void };

export function NamePrompt({ title, initialName, onSubmit, onClose }: NamePromptProps): ReactNode {
  const [name, setName] = useState(initialName);
  const isValid = name.trim() !== '' && !name.includes('/') && name !== '.' && name !== '..';

  return (
    <Modal title={title} onClose={onClose}>
      <form onSubmit={(event) => { event.preventDefault(); if (isValid) onSubmit(name); }}>
        <Field label="Nume" error={name.includes('/') ? 'Numele nu poate conține „/”.' : undefined}>
          <input value={name} onChange={(event) => { setName(event.target.value); }} spellCheck={false} autoFocus />
        </Field>
        <div className="actions">
          <button type="button" onClick={onClose}>Renunță</button>
          <button className="primary" type="submit" disabled={!isValid}>Salvează</button>
        </div>
      </form>
    </Modal>
  );
}
