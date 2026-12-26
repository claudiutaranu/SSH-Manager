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
      <h1>Codul tău de recuperare</h1>
      <p>Dacă uiți parola, doar cu el mai poți deschide datele. Îl vezi o singură dată: pune-l în Bitwarden sau pe hârtie.</p>
      <output className="recovery-key">
        {groups.map((group, index) => <span key={`${index}-${group}`}>{group}</span>)}
      </output>
      <label className="field">
        <span>Scrie ultimele două grupuri, ca să confirmi că l-ai salvat</span>
        <input value={answer} onChange={(event) => { setAnswer(event.target.value); }} autoFocus spellCheck={false} />
      </label>
      <button className="primary" type="submit" disabled={!isConfirmed}>L-am salvat</button>
    </form>
  );
}
