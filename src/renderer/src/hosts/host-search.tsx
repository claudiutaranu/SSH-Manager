import { Search } from 'lucide-react';
import type { ReactNode, RefObject } from 'react';

import { shortcutLabel } from '../helpers/platform.js';

type HostSearchProps = {
  text: string;
  inputRef: RefObject<HTMLInputElement | null>;
  onChange: (text: string) => void;
  onSubmit: () => void;
};

const ICON_SIZE = 16;

export function HostSearch({ text, inputRef, onChange, onSubmit }: HostSearchProps): ReactNode {
  return (
    <form
      className="search"
      role="search"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <Search size={ICON_SIZE} aria-hidden />
      <input
        ref={inputRef}
        aria-label="Search all hosts"
        placeholder="Search all hosts"
        value={text}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
      <kbd>{shortcutLabel('K')}</kbd>
    </form>
  );
}
