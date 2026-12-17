import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createWorkspaceState } from '../dataSharingAgent/src/workspace-state.mjs';
import { createWorkspaceSharing } from '../dataSharingAgent/src/workspace-sharing.mjs';

const user = (id, roles = []) => ({ user: { id, roles }, invocation: { workspaceId: 'workspace' } });

test('only signed-in workspace administrators can configure connections', async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'data-sharing-connections-'));
    t.after(() => rm(root, { force: true, recursive: true }));
    const settings = { provider: 'zenodo', origin: 'https://zenodo.org', enabled: true };
    const call = createWorkspaceSharing(createWorkspaceState(root));
    await assert.rejects(call('save_connection', { ...settings, roles: ['admin'] }, user('member')), /administrator/);
    await assert.rejects(call('connections', {}, { user: { id: 'guest', roles: ['admin'] } }), /sign-in/);
    await assert.rejects(call('list', {}, { ...user('robot'), agent: { principalId: 'agent:robot' } }), /sign-in/);
    await assert.rejects(call('save_connection', { ...settings, origin: 'http://localhost' }, user('admin', ['admin'])), /supported/);
    const admin = user('admin', ['admin']);
    const saved = await call('save_connection', settings, admin);
    assert.deepEqual(saved.connection, { ...settings, hasToken: false });
    const afterRestart = createWorkspaceSharing(createWorkspaceState(root));
    assert.deepEqual((await afterRestart('list', {}, admin)).sources, [{ provider: 'zenodo', name: 'Zenodo' }]);
    assert.equal('token' in await createWorkspaceState(root).loadConnection('zenodo'), false);
    await assert.rejects(call('save_source', {}, user('member')), /administrator/);
    const file = { name: 'workspace.txt', size: 15 };
    const transfer = await call('upload', { ...file, roles: ['admin'] }, user('member'));
    assert.equal((await createWorkspaceState(root).loadTransfer(transfer.id)).item.sharedBy, 'member');
    await assert.rejects(call('upload', file, user('guest', ['guest'])), /sign-in/);
});

test('workspace members can view the shared catalog while removal is limited to the sharer or an administrator', async (t) => {
    const first = await mkdtemp(join(tmpdir(), 'data-sharing-workspace-'));
    const second = await mkdtemp(join(tmpdir(), 'data-sharing-workspace-'));
    t.after(() => Promise.all([first, second].map((root) => rm(root, { force: true, recursive: true }))));
    const state = createWorkspaceState(first);
    const id = '1'.repeat(64);
    await Promise.all(['sharer', 'other'].map((sharedBy) => state.saveShare({
        id, title: 'Public dataset', sharedAt: '2026-12-17T00:00:00Z', sharedBy
    })));
    const existing = await state.getShare(id);
    const call = createWorkspaceSharing(createWorkspaceState(first));
    const member = user('third');
    const { items } = await call('list', {}, member);
    assert.equal(items.length, 1);
    assert.equal(items[0].canRemove, false);
    assert.equal(Object.hasOwn(items[0], 'sharedBy'), false);
    await assert.rejects(call('unshare', { id }, member), /publisher or an administrator/);
    const fileId = '2'.repeat(64);
    await state.saveShare({ id: fileId, kind: 'private', title: 'Workspace file',
        sharedAt: '2026-12-17T00:00:00Z', sharedBy: 'uploader', size: 1 });
    assert.equal((await call('list', {}, user('uploader'))).items.find(item => item.id === fileId).canRemove, true);
    assert.equal((await call('list', {}, member)).items.find(item => item.id === fileId).canRemove, false);
    await assert.rejects(call('unshare', { id: fileId }, member), /administrator/);
    await assert.rejects(call('access', { externalId: fileId, permission: 'download' }, user('guest', ['guest'])), /sign-in/);
    await call('unshare', { id: fileId }, user('uploader'));
    assert.equal(await state.getShare(fileId), null);
    await assert.rejects(call('unshare', { id: '../other' }, member), /Invalid/);
    assert.equal((await createWorkspaceSharing(createWorkspaceState(second))('list', {}, member)).items.length, 0);
    await call('unshare', { id }, user(existing.sharedBy));
    assert.deepEqual((await call('list', {}, member)).items, []);
});
