import { useEffect, useEffectEvent, useRef, type ReactNode } from 'react';

import { monaco, THEME } from '../editor/monaco.js';
import { CODE_FONT } from '../helpers/fonts.js';

const FONT_SIZE = 13;

type QueryEditorProps = {
  /** As the editor calls it. */
  language: string;
  initialText: string;
  isActive: boolean;
  /** Receives the selected part, or everything when nothing is selected. */
  onChange: (text: string) => void;
};

export function QueryEditor({ language, initialText, isActive, onChange }: QueryEditorProps): ReactNode {
  const containerRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const initialTextRef = useRef(initialText);
  const languageRef = useRef(language);
  const report = useEffectEvent(onChange);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;
    const editor = monaco.editor.create(container, {
      value: initialTextRef.current,
      language: languageRef.current,
      theme: THEME,
      fontFamily: CODE_FONT,
      fontSize: FONT_SIZE,
      automaticLayout: true,
      // A bracket typed before the one that was added for it takes its place, instead of being one too many.
      autoClosingOvertype: 'always',
      fixedOverflowWidgets: true,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      padding: { top: 10, bottom: 10 },
      // Its "Paste" needs a clipboard permission that this app gives to no page.
      contextmenu: false,
    });
    editorRef.current = editor;
    const update = (): void => {
      const selection = editor.getSelection();
      const selected = selection ? (editor.getModel()?.getValueInRange(selection) ?? '') : '';
      report(selected.trim() === '' ? editor.getValue() : selected);
    };
    const listeners = [editor.onDidChangeModelContent(update), editor.onDidChangeCursorSelection(update)];
    return () => {
      for (const listener of listeners) listener.dispose();
      const model = editor.getModel();
      editor.dispose();
      model?.dispose();
      editorRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (isActive) editorRef.current?.focus();
  }, [isActive]);

  return <div className="sql-editor" ref={containerRef} />;
}
