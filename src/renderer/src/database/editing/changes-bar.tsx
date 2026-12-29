import { useState, type ReactNode } from 'react';
import { useStore } from 'zustand';

import { ConfirmDialog } from '../../ui/confirm-dialog.js';
import type { EditingStore } from './editing-store.js';
import { countChanges } from './table-edits.js';

/** Such as "1 change". */
export function nameChanges(count: number): string {
  return count === 1 ? '1 change' : `${count} changes`;
}

/** Counts every change, also those of rows on other pages. */
export function ChangesBar({ store }: { store: EditingStore }): ReactNode {
  const count = useStore(store, ({ edits }) => countChanges(edits));
  const message = useStore(store, (state) => state.message);
  const { openReview, drop } = store.getState();
  const [isDiscarding, setIsDiscarding] = useState(false);

  return (
    <>
      <div className="changes-bar" hidden={count === 0 && message === null}>
        {count > 0 && <strong>{nameChanges(count)}</strong>}
        <span role="status">{message}</span>
        {count > 0 && (
          <>
            <button
              type="button"
              onClick={() => {
                setIsDiscarding(true);
              }}
            >
              Discard
            </button>
            <button type="button" className="primary" onClick={openReview}>
              Review and save
            </button>
          </>
        )}
      </div>
      {isDiscarding && (
        <ConfirmDialog
          title={`Discard ${nameChanges(count)}?`}
          text="Nothing of it was saved in the database yet."
          action="Discard"
          onConfirm={() => {
            drop(null);
            setIsDiscarding(false);
          }}
          onClose={() => {
            setIsDiscarding(false);
          }}
        />
      )}
    </>
  );
}
