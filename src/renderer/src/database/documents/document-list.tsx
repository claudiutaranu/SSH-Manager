import { useState, type ReactNode } from 'react';

/** Spaces, perhaps the name of a field with its colon, and a value. */
const LINE = /^(\s*)((?:"(?:[^"\\]|\\.)*"|[\w$]+): )?(.*)$/;
const SHORT_LINES = 40;
/** Hiding only a few lines would not be worth a button. */
const SPARE_LINES = 10;
const BRACKET = /^[[\]{}]/;

function valueClass(value: string): string | undefined {
  if (BRACKET.test(value)) return undefined;
  if (value.startsWith('"')) return 'text';
  // Numbers, true, false and null. The others are written like a call: ObjectId("…").
  return value.includes('(') || value.startsWith('/') ? 'special' : 'plain';
}

function DocumentLine({ line }: { line: string }): ReactNode {
  const [, indent = '', name, value = ''] = LINE.exec(line) ?? [];
  return (
    <>
      {indent}
      {name !== undefined && <b>{name}</b>}
      <span className={valueClass(value)}>{value}</span>
    </>
  );
}

/** A document can have thousands of lines, and drawing all of them for a whole page takes seconds. */
function DocumentCard({ text, children }: { text: string; children: ReactNode }): ReactNode {
  const [showsAll, setShowsAll] = useState(false);
  const lines = text.split('\n');
  const isLong = lines.length > SHORT_LINES + SPARE_LINES;
  const shown = isLong && !showsAll ? lines.slice(0, SHORT_LINES) : lines;
  return (
    <li>
      <pre>
        {shown.map((line, number) => (
          <div key={number}>
            <DocumentLine line={line} />
          </div>
        ))}
      </pre>
      {isLong && (
        <button
          type="button"
          onClick={() => {
            setShowsAll(!showsAll);
          }}
        >
          {showsAll ? 'Show less' : `Show all ${lines.length.toLocaleString('en-GB')} lines`}
        </button>
      )}
      {children}
    </li>
  );
}

type DocumentListProps = {
  documents: readonly string[];
  isOutdated?: boolean;
  /** What can be done with the document at this place. */
  renderActions?: ((index: number) => ReactNode) | undefined;
};

export function DocumentList({ documents, isOutdated = false, renderActions }: DocumentListProps): ReactNode {
  return (
    <ol
      className={isOutdated ? 'document-list outdated' : 'document-list'}
      aria-label="Documents"
      aria-busy={isOutdated}
    >
      {documents.map((text, index) => (
        // Documents have no name of their own here, and a new result replaces all of them at once.
        <DocumentCard key={index} text={text}>
          {renderActions?.(index)}
        </DocumentCard>
      ))}
    </ol>
  );
}
