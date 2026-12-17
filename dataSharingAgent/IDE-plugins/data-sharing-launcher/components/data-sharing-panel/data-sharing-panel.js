import { callAgentTool, ensureSuccess, parseToolResult } from '/explorer/services/infrastructure/explorerApi.js';

async function call(action, input = {}) {
    const raw = await callAgentTool('dataSharingAgent', `data_sharing_${action}`, input, { raw: true });
    ensureSuccess(raw);
    const result = parseToolResult(raw);
    if (!result?.ok) throw new Error(result?.error || 'Data Sharing could not complete the request.');
    return result;
}

function safeLink(label, url) {
    const link = document.createElement('a');
    link.textContent = label;
    try {
        const target = new URL(url);
        if (!['https:', 'http:'].includes(target.protocol) || target.username || target.password) throw new Error();
        link.href = target.href;
    } catch {
        const title = document.createElement('span');
        title.textContent = label;
        return title;
    }
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
}

function sourceLabel(item) {
    if (item.providerName) return item.providerName;
    if (item.kind) return 'Workspace';
    return item.provider === 'huggingface' ? 'Hugging Face' : 'Zenodo';
}

let nextSharingInfoId = 0;

function renderSharingInfo() {
    const label = 'Workspace only';
    const description = 'Only workspace members can see this catalog entry. An external provider may offer the original dataset publicly.';
    const group = document.createElement('span');
    group.className = 'data-sharing-visibility';
    const badge = document.createElement('span');
    badge.className = 'status-badge';
    badge.textContent = label;
    const hint = document.createElement('span');
    hint.className = 'data-sharing-visibility-hint';
    hint.id = 'data-sharing-visibility-' + ++nextSharingInfoId;
    hint.setAttribute('role', 'tooltip');
    hint.textContent = description;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'data-sharing-info-button';
    button.textContent = 'i';
    button.setAttribute('aria-label', 'About ' + label);
    button.setAttribute('aria-describedby', hint.id);
    button.setAttribute('aria-expanded', 'false');
    button.onclick = () => {
        const open = button.getAttribute('aria-expanded') === 'true';
        button.setAttribute('aria-expanded', String(!open));
        group.toggleAttribute('data-dismissed', open);
    };
    button.onkeydown = event => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        button.setAttribute('aria-expanded', 'false');
        group.setAttribute('data-dismissed', '');
    };
    button.onblur = () => {
        button.setAttribute('aria-expanded', 'false');
        group.removeAttribute('data-dismissed');
    };
    group.onpointerleave = () => group.removeAttribute('data-dismissed');
    group.append(badge, button, hint);
    return group;
}

export class DataSharingPanel {
    constructor(element, invalidate) {
        this.element = element;
        invalidate();
    }

    beforeRender() {}

    afterRender() {
        this.status = this.element.querySelector('[data-status]');
        const form = this.element.querySelector('[data-search-form]');
        form.onsubmit = (event) => {
            event.preventDefault();
            this.run(form.querySelector('button'), 'Searching…', async () => {
                const provider = form.elements.provider.value;
                const { items, configured, errors } = await call('search', {
                    query: form.elements.query.value,
                    ...(provider ? { provider } : {})
                });
                this.element.querySelector('[data-results]').replaceChildren(...items.map((item) => this.render(item)));
                return configured ? [items.length === 1 ? '1 result.' : `${items.length} results.`, ...errors].join(' ')
                    : 'Ask a workspace administrator to enable a connection in Settings.';
            });
        };
        this.libraryQuery = this.element.querySelector('[data-library-query]');
        this.libraryQuery.oninput = () => this.renderLibrary();
        const refresh = this.element.querySelector('[data-refresh]');
        refresh.onclick = () => this.run(refresh, 'Refreshing…', async () => {
            await this.loadLibrary();
            return 'Catalog refreshed.';
        });
        this.loadLibrary().catch((error) => {
            this.setEmpty(this.element.querySelector('[data-library]'), error.message);
        });
    }

    async loadLibrary() {
        const list = this.element.querySelector('[data-library]');
        try {
            const { items, sources } = await call('list');
            this.items = items;
            const select = this.element.querySelector('[name=provider]');
            const selected = select.value;
            select.replaceChildren(new Option('All sources', ''), ...sources.map(source => new Option(source.name, source.provider)));
            select.value = sources.some(source => source.provider === selected) ? selected : '';
            const upload = this.element.querySelector('[data-upload]');
            upload.disabled = false;
            upload.onclick = () => this.run(upload, '', () => this.upload());
            this.libraryQuery.disabled = items.length === 0;
            this.renderLibrary();
        } finally {
            this.element.querySelector('[data-refresh]').disabled = false;
            list.setAttribute('aria-busy', 'false');
        }
    }

