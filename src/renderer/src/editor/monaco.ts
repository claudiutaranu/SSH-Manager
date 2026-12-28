import * as monaco from 'monaco-editor/editor/editor.api.js';
import 'monaco-editor/features/register.all.js';
import 'monaco-editor/languages/definitions/register.all.js';
import 'monaco-editor/languages/features/json/register.js';

import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker';
import JsonWorker from 'monaco-editor/languages/features/json/json.worker.js?worker';

import { NGINX_CONFIGURATION, NGINX_LANGUAGE } from './nginx-language.js';

/**
 * The editor of VS Code. Colors work for every language, but only JSON is checked for mistakes:
 * other checkers need the whole project, and would mark correct files as broken.
 */
export const THEME = 'ssh-manager';

// By default the editor starts its workers from generated code, which the page's security policy blocks.
self.MonacoEnvironment = {
  getWorker: (_id, label) => (label === 'json' ? new JsonWorker() : new EditorWorker()),
};

monaco.languages.register({ id: 'nginx', aliases: ['Nginx'] });
monaco.languages.setMonarchTokensProvider('nginx', NGINX_LANGUAGE);
monaco.languages.setLanguageConfiguration('nginx', NGINX_CONFIGURATION);

monaco.editor.defineTheme(THEME, {
  base: 'vs-dark',
  inherit: true,
  rules: [
    // The built-in SQL colors are pure red and magenta, hard to read on this background.
    { token: 'string.sql', foreground: 'CE9178' },
    { token: 'predefined.sql', foreground: 'DCDCAA' },
    { token: 'operator.sql', foreground: 'D4D4D4' },
  ],
  colors: {
    'editor.background': '#1B1A1A',
    'editor.foreground': '#E9ECEA',
    'editor.lineHighlightBackground': '#2C2A2B',
    'editor.selectionBackground': '#006B3C',
    'editorCursor.foreground': '#00E600',
    'editorLineNumber.foreground': '#7C8480',
    'editorLineNumber.activeForeground': '#F4F6F4',
    'editorWidget.background': '#2C2A2B',
    'editorWidget.border': '#454243',
    'input.background': '#1B1A1A',
    focusBorder: '#00E600',
  },
});

export { monaco };
