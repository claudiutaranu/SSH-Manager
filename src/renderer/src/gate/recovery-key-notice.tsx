import { useState, type ReactNode } from 'react';

const CONFIRMED_GROUPS = 2;

type RecoveryKeyNoticeProps = { recoveryKey: string; onConfirmed: () => void };

/** The key exists only on this screen, so continuing requires proof that it was written down. */
export function RecoveryKeyNotice({ recoveryKey, onConfirmed }: RecoveryKeyNoticeProps): ReactNode {
  const [answer, setAnswer] = useState('');
  const groups = recoveryKey.split('-');
  const expected = groups.slice(-CONFIRMED_GROUPS).join('');
  const isConfirmed = answer.toUpperCase().replace(/[\s-]/g, '') === expected;

  return (
    <form
      className="gate-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (isConfirmed) onConfirmed();
      }}
    >
      <h1>Your recovery key</h1>
      <p>
        If you forget your password, this is the only way back in. It is shown once, so save it in Bitwarden or on
        paper.
      </p>
      <output className="recovery-key">
        {groups.map((group, index) => (
          <span key={`${index}-${group}`}>{group}</span>
        ))}
      </output>
      <label className="field">
        <span>Type the last two groups to confirm you saved it</span>
        <input
          value={answer}
          onChange={(event) => {
            setAnswer(event.target.value);
          }}
          autoFocus
          spellCheck={false}
        />
      </label>
      <button className="primary" type="submit" disabled={!isConfirmed}>
        I saved it
      </button>
    </form>
  );
}
