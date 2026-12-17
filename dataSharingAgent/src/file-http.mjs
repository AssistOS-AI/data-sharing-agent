import { readFileSync } from 'node:fs';
import { cancelUpload, chunkSize, openDownload, sendChunk, uploadChunk, validId } from './file-transfer.mjs';

const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
export const transferPath = manifest.routerAccess.httpRoutes.find(route => route.path.endsWith('/files/*')).path.slice(0, -2);
export const servicePort = Number(transferPath.split('/').at(-2));

export async function readBody(request, limit) {
    const chunks = [];
    let length = 0;
    for await (const chunk of request) {
        length += chunk.length;
        if (length > limit) throw new Error('Request too large.');
        chunks.push(chunk);
    }
    return Buffer.concat(chunks, length);
}

export async function workspaceUser(request, url, body) {
    const { verifyHttpRouteAuthInfoFromHeaders } = await import('/Agent/lib/invocationAuth.mjs');
    const verified = verifyHttpRouteAuthInfoFromHeaders(request.headers, {
        method: request.method, path: url.pathname, query: url.search, body,
    });
    const actor = verified.payload?.actor;
    if (!verified.ok || actor?.kind !== 'user' || !actor.id?.startsWith('user:')
        || actor.roles?.includes('guest') || !actor.id.slice(5)) throw new Error('Sign in to this workspace.');
    return actor.id.slice(5);
}

export async function fileRequest(state, request, response, url, route, authenticate = workspaceUser) {
    const [, , action, id] = route.split('/');
    if (!validId(id)) throw new Error('Invalid transfer.');
    if (action === 'upload' && request.method === 'DELETE') {
        const owner = await authenticate(request, url, Buffer.alloc(0));
        await cancelUpload(state, id, owner);
        response.writeHead(204).end();
        return;
    }
    const rawOffset = url.searchParams.get('offset');
    if (!/^\d+$/.test(rawOffset || '')) throw new Error('Missing transfer position.');
    const offset = Number(rawOffset);
    if (action === 'upload' && request.method === 'POST') {
        const bytes = await readBody(request, chunkSize);
        const owner = await authenticate(request, url, bytes);
        const value = await uploadChunk(state, id, owner, offset, bytes);
        response.setHeader('Content-Type', 'application/json');
        response.end(JSON.stringify(value));
        return;
    }
    if (action !== 'download' || request.method !== 'GET') throw new Error('Invalid file route.');
    const owner = await authenticate(request, url, Buffer.alloc(0));
    const transfer = await openDownload(state, id, owner);
    await sendChunk(state, transfer, offset, response);
}
