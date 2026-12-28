import { useRef, useState } from 'react';

type QueryText = {
  isEmpty: boolean;
  change: (text: string) => void;
  /** What is in the editor right now. */
  readLatest: () => string;
};

/**
 * The text of a query while it is written. The screen may be a few letters behind a fast typist,
 * so running a query straight after the last letter has to ask for the latest text.
 */
export function useQueryText(initialText: string): QueryText {
  const latestRef = useRef(initialText);
  const [isEmpty, setIsEmpty] = useState(initialText.trim() === '');
  return {
    isEmpty,
    change: (text) => {
      latestRef.current = text;
      setIsEmpty(text.trim() === '');
    },
    readLatest: () => latestRef.current,
  };
}
