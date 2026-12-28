import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

export type SwitchOption<Value> = { value: Value; label: string; icon?: LucideIcon };

type SwitchProps<Value> = {
  /** Says what is chosen here, for screen readers. */
  label: string;
  options: readonly SwitchOption<Value>[];
  /** Null when none of them is chosen. */
  value: Value | null;
  onChange: (value: Value) => void;
  /** The labels are still there when the mouse rests on an icon, and for screen readers. */
  showsOnlyIcons?: boolean;
  /** More buttons at the end. */
  children?: ReactNode;
};

const ICON_SIZE = 15;

/** A few choices next to each other, of which one is active. */
export function Switch<Value extends string | boolean>(props: SwitchProps<Value>): ReactNode {
  const { label: name, options, value: chosen, onChange, showsOnlyIcons = false, children } = props;
  return (
    <div className="views" role="group" aria-label={name}>
      {options.map(({ value, label, icon: Icon }) => (
        <button
          key={String(value)}
          type="button"
          aria-pressed={value === chosen}
          {...(showsOnlyIcons && { title: label, 'aria-label': label })}
          onClick={() => {
            onChange(value);
          }}
        >
          {Icon && <Icon size={ICON_SIZE} aria-hidden />}
          {!showsOnlyIcons && label}
        </button>
      ))}
      {children}
    </div>
  );
}