    renderLibrary() {
        const list = this.element.querySelector('[data-library]');
        const status = this.element.querySelector('[data-library-status]');
        const terms = this.libraryQuery.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
        const items = this.items.filter(item => {
            const text = [item.title, item.description, sourceLabel(item)].join(' ').toLowerCase();
            return terms.every(term => text.includes(term));
        });

        status.textContent = terms.length ? 'Showing ' + items.length + ' of ' + this.items.length + ' workspace datasets.' : '';
        if (items.length) list.replaceChildren(...items.map(item => this.render(item, true)));
        else this.setEmpty(list, this.items.length
            ? 'No workspace datasets match this filter.'
            : 'No datasets have been added to the workspace yet.');
    }

    setEmpty(list, message) {
        const empty = document.createElement('li');
        empty.className = 'settings-empty-state';
        empty.textContent = message;
        list.replaceChildren(empty);
    }

    render(item, shared = false) {
        const row = document.createElement('li');
        row.className = 'settings-card settings-card-static data-sharing-card';
        const info = document.createElement('div');
        info.className = 'settings-card-info';
        const title = safeLink(item.title, item.url);
        title.className = 'settings-card-title';
        info.append(title);
        row.append(info);
        const subtitle = document.createElement('p');
        subtitle.className = 'settings-card-meta data-sharing-card-meta';
        const provider = document.createElement('span');
        provider.className = 'status-badge';
        provider.textContent = sourceLabel(item);
        subtitle.append(provider);
        if (shared) subtitle.append(renderSharingInfo());
        if (item.license) subtitle.append(item.license);
        info.append(subtitle);
        if (item.description) {
            const descriptionSection = document.createElement('div');
            descriptionSection.className = 'data-sharing-description-section';
            row.append(descriptionSection);
            const text = item.description;
            const appendDescription = (limit, variant) => {
                const description = document.createElement('p');
                description.className = 'data-sharing-description';
                if (variant) description.classList.add(variant);
                description.textContent = text.length > limit
                    ? text.slice(0, limit).replace(/\s+\S*$/, '') + '…'
                    : text;
                descriptionSection.append(description);
            };
            appendDescription(1000, text.length > 180 ? 'data-sharing-description-desktop' : '');
            if (text.length > 180) {
                appendDescription(180, 'data-sharing-description-mobile');
                const details = document.createElement('details');
                details.className = 'data-sharing-description-details';
                details.toggleAttribute('data-mobile-only', text.length <= 1000);
                const summary = document.createElement('summary');
                summary.textContent = 'Full description';
                const full = document.createElement('p');
                full.className = 'data-sharing-description';
                full.textContent = text;
                details.append(summary, full);
                descriptionSection.append(details);
            }
        }
        if (shared && item.files.length) {
            const files = document.createElement('details');
            files.className = 'data-sharing-files';
            const summary = document.createElement('summary');
            summary.textContent = 'Files';
            const list = document.createElement('ul');
            list.className = 'data-sharing-file-list';
            list.replaceChildren(...item.files.map(({ name, url }) => {
                const entry = document.createElement('li');
                entry.append(safeLink(name, url));
                return entry;
            }));
            files.append(summary, list);
            row.append(files);
        }
        const actions = document.createElement('div');
        actions.className = 'settings-card-actions';
        row.append(actions);
        if (item.kind === 'private') this.accessButtons(actions, item);
        if (shared && !item.canRemove) return row;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = shared ? 'gray-button' : 'general-button secondary';
        button.textContent = shared ? 'Remove from workspace' : 'Add to workspace catalog';
        button.onclick = () => this.run(button, 'Updating workspace datasets…', async () => {
            const confirmed = await assistOS.UI.showModal('confirm-action-modal', {
                message: item.kind === 'private' ? 'Delete this file from the workspace?'
                    : shared ? 'Remove this dataset from the workspace catalog?'
                    : 'Share this dataset with everyone in this workspace?'
            }, true);
            if (!confirmed) return '';
            if (shared) await call('unshare', { id: item.id });
            else await call('share', { provider: item.provider, externalId: item.externalId, expectedOrigin: item.origin });
            await this.loadLibrary();
            return shared ? 'Removed from the workspace catalog.' : 'Shared with this workspace.';
        });
        actions.append(button);
        return row;
    }

