import { createHash } from 'node:crypto';
import { DcatCatalog } from './dcat.mjs';
import { fetchPublicCatalog } from './public-catalog-http.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');

export async function searchExternalCatalog(source, query) {
    const { provider, origin, name } = source;
    const reader = new DcatCatalog(origin, provider, '', fetchPublicCatalog);
    return (await reader.search(query)).map(item => ({
        provider, origin, providerName: name, kind: 'dcat',
        title: item.title, description: item.description, license: item.license,
        externalId: item.id, url: item.sourceUrl, revision: digest(JSON.stringify(item)),
        files: item.distributions.map(({ path, url }) => ({ name: path, url })),
    }));
}

export async function externalCatalogs(state) {
    const saved = await state.loadConnection('external-catalogs') ?? await state.loadConnection('federation');
    return (saved?.items || []).filter(item => item.kind === 'dcat');
}

export async function saveExternalCatalog(state, { name, origin, enabled, remove }) {
    if (typeof name !== 'string' || !name.trim() || name.length > 100 || typeof enabled !== 'boolean') {
        throw new Error('Enter a connection name and status.');
    }
    const url = new URL(origin);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
        throw new Error('Use a public HTTPS DCAT endpoint without credentials or query parameters.');
    }
    const provider = digest('dcat:' + url.href);
    const connection = { provider, name: name.trim(), kind: 'dcat', enabled, origin: url.href };
    const items = (await externalCatalogs(state)).filter(row => row.provider !== provider);
    await state.saveConnection('external-catalogs', { items: remove ? items : [...items, connection] });
    return { connection };
}
