import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { link, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { join } from 'node:path';

export function createWorkspaceState(root = join(homedir(), 'data-sharing')) {
    async function read(file) {
        try {
            return JSON.parse(await readFile(file, 'utf8'));
        } catch (error) {
            if (error.code === 'ENOENT') return null;
            throw error;
        }
    }

    async function save(file, value, { createOnly = false } = {}) {
        const temporary = `${file}.${randomUUID()}.tmp`;
        try {
            await writeFile(temporary, JSON.stringify(value), { mode: 0o600, flag: 'wx' });
            if (createOnly) {
                await link(temporary, file).catch((error) => {
                    if (error.code !== 'EEXIST') throw error;
                });
            } else {
                await rename(temporary, file);
            }
        } finally {
            await rm(temporary, { force: true });
        }
    }

    const library = join(root, 'datasets');
    const sharePath = (id) => join(library, `${id}.json`);
    const transfers = join(root, 'transfers');
    const objects = join(root, 'files');
    return {
        async transferIds() {
            const names = await readdir(transfers).catch(error => {
                if (error.code === 'ENOENT') return [];
                throw error;
            });
            return names.filter(name => /^[a-f0-9]{64}\.json$/.test(name)).map(name => name.slice(0, -5));
        },
        loadTransfer: id => read(join(transfers, id + '.json')),
        async saveTransfer(id, value) {
            await mkdir(transfers, { recursive: true, mode: 0o700 });
            await save(join(transfers, id + '.json'), value);
        },
        removeTransfer: id => rm(join(transfers, id + '.json'), { force: true }),
        async prepareFiles() {
            await mkdir(objects, { recursive: true, mode: 0o700 });
        },
        filePath: id => join(objects, id),
        async exclusive(run) {
            await mkdir(root, { recursive: true, mode: 0o700 });
            const lock = join(root, '.catalog-lock');
            const started = Date.now();
            while (true) {
                try {
                    await mkdir(lock);
                    break;
                } catch (error) {
                    if (error.code !== 'EEXIST') throw error;
                    const info = await stat(lock).catch(() => null);
                    if (info && Date.now() - info.mtimeMs > 120000) await rm(lock, { recursive: true, force: true });
                    if (Date.now() - started > 30000) throw new Error('Catalog busy. Retry shortly.');
                    await delay(50);
                }
            }
            try {
                return await run();
            } finally {
                await rm(lock, { recursive: true, force: true });
            }
        },
        loadConnection: (provider) => read(join(root, `${provider}.json`)),
        async saveConnection(provider, value) {
            await mkdir(root, { recursive: true, mode: 0o700 });
            await save(join(root, `${provider}.json`), value);
        },
        getShare: (id) => read(sharePath(id)),
        async listShares() {
            const names = await readdir(library).catch((error) => {
                if (error.code === 'ENOENT') return [];
                throw error;
            });
            const records = await Promise.all(names.filter((name) => /^[a-f0-9]{64}\.json$/.test(name))
                .map((name) => read(join(library, name))));
            return records.filter(Boolean).sort((a, b) => b.sharedAt.localeCompare(a.sharedAt));
        },
        async saveShare(record) {
            await mkdir(library, { recursive: true, mode: 0o700 });
            await save(sharePath(record.id), record, { createOnly: true });
        },
        removeShare: (id) => rm(sharePath(id), { force: true })
    };
}