    action(container, text, callback) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'gray-button';
        button.textContent = text;
        button.onclick = () => this.run(button, 'Working…', callback);
        container.append(button);
        return button;
    }

    async modal(title, submit, callback) {
        const dialog = await assistOS.UI.showModal('data-sharing-modal');
        const component = dialog.querySelector('data-sharing-modal');
        const body = dialog.querySelector('[data-body]');
        const status = dialog.querySelector('[role=status]');
        const save = dialog.querySelector('[type=submit]');
        body.replaceChildren();
        dialog.querySelector('[data-title]').textContent = title;
        status.textContent = '';
        save.hidden = !callback;
        save.textContent = submit || '';
        dialog.querySelector('form').onsubmit = async event => {
            event.preventDefault();
            if (!callback || save.disabled) return;
            save.disabled = true;
            try {
                await callback(new FormData(event.currentTarget));
                assistOS.UI.closeModal(component);
                await this.loadLibrary();
                this.status.textContent = 'Workspace datasets updated.';
            } catch (error) {
                status.textContent = error.message;
            } finally {
                save.disabled = false;
            }
        };
        return body;
    }

    async upload() {
        let session;
        let offset = 0;
        const controller = new AbortController();
        const body = await this.modal('Add workspace file', 'Add to workspace catalog', async () => {
            const file = input.files[0];
            if (!file?.size) throw new Error('Choose a non-empty file.');
            input.disabled = true;
            const status = body.parentElement.querySelector('[role=status]');
            try {
                session ??= await call('upload', { name: file.name, size: file.size });
                const url = session.transferPath + '/upload/' + session.id;
                while (offset < file.size) {
                    status.textContent = 'Uploading… ' + Math.floor(100 * offset / file.size) + '%';
                    const end = Math.min(file.size, offset + session.chunkSize);
                    const progress = await this.fetchChunk(url + '?offset=' + offset, {
                        method: 'POST', body: file.slice(offset, end), signal: controller.signal,
                    }, response => response.json());
                    if (progress.offset !== end) throw new Error('Unexpected upload position.');
                    offset = end;
                }
                session = undefined;
            } catch (error) {
                if (!session) input.disabled = false;
                if (controller.signal.aborted) {
                    await cancel();
                    return;
                }
                throw new Error(session ? error.message + ' Select Add to workspace catalog to retry this upload.' : error.message);
            }
        });
        const cancel = async () => {
            controller.abort();
            if (!session) return;
            const { id, transferPath } = session;
            session = undefined;
            await fetch(transferPath + '/upload/' + id, { method: 'DELETE', redirect: 'error' }).catch(() => {});
        };
        body.closest('dialog').addEventListener('close', cancel, { once: true });
        const input = document.createElement('input');
        input.type = 'file';
        input.name = 'file';
        input.required = true;
        input.className = 'form-input';
        body.append('Workspace members can access this file.', input);
        return '';
    }

    accessButtons(actions, item) {
        const labels = { read: 'Read preview', download: 'Download', process: 'Run file summary' };
        for (const [permission, label] of Object.entries(labels)) {
            this.action(actions, label, async () => {
                let destination;
                if (permission === 'download' && item.size > 4 * 1024 * 1024) {
                    if (!window.showSaveFilePicker) throw new Error('Use Chrome or Edge to save large workspace files.');
                    try {
                        destination = await window.showSaveFilePicker({ suggestedName: item.title });
                    } catch (error) {
                        if (error.name === 'AbortError') return '';
                        throw error;
                    }
                }
                const result = await call('access', { externalId: item.id, permission });
                if (permission === 'download') {
                    await this.downloadFile(result, destination);
                    return destination ? 'File saved.' : 'Download started.';
                }
                const body = await this.modal(item.title);
                const output = document.createElement('pre');
                output.textContent = result.preview ?? (result.result.lines + ' non-empty lines · ' + result.result.bytes + ' bytes');
                body.append(output);
                return '';
            });
        }
    }

    async fetchChunk(url, options, read) {
        for (let attempt = 0; ; attempt++) {
            try {
                const response = await fetch(url, { ...options, redirect: 'error' });
                if (response.ok) return await read(response);
                if (response.status < 500) throw new Error('Transfer refused or expired.');
                await response.body?.cancel();
                throw new TypeError('Transfer interrupted.');
            } catch (error) {
                if (!(error instanceof TypeError) || attempt >= 2 || options.signal?.aborted) throw error;
                await new Promise(resolve => setTimeout(resolve, 300 * (attempt + 1)));
            }
        }
    }

    async downloadFile({ token, size, name, chunkSize, transferPath }, destination) {
        const writer = destination && await destination.createWritable();
        const parts = [];
        try {
            if (!writer && size > chunkSize) throw new Error('Save large files using the browser’s file picker.');
            for (let offset = 0; offset < size; offset += chunkSize) {
                const bytes = await this.fetchChunk(transferPath + '/download/' + token + '?offset=' + offset,
                    {}, async response => {
                        const part = await response.arrayBuffer();
                        if (part.byteLength !== Math.min(chunkSize, size - offset)) throw new TypeError('Incomplete file chunk.');
                        return part;
                    });
                if (writer) await writer.write(bytes);
                else parts.push(bytes);
                this.status.textContent = 'Downloading… ' + Math.floor(100 * (offset + bytes.byteLength) / size) + '%';
            }
            if (writer) {
                await writer.close();
                return;
            }
        } catch (error) {
            await writer?.abort().catch(() => {});
            throw error;
        }
        const url = URL.createObjectURL(new Blob(parts, { type: 'application/octet-stream' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
    }

    async run(button, message, action) {
        if (button.disabled) return;
        button.disabled = true;
        this.status.textContent = message;
        try {
            this.status.textContent = await action();
        } catch (error) {
            this.status.textContent = error.message;
        } finally {
            button.disabled = false;
        }
    }
}
