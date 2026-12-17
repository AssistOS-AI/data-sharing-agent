import { beginUpload, deletePrivateFile, issueTransfer, privateAction, validId } from './file-transfer.mjs';
import { transferPath } from './file-http.mjs';
import { getProviderToken, saveProviderToken } from './provider-secrets.mjs';
import { externalCatalogs, saveExternalCatalog, searchExternalCatalog } from './external-catalogs.mjs';
import { createHash } from 'node:crypto';
import { getHf, getZenodo, searchHf, searchZenodo, hfAccount, getJson } from './sources.mjs';
import { createWorkspaceState } from './workspace-state.mjs';

const PROVIDERS = new Map([
    ['huggingface', { name: 'Hugging Face', services: [
        { name: 'Hugging Face', origin: 'https://huggingface.co', secretKey: 'DATA_SHARING_HUGGING_FACE_TOKEN' },
    ] }],
    ['zenodo', { name: 'Zenodo', services: [
        { name: 'Zenodo', origin: 'https://zenodo.org', secretKey: 'DATA_SHARING_ZENODO_TOKEN' },
        { name: 'Zenodo Sandbox', origin: 'https://sandbox.zenodo.org', secretKey: 'DATA_SHARING_ZENODO_SANDBOX_TOKEN' },
    ] }],
]);
const ADMIN_ACTIONS = new Set(['connections', 'save_connection', 'test_connection', 'save_source']);

function publicConnection({ provider, enabled, origin, hasToken }) {
    return { provider, enabled, origin, hasToken: Boolean(hasToken) };
}

function isOpen(provider, dataset) {
    return dataset && (provider === 'huggingface'
        ? !dataset.private && !dataset.gated
        : dataset.resourceType === 'dataset' && ['open', 'public'].includes(dataset.accessRight));
}

function metadata(provider, origin, dataset) {
    const externalId = dataset.id.slice(dataset.id.indexOf(':') + 1);
    const root = provider === 'huggingface' ? 'datasets' : 'records';
    return {
        provider, origin, externalId, title: dataset.title, description: String(dataset.description || '').slice(0, 1000),
        license: dataset.license, url: `${origin}/${root}/${externalId}`,
        revision: provider === 'huggingface' ? dataset.revision : externalId
    };
}

function entries(provider, origin, dataset, item) {
    if (provider === 'huggingface' && !/^[a-f0-9]{40}$/i.test(item.revision || '')) {
        throw new Error('Hugging Face did not supply an exact revision for this dataset.');
    }
    const names = [...new Set(dataset.files)].filter((name) => typeof name === 'string' && name.length <= 2048);
    return names.flatMap((name) => {
        const segments = name.split('/');
        if (segments.some((segment) => !segment || segment === '.' || segment === '..' || /[\\\u0000-\u001f]/.test(segment))) return [];
        const encoded = segments.map(encodeURIComponent).join('/');
        const url = provider === 'huggingface'
            ? `${item.url}/resolve/${item.revision}/${encoded}`
            : `${origin}/records/${item.externalId}/files/${encodeURIComponent(name)}?download=1`;
        return [{ name, url }];
    });
}

