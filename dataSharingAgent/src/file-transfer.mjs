import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open, rm } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';

export const chunkSize = 4 * 1024 * 1024;
export const validId = id => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id);
const idleTimeout = 3600000;
const newId = () => randomBytes(32).toString('hex');

export async function beginUpload(state, actor, { name, size }) {
    if (typeof name !== 'string' || !name.trim() || name.length > 255 || /[\\/\x00-\x1f]/.test(name)
        || !Number.isSafeInteger(size) || size <= 0) throw new Error('Choose a non-empty file.');
    const id = newId();
    const item = { id, kind: 'private', title: name, size, providerName: 'This workspace', files: [],
        sharedBy: actor.id, sharedAt: new Date().toISOString() };
    await state.prepareFiles();
    await state.saveTransfer(id, { kind: 'upload', item, offset: 0, expires: Date.now() + idleTimeout });
    return { id, chunkSize };
}

export async function cancelUpload(state, id, owner) {
    await state.exclusive(async () => {
        const session = await state.loadTransfer(id);
        if (session?.kind !== 'upload' || session.item.sharedBy !== owner || await state.getShare(id)) return;
        await deletePrivateFile(state, id);
        await state.removeTransfer(id);
    });
}

export async function uploadChunk(state, id, owner, offset, bytes) {
    return state.exclusive(async () => {
        const session = await state.loadTransfer(id);
        const item = session?.item || await state.getShare(id);
        if (!item || item.sharedBy !== owner || item.kind !== 'private'
            || bytes.length !== Math.min(chunkSize, item.size - offset) || !bytes.length
            || !Number.isSafeInteger(offset) || offset < 0 || offset % chunkSize) throw new Error('Invalid upload.');
        if (!session) return { offset: item.size };
        if (session.kind !== 'upload' || expired(session) || offset > session.offset) throw new Error('Unexpected upload position.');
        if (offset < session.offset) return { offset: session.offset };
        const position = offset + bytes.length;
        const handle = await open(state.filePath(id), offset === 0 ? 'w' : 'r+', 0o600);
        try {
            const { bytesWritten } = await handle.write(bytes, 0, bytes.length, offset);
            if (bytesWritten !== bytes.length) throw new Error('Incomplete file write.');
            await handle.sync();
        } finally {
            await handle.close();
        }
        if (position === item.size) {
            await state.saveShare(item);
            await state.removeTransfer(id);
        } else await state.saveTransfer(id, { ...session, offset: position, expires: Date.now() + idleTimeout });
        return { offset: position };
    });
}

export async function issueTransfer(state, details) {
    const token = newId();
    await state.saveTransfer(token, { ...details, expires: Date.now() + idleTimeout });
    return { token, size: details.size, name: details.name, chunkSize };
}

function expired(transfer) {
    const expires = transfer.expires ?? (Date.parse(transfer.item?.sharedAt) + idleTimeout);
    return !Number.isFinite(expires) || expires <= Date.now();
}

export async function openDownload(state, token, owner) {
    return state.exclusive(async () => {
        const transfer = await state.loadTransfer(token);
        if (transfer?.kind !== 'local' || transfer.owner !== owner || expired(transfer)) throw new Error('Transfer expired.');
        if (transfer.expires - Date.now() < idleTimeout / 2) {
            await state.saveTransfer(token, { ...transfer, expires: Date.now() + idleTimeout });
        }
        return transfer;
    });
}

export async function pruneTransfers(state) {
    const ids = await state.transferIds();
    for (const id of ids) {
        const transfer = await state.loadTransfer(id);
        if (!transfer || !expired(transfer)) continue;
        await state.exclusive(async () => {
            const current = await state.loadTransfer(id);
            if (!current || !expired(current)) return;
            if (current.kind === 'upload' && !await state.getShare(id)) await deletePrivateFile(state, id);
            await state.removeTransfer(id);
        });
    }
}

export async function privateAction(state, item, permission) {
    if (!Number.isSafeInteger(item.size)) throw new Error('Upload this file using the new transfer flow.');
    if (permission === 'read') {
        const handle = await open(state.filePath(item.id), 'r');
        try {
            const buffer = Buffer.alloc(2048);
            const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
            return { preview: buffer.subarray(0, bytesRead).toString() };
        } finally {
            await handle.close();
        }
    }
    if (permission !== 'process') throw new Error('Invalid file operation.');
    let lines = 0;
    let nonEmpty = false;
    for await (const chunk of createReadStream(state.filePath(item.id))) {
        for (const byte of chunk) {
            if (byte === 10) {
                if (nonEmpty) lines++;
                nonEmpty = false;
            } else if (byte !== 13) nonEmpty = true;
        }
    }
    return { result: { workload: 'file-summary', bytes: item.size, lines: lines + Number(nonEmpty) } };
}

export async function sendChunk(state, transfer, offset, response) {
    const item = await state.getShare(transfer.id);
    if (item?.kind !== 'private' || item.size !== transfer.size) throw new Error('File unavailable.');
    const length = chunkLength(transfer.size, offset);
    response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': length });
    await pipeline(createReadStream(state.filePath(transfer.id), { start: offset, end: offset + length - 1 }), response);
}

export function chunkLength(size, offset) {
    if (!Number.isSafeInteger(offset) || offset < 0 || offset >= size || offset % chunkSize) throw new Error('Invalid offset.');
    return Math.min(chunkSize, size - offset);
}

export function deletePrivateFile(state, id) {
    return rm(state.filePath(id), { force: true });
}
