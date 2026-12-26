import type { languages } from 'monaco-editor/editor/editor.api.js';

/** The editor has no rules for Nginx, the configuration most often edited on a web server. */
export const NGINX_LANGUAGE: languages.IMonarchLanguage = {
  tokenizer: {
    root: [
      [/#.*$/, 'comment'],
      [/\b(?:server|location|upstream|http|events|if|map|geo|types|stream|limit_except)\b(?=[^;]*\{)/, 'keyword'],
      [/^\s*[a-z_]+(?=\s|;)/, 'type'],
      [/[{}]/, '@brackets'],
      [/\$\w+/, 'variable'],
      [/"/, 'string', '@doubleQuoted'],
      [/'/, 'string', '@singleQuoted'],
      [/(?:on|off)(?=[\s;])/, 'keyword'],
      [/\d+(?:\.\d+)*(?:[kmgsdh]|ms)?(?=[\s;])/i, 'number'],
      // A whole word at once, so the end of "verdon" is not taken for "on".
      [/[^\s;{}"'$#]+/, ''],
      [/;/, 'delimiter'],
    ],
    doubleQuoted: [
      [/\$\w+/, 'variable'],
      [/\\./, 'string.escape'],
      [/[^"\\$]+|\$/, 'string'],
      [/"/, 'string', '@pop'],
    ],
    singleQuoted: [
      [/\$\w+/, 'variable'],
      [/\\./, 'string.escape'],
      [/[^'\\$]+|\$/, 'string'],
      [/'/, 'string', '@pop'],
    ],
  },
};

export const NGINX_CONFIGURATION: languages.LanguageConfiguration = {
  comments: { lineComment: '#' },
  brackets: [['{', '}']],
  autoClosingPairs: [
    { open: '{', close: '}' },
    { open: '"', close: '"' },
    { open: "'", close: "'" },
  ],
};
