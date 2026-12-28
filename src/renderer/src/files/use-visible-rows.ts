import { useVirtualizer } from '@tanstack/react-virtual';
import { useRef, type RefObject } from 'react';

/** The style sheet draws the rows with the same height. */
const ROW_HEIGHT = 42;
/** Rows that are ready just outside the view, so scrolling never shows a gap. */
const EXTRA_ROWS = 12;

type VisibleRows = {
  scrollRef: RefObject<HTMLDivElement | null>;
  first: number;
  /** The first row that is not drawn any more. */
  end: number;
  /** Empty space that stands in for the rows that are not drawn. */
  spaceAbove: number;
  spaceBelow: number;
};

/** Tells which rows of a long list can be seen. Drawing thousands of them made every click slow. */
export function useVisibleRows(count: number): VisibleRows {
  const scrollRef = useRef<HTMLDivElement>(null);
  // eslint-disable-next-line react-hooks/incompatible-library -- only plain numbers leave this hook
  const virtualizer = useVirtualizer({
    count,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: EXTRA_ROWS,
  });
  const rows = virtualizer.getVirtualItems();
  const first = rows[0]?.index ?? 0;
  const end = first + rows.length;
  return {
    scrollRef,
    first,
    end,
    spaceAbove: first * ROW_HEIGHT,
    spaceBelow: (count - end) * ROW_HEIGHT,
  };
}
