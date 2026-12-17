import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createWorkspaceState } from '../dataSharingAgent/src/workspace-state.mjs';
import {
    chunkSize, uploadChunk, pruneTransfers, issueTransfer, openDownload,
} from '../dataSharingAgent/src/file-transfer.mjs';

test('workspace transfers accept retries, renew active downloads and remove abandoned bytes', async t => {
    const root = await mkdtemp(join(tmpdir(), 'sharing-transfer-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const state = createWorkspaceState(root);
    await state.prepareFiles();
    const owner = 'member';
    const makeSession = id => state.saveTransfer(id, {
        kind: 'upload', item: { id, sharedBy: owner, kind: 'private', size: chunkSize + 1 },
        offset: 0, expires: Date.now() + 3600000,
    });
    const first = '1'.repeat(64);
    await makeSession(first);
    const bytes = Buffer.alloc(chunkSize, 42);
    assert.deepEqual(await uploadChunk(state, first, owner, 0, bytes), { offset: chunkSize });
    assert.deepEqual(await uploadChunk(state, first, owner, 0, bytes), { offset: chunkSize });
    assert.deepEqual(await uploadChunk(state, first, owner, chunkSize, Buffer.of(37)), { offset: chunkSize + 1 });
    assert.deepEqual(await uploadChunk(state, first, owner, chunkSize, Buffer.of(37)), { offset: chunkSize + 1 });
    assert.equal((await readFile(state.filePath(first))).at(-1), 37);

    const other = '2'.repeat(64);
    await makeSession(other);
    await uploadChunk(state, other, owner, 0, bytes);
    const staged = await state.loadTransfer(other);
    await state.saveTransfer(other, { ...staged, expires: 0 });
    const { token } = await issueTransfer(state, { kind: 'local', owner, id: first, size: chunkSize + 1 });
    const download = await state.loadTransfer(token);
    const soon = Date.now() + 60000;
    await state.saveTransfer(token, { ...download, expires: soon });
    await assert.rejects(openDownload(state, token, 'other'), /expired/);
    await openDownload(state, token, owner);
    assert.ok((await state.loadTransfer(token)).expires > soon);
    await pruneTransfers(state);
    assert.equal(await state.loadTransfer(other), null);
    await assert.rejects(readFile(state.filePath(other)), { code: 'ENOENT' });
    assert.ok(await state.getShare(first));
});
