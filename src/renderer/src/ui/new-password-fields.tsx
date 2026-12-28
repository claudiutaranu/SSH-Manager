import type { ReactNode } from 'react';

import { isPasswordLongEnough, MIN_PASSWORD_LENGTH } from '@shared/password-policy.js';
import { PasswordField } from './password-field.js';

/** The password twice, because a typing mistake in it would lock the user out. */
type NewPassword = { password: string; repeated: string };
export const NO_PASSWORD: NewPassword = { password: '', repeated: '' };

type NewPasswordFieldsProps = {
  label: string;
  value: NewPassword;
  onChange: (value: NewPassword) => void;
  hasFocus?: boolean;
};

export function isUsable({ password, repeated }: NewPassword): boolean {
  return isPasswordLongEnough(password) && repeated === password;
}

export function NewPasswordFields({ label, value, onChange, hasFocus = false }: NewPasswordFieldsProps): ReactNode {
  const { password, repeated } = value;
  const isDifferent = repeated !== '' && repeated !== password;
  return (
    <>
      <PasswordField label={label} hint={`At least ${MIN_PASSWORD_LENGTH} characters. A few random words work best.`}>
        {(type) => (
          <input
            type={type}
            spellCheck={false}
            value={password}
            onChange={(event) => {
              onChange({ ...value, password: event.target.value });
            }}
            autoFocus={hasFocus}
          />
        )}
      </PasswordField>
      <PasswordField label="Repeat password" error={isDifferent ? 'The passwords do not match.' : undefined}>
        {(type) => (
          <input
            type={type}
            spellCheck={false}
            value={repeated}
            onChange={(event) => {
              onChange({ ...value, repeated: event.target.value });
            }}
          />
        )}
      </PasswordField>
    </>
  );
}
