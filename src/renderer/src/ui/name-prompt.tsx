import { Tag } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import { Field } from './field.js';
import { Modal } from './modal.js';

type NamePromptProps = {
  title: string;
  initialName: string;
  /** The name of a file cannot hold everything that the name of a group or a key can. */
  isFileName?: boolean;
  error?: string | undefined;
  onSubmit: (name: string) => void;
  onClose: () => void;
};

export function NamePrompt(props: NamePromptProps): ReactNode {
  const { title, initialName, isFileName = false, error, onSubmit, onClose } = props;
  const [name, setName] = useState(initialName);
  const hasSlash = isFileName && name.includes('/');
  const isReserved = isFileName && (name === '.' || name === '..');
  const isValid = name.trim() !== '' && !hasSlash && !isReserved;

  return (
    <Modal title={title} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (isValid) onSubmit(name);
        }}
      >
        <Field label="Name" icon={Tag} error={hasSlash ? 'The name cannot contain “/”.' : error}>
          <input
            value={name}
            onChange={(event) => {
              setName(event.target.value);
            }}
            spellCheck={false}
            data-autofocus
          />
        </Field>
        <div className="actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="primary" type="submit" disabled={!isValid}>
            Save
          </button>
        </div>
      </form>
    </Modal>
  );
}
