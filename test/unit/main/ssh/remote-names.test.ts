import type { FileEntryWithStats } from 'ssh2';
import { describe, expect, it } from 'vitest';

import { planDownload } from '@main/remote-files/transfer-plan.js';
import { findTrustProblem } from '@main/ssh/host-trust.js';
import { hasSafeName } from '@main/ssh/remote-entry.js';
import type { SftpSession } from '@main/ssh/sftp-session.js';
import { standIn } from '@support/stand-in.js';

const named = (filename: string): FileEntryWithStats => standIn<FileEntryWithStats>({ filename });

describe('names that come from a server', () => {
  it('drops the ones that would lead out of the chosen folder', () => {
    for (const name of ['', '.', '..', '../.zshrc', 'a/b', '/etc/passwd', 'a\0b'])
      expect(hasSafeName(named(name)), name).toBe(false);
    for (const name of ['a', '.zshrc', '...', 'ș ț']) expect(hasSafeName(named(name)), name).toBe(true);
  });

  it('downloads nothing without a usable name', async () => {
    const sftp = standIn<SftpSession>({ describe: () => Promise.resolve(null) });

    for (const path of ['/srv/..', '/srv/.', '/'])
      await expect(planDownload(sftp, [path], '/tmp'), path).rejects.toMatchObject({ code: 'NOT_A_FILE' });
  });
});

describe('findTrustProblem', () => {
  const key = Buffer.from('key');
  const known = { hostname: 'Web.example', port: 22, publicKey: key.toString('base64') };

  it('trusts a key only for the address and port it was accepted for', () => {
    expect(findTrustProblem({ hostname: 'web.example', port: 22 }, key, [known])).toBeNull();
    expect(findTrustProblem({ hostname: 'web.example', port: 2222 }, key, [known])).toMatchObject({
      reason: 'unknown',
    });
    expect(findTrustProblem({ hostname: 'other.example', port: 22 }, key, [known])).toMatchObject({
      reason: 'unknown',
    });
    expect(findTrustProblem(known, Buffer.from('new'), [known])).toMatchObject({ reason: 'changed' });
  });
});
