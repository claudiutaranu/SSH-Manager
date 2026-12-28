import { Eye, EyeOff, LockKeyhole } from 'lucide-react';
import { use, useState, type ReactNode } from 'react';

import { ActiveContext } from './active-context.js';
import { Field } from './field.js';
import { IconButton } from './icon-button.js';

type PasswordFieldProps = {
  label: string;
  error?: string | undefined;
  hint?: string;
  /** Runs before the text is shown, for example to fetch it. Answering false keeps it hidden. */
  onShow?: () => Promise<boolean>;
  children: (type: 'password' | 'text') => ReactNode;
};

/** A field with an eye button. It always starts hidden, also after the app was locked. */
export function PasswordField({ onShow, children, ...field }: PasswordFieldProps): ReactNode {
  const [isVisible, setIsVisible] = useState(false);
  const [isWaiting, setIsWaiting] = useState(false);
  const isActive = use(ActiveContext);
  if (!isActive && isVisible) setIsVisible(false);

  const toggle = async (): Promise<void> => {
    if (isVisible || !onShow) {
      setIsVisible(!isVisible);
      return;
    }
    setIsWaiting(true);
    const canShow = await onShow();
    setIsWaiting(false);
    setIsVisible(canShow);
  };

  return (
    // The button stays outside the label, so it does not become part of the field's name.
    <div className="password-field">
      <Field icon={LockKeyhole} {...field}>
        {children(isVisible ? 'text' : 'password')}
      </Field>
      <IconButton
        icon={isVisible ? Eye : EyeOff}
        label={isVisible ? 'Hide password' : 'Show password'}
        disabled={isWaiting}
        onClick={() => void toggle()}
      />
    </div>
  );
}
