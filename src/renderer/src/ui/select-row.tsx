import { useEffect, useRef, type ReactNode } from 'react';

type SelectRowProps = {
  label: string;
  isChecked: boolean;
  /** Some, but not all, of what this row stands for is chosen. */
  isMixed?: boolean;
  isDisabled?: boolean;
  detail?: string;
  badge?: string;
  note?: string;
  onChange: (isChecked: boolean) => void;
};

export function SelectRow(props: SelectRowProps): ReactNode {
  const { label, isChecked, isMixed = false, isDisabled = false, detail, badge, note, onChange } = props;
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // HTML has no attribute for this state; it can only be set from code.
    if (inputRef.current) inputRef.current.indeterminate = isMixed;
  }, [isMixed]);

  return (
    <label className={isDisabled ? 'select-row disabled' : 'select-row'}>
      <input
        ref={inputRef}
        type="checkbox"
        checked={isChecked}
        disabled={isDisabled}
        onChange={(event) => {
          onChange(event.target.checked);
        }}
      />
      <span>
        <strong>{label}</strong>
        {detail !== undefined && <code>{detail}</code>}
        {note !== undefined && note !== '' && <small>{note}</small>}
      </span>
      {badge !== undefined && <em>{badge}</em>}
    </label>
  );
}
