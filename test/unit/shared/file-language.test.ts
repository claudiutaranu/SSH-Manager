import { describe, expect, it } from 'vitest';

import { languageOf } from '@shared/file-language.js';

describe('languageOf', () => {
  it.each([
    ['/etc/nginx/nginx.conf', 'nginx'],
    ['/etc/nginx/sites-available/verdon.ro', 'nginx'],
    ['/etc/nginx/conf.d/api.conf', 'nginx'],
    ['/etc/mysql/my.cnf', 'ini'],
    ['/var/www/.env.production', 'ini'],
    ['/etc/systemd/system/api.service', 'ini'],
    ['/root/.bashrc', 'shell'],
    ['/srv/app/Dockerfile.prod', 'dockerfile'],
    ['/var/www/themes/shop/product.tpl', 'html'],
    ['/etc/nginx/mime.types', null],
    ['/var/www/index.php', null],
    ['/var/www/environment.ts', null],
  ])('%s → %s', (path, language) => {
    expect(languageOf(path, '')).toBe(language);
  });

  it('reads the first line of scripts without an extension', () => {
    expect(languageOf('/usr/local/bin/backup', '#!/usr/bin/env bash\necho')).toBe('shell');
    expect(languageOf('/usr/local/bin/report', '#!/usr/bin/python3\n')).toBe('python');
    expect(languageOf('/usr/local/bin/notes', 'bash is a shell')).toBeNull();
  });
});
