async function callSecret(action, input, actor) {
    if (!actor.delegation) throw new Error('DPU Secrets delegation is unavailable.');
    const { createAgentClient } = await import('/Agent/client/AgentMcpClient.mjs');
    const client = await createAgentClient('dpuAgent', { userDelegationToken: actor.delegation });
    try {
        const response = await client.callTool('dpu_secret_' + action, input);
        const result = response?.structuredContent || response;
        if (!result || response?.isError) throw new Error('DPU Secrets could not complete the request.');
        return result;
    } finally {
        await client.close?.();
    }
}

export async function getProviderToken(key, actor, { required } = {}) {
    try {
        const result = await callSecret('get', { key }, actor);
        if (result.ok && result.secret?.canRead && result.secret.value) return result.secret.value;
    } catch (error) {
        if (required) throw error;
    }
    if (required) throw new Error('The saved token is unavailable or you lack read access in DPU Secrets.');
    return '';
}

export async function saveProviderToken(key, token, clear, actor) {
    const result = clear
        ? await callSecret('delete', { key }, actor)
        : await callSecret('put', { key, value: token }, actor);
    if (!result.ok && !(clear && result.error === 'Secret not found: ' + key)) {
        throw new Error(result.error || 'Could not change the provider token in DPU Secrets.');
    }
    return !clear;
}
