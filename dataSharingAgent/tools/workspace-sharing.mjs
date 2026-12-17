import { createWorkspaceSharing } from '../src/workspace-sharing.mjs';

try {
    const chunks = [];
    let length = 0;
    for await (const chunk of process.stdin) {
        length += chunk.length;
        if (length > 64_000) throw new Error('Request is too large.');
        chunks.push(chunk);
    }
    const envelope = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const { invocation, invocationToken } = envelope.metadata || {};
    const { authInfoFromInvocation } = await import(process.env.PLOINKY_INVOCATION_AUTH_MODULE || '/Agent/lib/invocation-auth.mjs');
    const auth = await authInfoFromInvocation(invocation, { invocationToken });
    const data = await createWorkspaceSharing()(process.argv[2], envelope.input || envelope.arguments || {}, auth);
    process.stdout.write(JSON.stringify({ ok: true, ...data }));
} catch (error) {
    process.stdout.write(JSON.stringify({ ok: false, error: error.message }));
}
