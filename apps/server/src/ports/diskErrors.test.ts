import { chmodSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { diskMedia } from './disk.js';

// A privileged test runner can traverse the closed directory; production's fs_app cannot.
it.skipIf(process.getuid?.() === 0)(
  'mistakes only a missing file for a completed disk removal',
  async () => {
    const root = mkdtempSync(join(tmpdir(), 'routly-disk-errors-'));
    const locked = join(root, 'locked');
    mkdirSync(locked);
    const media = diskMedia(root);
    await media.write('locked/video.mp4', new Uint8Array([1]));
    chmodSync(locked, 0);
    try {
      await expect(media.remove('locked/video.mp4')).rejects.toMatchObject({ code: 'EACCES' });
    } finally {
      chmodSync(locked, 0o700);
    }
    await expect(media.remove('missing.mp4')).resolves.toBeUndefined();
  },
);
