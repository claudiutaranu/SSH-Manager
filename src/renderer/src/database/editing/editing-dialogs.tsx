import { useQueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useStore } from 'zustand';

import type { EditableTable } from '@shared/database-changes.js';
import type { TableName } from '@shared/database.js';
import { CellViewer } from '../cell-viewer.js';
import { refreshRows, type DatabaseSource } from '../database-queries.js';
import { CellDialog } from './cell-dialog.js';
import type { EditingStore } from './editing-store.js';
import { ReviewDialog } from './review-dialog.js';

type EditingDialogsProps = {
  store: EditingStore;
  source: DatabaseSource;
  name: TableName;
  links: Pick<EditableTable, 'dependents' | 'followers'>;
};

/** Apart from the grid, so they stay open when its rows are loaded again. */
export function EditingDialogs({ store, source, name, links }: EditingDialogsProps): ReactNode {
  const queryClient = useQueryClient();
  const editor = useStore(store, (state) => state.editor);
  const viewer = useStore(store, (state) => state.viewer);
  const review = useStore(store, (state) => state.review);
  const { keep, cancel, closeViewer, closeReview, drop } = store.getState();
  const reload = (): void => void refreshRows(queryClient, source);

  return (
    <>
      {editor?.isLarge === true && <CellDialog editor={editor} onKeep={keep} onCancel={cancel} />}
      {viewer && <CellViewer title={viewer.title} value={viewer.value} note={viewer.reason} onClose={closeViewer} />}
      {review && (
        <ReviewDialog
          source={source}
          name={name}
          changes={review}
          links={links}
          onBack={closeReview}
          onSaved={() => {
            drop('Saved');
            reload();
          }}
          onReload={() => {
            closeReview();
            reload();
          }}
          onDiscardAndReload={() => {
            drop(null);
            reload();
          }}
        />
      )}
    </>
  );
}
