import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { LocalStorageAdapter, buildStorageKey } from '../src/services/storage';

test('LocalStorageAdapter writes, reads, and hard-deletes files while blocking traversal', async () => {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'docchat-storage-'));
  try {
    const adapter = new LocalStorageAdapter(tmpDir);
    await adapter.init();

    const key = buildStorageKey('user-1', 'doc-1', 1, 'abcdef1234567890', '../evil name.pdf');
    assert.ok(!key.includes('..'));

    const payload = Buffer.from('%PDF-1.4 test payload');
    await adapter.write(key, payload);
    assert.equal(await adapter.exists(key), true);

    const readBack = await adapter.readBuffer(key);
    assert.deepEqual(readBack, payload);

    await assert.rejects(() => adapter.readBuffer('../../etc/passwd'), /Path traversal/);

    await adapter.deleteAll([key]);
    assert.equal(await adapter.exists(key), false);
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
});
