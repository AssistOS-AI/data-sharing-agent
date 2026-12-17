import assert from 'node:assert/strict';
import test from 'node:test';
import { DcatCatalog } from '../dataSharingAgent/src/dcat.mjs';

const read = text => new DcatCatalog('https://catalog.example/', 'test', '', async () => new Response(text)).all();

test('DCAT distinguishes an empty catalog from unrelated or invalid JSON', async () => {
    for (const payload of [
        { '@type': 'dcat:Catalog' },
        { 'dcat:dataset': [] },
        { '@graph': [{ '@type': ['http://www.w3.org/ns/dcat#Catalog'] }] },
    ]) {
        assert.deepEqual(await read(JSON.stringify(payload)), []);
    }
    for (const payload of ['{}', 'null', '[]', '{"dataset":[]}', '{"dcat:dataset":true}', '<html>']) {
        await assert.rejects(read(payload), /does not return a compatible DCAT catalog/);
    }
});

test('DCAT retains populated compact and expanded catalogs', async () => {
    const compact = { 'dcat:dataset': [{ '@id': 'urn:dataset:example', 'dct:title': 'Example dataset' }] };
    const expanded = [
        { '@id': 'urn:catalog:example', '@type': ['http://www.w3.org/ns/dcat#Catalog'] },
        { '@id': 'urn:dataset:example', '@type': ['http://www.w3.org/ns/dcat#Dataset'], 'dct:title': 'Example dataset' },
    ];
    for (const payload of [compact, expanded]) {
        assert.deepEqual((await read(JSON.stringify(payload))).map(dataset => dataset.title), ['Example dataset']);
    }
});
