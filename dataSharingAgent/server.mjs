import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { createServer } from 'node:http';
import { createWorkspaceState } from './src/workspace-state.mjs';
import { fileRequest, servicePort, transferPath } from './src/file-http.mjs';
import { pruneTransfers } from './src/file-transfer.mjs';

export function workspaceServer(state = createWorkspaceState(), authenticate) {
    return createServer(async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        try {
            const url = new URL(req.url, 'http://localhost');
            const mount = transferPath.slice(0, transferPath.lastIndexOf('/'));
            const route = url.pathname.startsWith(mount + '/') ? url.pathname.slice(mount.length) : url.pathname;
            if (route.startsWith('/files/')) await fileRequest(state, req, res, url, route, authenticate);
            else res.writeHead(404).end();
        } catch {
            if (res.headersSent) res.destroy();
            else res.writeHead(403).end();
        }
    });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const state = createWorkspaceState();
    const server = workspaceServer(state);
    const cleanup = () => pruneTransfers(state).catch(() => console.error('Could not clean up expired Data Sharing transfers.'));
    await cleanup();
    const timer = setInterval(cleanup, 15 * 60 * 1000);
    timer.unref();
    const mcp = spawn(process.execPath, ['/Agent/server/AgentServer.mjs'], { stdio: 'inherit' });
    server.listen(servicePort);
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
        process.once(signal, () => {
            server.close();
            mcp.kill(signal);
        });
    }
    mcp.once('exit', code => {
        server.close();
        process.exitCode = code ?? 1;
    });
}