export function createWorkspaceSharing(state = createWorkspaceState()) {
    async function connection(provider, requireEnabled = false) {
        const definition = PROVIDERS.get(provider);
        if (!definition) {
            const source = (await externalCatalogs(state)).find(item => item.provider === provider && item.enabled);
            if (!source) throw new Error('Source disabled or missing.');
            return source;
        }
        const saved = await state.loadConnection(provider);
        const value = saved || { provider, enabled: false, origin: definition.services[0].origin, hasToken: false };
        if (requireEnabled && !value.enabled) throw new Error(`${definition.name} is disabled in this workspace.`);
        return value;
    }

    async function allConnections() {
        const providers = await Promise.all([...PROVIDERS.keys()].map(id => connection(id)));
        return [...providers.map(value => ({
            ...publicConnection(value),
            name: PROVIDERS.get(value.provider).name,
            services: PROVIDERS.get(value.provider).services.map(({ name, origin }) => ({ name, origin })),
        })), ...await externalCatalogs(state)];
    }

    function secretKey(provider, origin) {
        const service = PROVIDERS.get(provider)?.services.find(entry => entry.origin === origin);
        if (!service) throw new Error('Unsupported provider service.');
        return service.secretKey;
    }

    async function browse(source, query, actor, test = false) {
        const { provider, origin, hasToken } = source;
        if (source.kind) return searchExternalCatalog(source, query);
        const token = hasToken ? await getProviderToken(secretKey(provider, origin), actor, { required: test }) : '';
        if (test && token) {
            if (provider === 'huggingface') await hfAccount(token, origin);
            else await getJson(new URL('/api/deposit/depositions?size=1', origin), { Authorization: 'Bearer ' + token });
        }
        const datasets = provider === 'huggingface'
            ? await searchHf(query, token, origin)
            : await searchZenodo(`(${query}) AND resource_type.type:dataset AND access_right:open`, origin, token);
        return datasets.filter(dataset => isOpen(provider, dataset)).map(dataset => metadata(provider, origin, dataset));
    }

    const actions = {
        connections: async () => ({ items: await allConnections() }),
        save_source: input => saveExternalCatalog(state, input),
        async upload(input, actor) {
            return { ...await beginUpload(state, actor, input), transferPath };
        },
        async access({ externalId, permission }, actor) {
            if (!['read', 'download', 'process'].includes(permission)) throw new Error('Invalid file operation.');
            const item = validId(externalId) && await state.getShare(externalId);
            if (item?.kind !== 'private' || !Number.isSafeInteger(item.size)) throw new Error('Unknown file.');
            if (permission !== 'download') return privateAction(state, item, permission);
            return {
                ...await issueTransfer(state, { kind: 'local', owner: actor.id, id: item.id, size: item.size, name: item.title }),
                transferPath,
            };
        },
        async save_connection({ provider, enabled, origin, token, clearToken }, actor) {
            const previous = await connection(provider);
            if (typeof enabled !== 'boolean' || !PROVIDERS.get(provider)?.services.some(service => service.origin === origin)) {
                throw new Error('Select a supported service and connection status.');
            }
            if (token && (token.length > 1024 || /\s/.test(token))) throw new Error('Invalid access token.');
            const key = secretKey(provider, origin);
            const hasToken = token || clearToken
                ? await saveProviderToken(key, token, clearToken, actor)
                : previous.hasToken && origin === previous.origin;
            const value = { provider, enabled, origin, hasToken };
            await state.saveConnection(provider, value);
            return { connection: publicConnection(value) };
        },
        async test_connection({ provider }, actor) {
            const value = await connection(provider, true);
            try {
                return { count: (await browse(value, value.kind ? '' : 'dataset', actor, true)).length };
            } catch (error) {
                if (error.name === 'TimeoutError') throw new Error('The provider did not respond before the connection test timed out.');
                throw error;
            }
        },
        async search({ query, provider }, actor) {
            const term = String(query || '').trim();
            if (!term || term.length > 200) throw new Error('Enter a search term of 1–200 characters.');
            const candidates = provider ? [await connection(provider, true)]
                : (await allConnections()).filter((item) => item.enabled);
            if (!candidates.length) return { items: [], errors: [], configured: false };
            const results = await Promise.allSettled(candidates.map((item) => browse(item, term, actor)));
            return {
                configured: true,
                items: results.flatMap((result) => result.status === 'fulfilled' ? result.value : []),
                errors: results.flatMap((result, index) => result.status === 'rejected'
                    ? [`${candidates[index].name || PROVIDERS.get(candidates[index].provider).name} could not search the catalog.`] : [])
            };
        },
        async list(_, actor) {
            const sources = (await allConnections()).filter(item => item.enabled)
                .map(({ provider, name }) => ({ provider, name: name || PROVIDERS.get(provider).name }));
            const items = (await state.listShares()).filter(item => item.kind !== 'workspace')
                .map(({ sharedBy, ...item }) => ({
                    ...item, canRemove: actor.admin || actor.id === sharedBy,
                }));
            return { items, sources, admin: actor.admin };
        },
        async share({ provider, externalId, expectedOrigin }, actor) {
            const source = await connection(provider, true);
            const { origin } = source;
            if (expectedOrigin !== origin) throw new Error('The connection changed. Search again to confirm the dataset.');
            if (source.kind) {
                const record = (await searchExternalCatalog(source, '')).find(item => item.externalId === externalId);
                if (!record) throw new Error('Dataset is no longer visible.');
                const id = createHash('sha256').update(JSON.stringify([provider, externalId])).digest('hex');
                const item = record;
                await state.saveShare({ id, ...item, sharedBy: actor.id, sharedAt: new Date().toISOString() });
                return { id };
            }
            const dataset = provider === 'huggingface'
                ? await getHf(externalId, '', origin)
                : await getZenodo(externalId, origin);
            if (!isOpen(provider, dataset)) throw new Error('Only openly accessible provider datasets can be shared.');
            const item = metadata(provider, origin, dataset);
            const id = createHash('sha256').update(JSON.stringify([provider, origin, item.externalId, item.revision])).digest('hex');
            const existing = await state.getShare(id);
            if (existing) return { id };
            await state.saveShare({ id, ...item, files: entries(provider, origin, dataset, item),
                sharedBy: actor.id, sharedAt: new Date().toISOString() });
            return { id };
        },
        async unshare({ id }, actor) {
            if (!/^[a-f0-9]{64}$/.test(id)) throw new Error('Invalid shared dataset ID.');
            const item = await state.getShare(id);
            if (!item) return {};
            if (!actor.admin && item.sharedBy !== actor.id) throw new Error('Only the publisher or an administrator can remove this share.');
            if (item.kind === 'private') {
                await deletePrivateFile(state, id);
            }
            await state.removeShare(id);
            return {};
        }
    };

    return async (action, input, auth) => {
        const identity = auth?.user;
        const delegated = auth?.invocation?.delegation?.jti && auth.invocation.delegation.scope?.includes('data_sharing_' + action);
        if (!identity?.id || identity.roles?.includes('guest') || !auth.invocation || (auth.agent?.principalId && !delegated)) throw new Error('Workspace sign-in is required.');
        const actor = {
            id: String(identity.id), admin: identity.roles?.includes('admin') === true,
            delegation: auth.delegations?.sharingDpu?.token,
        };
        if (ADMIN_ACTIONS.has(action) && !actor.admin) throw new Error('Workspace administrator access is required.');
        if (!Object.hasOwn(actions, action)) throw new Error('Unknown Data Sharing operation.');
        const run = () => actions[action](input, actor);
        return ['save_source', 'save_connection', 'unshare', 'share'].includes(action) ? state.exclusive(run) : run();
    };
}
