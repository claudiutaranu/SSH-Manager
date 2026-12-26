type Rule = { language: string; pattern: RegExp };

/** Files common on servers that the editor does not recognize by itself. The first match wins. */
const RULES: readonly Rule[] = [
  {
    language: 'nginx',
    pattern: /(?:nginx.*\.conf|\/nginx\/(?:.*\/)?(?:sites-|conf\.d\/|snippets\/|[\w-]+\.conf).*)$/i,
  },
  { language: 'shell', pattern: /\/\.(?:bashrc|bash_\w+|profile|zshrc|zprofile|zshenv)$/ },
  { language: 'dockerfile', pattern: /\/(?:Dockerfile|Containerfile)[^/]*$/i },
  { language: 'json', pattern: /\/composer\.lock$/ },
  { language: 'html', pattern: /\.tpl$/i },
  { language: 'ini', pattern: /\/\.env[^/]*$|\/\.(?:htaccess|npmrc|user\.ini)$/ },
  { language: 'ini', pattern: /\.(?:conf|cnf|cfg|env|service|timer|socket|toml)$/i },
];
const SHEBANGS: readonly Rule[] = [
  { language: 'shell', pattern: /^#!.*\b(?:ba|z|da|k)?sh\b/ },
  { language: 'python', pattern: /^#!.*\bpython/ },
  { language: 'php', pattern: /^#!.*\bphp/ },
  { language: 'javascript', pattern: /^#!.*\bnode/ },
];

/** Null leaves the choice to the editor, which knows the usual extensions. */
export function languageOf(path: string, content: string): string | null {
  const byName = RULES.find(({ pattern }) => pattern.test(path));
  return (byName ?? SHEBANGS.find(({ pattern }) => pattern.test(content)))?.language ?? null;
}
